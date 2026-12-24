//! 小程序式零 IPC 原生受控容器与原生授权桥（#1536）。
//!
//! 安全模型：
//! 1. 容器窗口 label 固定为 `mini-app-playground`，不在 `capabilities/main.json` 的 `windows`
//!    白名单内，且所有命令在 `build.rs` 声明、仅对 `"main"` 窗口授权，网页无法调用 Tauri `invoke`。
//! 2. 注入脚本仅暴露 `window.miniHbutNative.send(requestObject)`，通过隐藏 iframe 请求自定义
//!    协议 `miniappbridge://localhost/__mini_app_bridge`；Rust 端校验 `webview_label()` 精确匹配
//!    容器 label，并校验 `page` 参数的 origin 精确命中 HTTPS 白名单，最后用 `eval` 按
//!    `request_id` 配对回传 Promise 结果（不使用 Tauri IPC，也不把 Tauri API 注入容器）。
//! 3. 顶层导航只放行白名单 HTTPS origin；`minihbut://school-login` 深链转发主窗口走
//!    `openSchoolLogin`（`appId = mini-hbut-playground`）；BFF 授权完成后在容器内同源回跳写 Cookie。

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use url::Url;

use super::app_center_window::{extract_school_login_deeplink, APP_CENTER_CONTAINER_UA_TOKEN};

pub const MINI_APP_CONTAINER_WINDOW_LABEL: &str = "mini-app-playground";
pub const PLAYGROUND_APP_ID: &str = "mini-hbut-playground";
pub const PLAYGROUND_DISPLAY_NAME: &str = "湖工游乐场";
pub const PLAYGROUND_ORIGIN: &str = "https://playground.xn--vhq74jc2fzpchter27a.com";
pub const BRIDGE_URI_SCHEME: &str = "miniappbridge";
pub const BRIDGE_MESSAGE_NAME: &str = "miniHbutContainerBridge";
pub const MINI_APP_SCHOOL_LOGIN_EVENT: &str = "app-center://school-login-request";
pub const MINI_APP_DEEP_LINK_EVENT: &str = "mini-app://deep-link";

const ALLOWED_ORIGINS: [&str; 1] = [PLAYGROUND_ORIGIN];
const BRIDGE_PATH: &str = "/__mini_app_bridge";
const BRIDGE_TIMEOUT_SECS: u64 = 180;
const MAX_BRIDGE_BODY_BYTES: usize = 32 * 1024;
const MAX_REQUEST_ID_LEN: usize = 128;

/// 进程内唯一的游乐场容器桥状态。
#[derive(Default)]
pub struct MiniAppContainerState {
    pub inner: Mutex<HashMap<String, PendingBridgeMeta>>,
    pub allow_auth_navigation: AtomicBool,
    pub student_scope: Mutex<Option<String>>,
}

pub struct PendingBridgeMeta {
    pub action: String,
    pub started_at: Instant,
}

#[derive(Debug, Clone, Deserialize)]
pub struct MiniAppOpenRequest {
    pub app_id: String,
    pub title: Option<String>,
    pub launch_url: String,
    pub allowed_origins: Vec<String>,
    pub student_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MiniAppOpenResult {
    pub ok: bool,
    pub window_label: String,
    pub reused: bool,
}

#[derive(Debug, Clone, Deserialize)]
struct BridgeRequestEnvelope {
    protocol_version: u32,
    #[serde(rename = "type")]
    bridge_type: String,
    action: String,
    request_id: String,
    #[serde(default)]
    payload: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ContainerNavigationDecision {
    Allow,
    AllowOneShotAuth,
    ForwardSchoolLogin { canonical_url: String },
    ForwardDeepLink { url: String },
    Block,
}

/// 严格校验单个 origin 是否为白名单内的精确 HTTPS origin。
pub fn is_exact_allowed_https_origin(raw: &str) -> bool {
    let trimmed = raw.trim();
    let Ok(parsed) = Url::parse(trimmed) else {
        return false;
    };
    if parsed.scheme() != "https"
        || parsed.port().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return false;
    }
    if parsed.path() != "/" && !parsed.path().is_empty() {
        return false;
    }
    ALLOWED_ORIGINS.contains(&parsed.origin().ascii_serialization().as_str())
}

/// 校验容器启动参数：app_id 固定为游乐场、launch_url 精确 HTTPS 白名单，拒绝明文 HTTP。
pub fn validate_container_open_request(req: &MiniAppOpenRequest) -> Result<Url, String> {
    if req.app_id != PLAYGROUND_APP_ID {
        return Err("仅支持湖工游乐场使用原生受控容器".to_string());
    }
    let target =
        Url::parse(req.launch_url.trim()).map_err(|_| "启动地址不是合法 URL".to_string())?;
    if target.scheme() != "https" || !target.username().is_empty() || target.password().is_some() {
        return Err("游乐场容器只允许 HTTPS 安全连接".to_string());
    }
    let origin = target.origin().ascii_serialization();
    if !ALLOWED_ORIGINS.contains(&origin.as_str()) {
        return Err("游乐场启动地址 origin 不在白名单内".to_string());
    }
    for allowed in &req.allowed_origins {
        if !is_exact_allowed_https_origin(allowed) {
            return Err(format!(
                "allowedOrigins 包含非白名单或非 HTTPS 来源: {allowed}"
            ));
        }
    }
    Ok(target)
}

/// 顶层导航分类：严格白名单 HTTPS、`minihbut://` 深链拦截、一次性授权跳转。
pub fn classify_container_navigation(
    url: &Url,
    allowed_origins: &[String],
    one_shot_auth_allowed: bool,
) -> ContainerNavigationDecision {
    if url.scheme() == "minihbut" {
        if let Some(link) = extract_school_login_deeplink(url.as_str()) {
            return ContainerNavigationDecision::ForwardSchoolLogin {
                canonical_url: link.canonical_url,
            };
        }
        return ContainerNavigationDecision::ForwardDeepLink {
            url: url.as_str().to_string(),
        };
    }
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return ContainerNavigationDecision::Block;
    }
    let origin = url.origin().ascii_serialization();
    let in_allowlist = ALLOWED_ORIGINS.contains(&origin.as_str())
        && allowed_origins.iter().any(|item| {
            is_exact_allowed_https_origin(item)
                && Url::parse(item)
                    .ok()
                    .map(|u| u.origin().ascii_serialization() == origin)
                    .unwrap_or(false)
        });
    if in_allowlist {
        return ContainerNavigationDecision::Allow;
    }
    if one_shot_auth_allowed {
        return ContainerNavigationDecision::AllowOneShotAuth;
    }
    ContainerNavigationDecision::Block
}

/// 校验协议桥请求的来源 label、路径、Origin/Referer（如有）和页面 URL origin。
pub fn validate_bridge_request_context(
    webview_label: &str,
    request_uri: &Url,
    origin_header: Option<&str>,
    referer_header: Option<&str>,
) -> Result<(), String> {
    if webview_label != MINI_APP_CONTAINER_WINDOW_LABEL {
        return Err("非法的桥请求窗口".to_string());
    }
    let scheme = request_uri.scheme();
    let host_ok = (scheme == BRIDGE_URI_SCHEME && request_uri.host_str() == Some("localhost"))
        || ((scheme == "https" || scheme == "http")
            && request_uri.host_str() == Some("miniappbridge.localhost"));
    if !host_ok || request_uri.path() != BRIDGE_PATH {
        return Err("非法的桥请求路径".to_string());
    }
    for header in [origin_header, referer_header].into_iter().flatten() {
        let value = header.trim();
        if value.is_empty() || value == "null" {
            continue;
        }
        let Ok(origin_url) = Url::parse(value) else {
            return Err("桥 Origin 非法".to_string());
        };
        let origin = origin_url.origin().ascii_serialization();
        let internal_ok = (origin_url.scheme() == BRIDGE_URI_SCHEME
            && origin_url.host_str() == Some("localhost"))
            || origin_url.host_str() == Some("miniappbridge.localhost");
        if !internal_ok && !ALLOWED_ORIGINS.contains(&origin.as_str()) {
            return Err("桥 Origin 不在白名单内".to_string());
        }
    }
    Ok(())
}

fn parse_bridge_envelope(body: &[u8]) -> Result<BridgeRequestEnvelope, String> {
    if body.len() > MAX_BRIDGE_BODY_BYTES {
        return Err("桥请求体过大".to_string());
    }
    let envelope: BridgeRequestEnvelope =
        serde_json::from_slice(body).map_err(|_| "桥请求 JSON 格式错误".to_string())?;
    if envelope.protocol_version != 1
        || envelope.bridge_type != "mini-hbut:container:auth"
        || !matches!(
            envelope.action.as_str(),
            "login" | "session" | "heartbeat" | "logout" | "openExternal"
        )
    {
        return Err("不支持的桥协议或动作".to_string());
    }
    validate_request_id(&envelope.request_id)?;
    Ok(envelope)
}

pub fn validate_request_id(request_id: &str) -> Result<(), String> {
    if request_id.is_empty()
        || request_id.len() > MAX_REQUEST_ID_LEN
        || !request_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("非法的 request_id".to_string());
    }
    Ok(())
}

fn extract_query_param(uri: &Url, key: &str) -> Option<String> {
    let mut values =
        uri.query_pairs()
            .filter_map(|(k, v)| if k == key { Some(v.into_owned()) } else { None });
    let first = values.next()?;
    if values.next().is_some() {
        return None;
    }
    Some(first)
}

fn ensure_main_caller(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅主窗口可以管理游乐场容器".to_string());
    }
    Ok(())
}

fn bridge_response(status: u16, body: Vec<u8>) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .status(status)
        .header(
            tauri::http::header::CONTENT_TYPE,
            "application/json; charset=utf-8",
        )
        .header(tauri::http::header::CACHE_CONTROL, "no-store")
        .body(body)
        .expect("bridge response builder")
}

fn build_cookie_header(cookies: &[tauri::webview::Cookie<'_>]) -> String {
    cookies
        .iter()
        .map(|c| format!("{}={}", c.name(), c.value()))
        .collect::<Vec<_>>()
        .join("; ")
}

/// 给主 App 发送登录确认请求（显示应用名固定为「湖工游乐场」）。
fn emit_school_login_to_main(app: &AppHandle, canonical_url: &str) {
    let _ = app.emit_to(
        "main",
        MINI_APP_SCHOOL_LOGIN_EVENT,
        json!({
            "appId": PLAYGROUND_APP_ID,
            "appName": PLAYGROUND_DISPLAY_NAME,
            "url": canonical_url,
        }),
    );
}

fn forward_deep_link_to_main(app: &AppHandle, url: &str) {
    if let Some(link) = extract_school_login_deeplink(url) {
        emit_school_login_to_main(app, &link.canonical_url);
    } else {
        let _ = app.emit_to("main", MINI_APP_DEEP_LINK_EVENT, json!({ "url": url }));
    }
}

/// 在容器网页中按 `request_id` 配对回传结果（不使用 Tauri IPC）。
pub fn build_bridge_resolve_script(request_id: &str, response: &Value) -> Result<String, String> {
    validate_request_id(request_id)?;
    let payload = serde_json::to_string(response).map_err(|e| e.to_string())?;
    let key = serde_json::to_string(request_id).map_err(|e| e.to_string())?;
    Ok(format!(
        "(()=>{{const q=window.__miniHbutPending;if(q&&typeof q.get==='function'){{const r=q.get({key});if(r){{q.delete({key});r({payload});}}}}}})();"
    ))
}

/// 注入容器的最小桥脚本：仅 `window.miniHbutNative.send`，绝不暴露 `__TAURI__`。
/// 通过隐藏 iframe 触发自定义协议 handler，由 Rust `eval` 回传 Promise。
pub fn build_container_initialization_script() -> String {
    format!(
        r#"(() => {{
  if (window.miniHbutNative) return;
  const pending = new Map();
  const counters = {{ seq: 0 }};
  window.__miniHbutPending = pending;
  function makeId() {{
    counters.seq += 1;
    const rnd = (window.crypto && crypto.getRandomValues) ? crypto.getRandomValues(new Uint32Array(2)).join('') : String(Math.random()).slice(2);
    return 'mab_' + Date.now().toString(36) + '_' + rnd + '_' + counters.seq;
  }}
  async function send(req) {{
    if (!req || typeof req !== 'object') throw new Error('invalid_request');
    const requestId = (typeof req.request_id === 'string' && req.request_id) ? req.request_id : makeId();
    const envelope = {{
      protocol_version: 1,
      type: 'mini-hbut:container:auth',
      action: String(req.action || ''),
      request_id: requestId,
      payload: req.payload || null
    }};
    const body = encodeURIComponent(JSON.stringify(envelope));
    const pageUrl = encodeURIComponent(location.href);
    const url = '{BRIDGE_URI_SCHEME}://localhost{BRIDGE_PATH}?body=' + body + '&page=' + pageUrl;
    return await new Promise((resolve, reject) => {{
      if (requestId.length > 128 || pending.has(requestId)) {{
        reject(new Error('duplicate_or_invalid_request_id'));
        return;
      }}
      const timer = setTimeout(() => {{
        if (pending.delete(requestId)) reject(new Error('bridge_timeout'));
      }}, {bridge_ms}000);
      pending.set(requestId, (val) => {{ clearTimeout(timer); resolve(val); }});
      const frame = document.createElement('iframe');
      frame.style.display = 'none';
      frame.src = url;
      document.documentElement.appendChild(frame);
      setTimeout(() => frame.remove(), 30000);
    }});
  }}
  window.miniHbutNative = Object.freeze({{
    protocolVersion: 1,
    bridgeName: '{BRIDGE_MESSAGE_NAME}',
    send
  }});
  window.addEventListener('keydown', (event) => {{
    if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === 'o') {{
      event.preventDefault();
      send({{ action: 'openExternal', request_id: makeId() }}).catch(() => {{}});
    }}
  }});
}})();"#,
        bridge_ms = BRIDGE_TIMEOUT_SECS
    )
}

fn sync_set_cookies_to_webview(webview: &WebviewWindow, resp: &reqwest::Response, _target: &Url) {
    for value in resp.headers().get_all(reqwest::header::SET_COOKIE).iter() {
        if let Ok(raw) = value.to_str() {
            if let Ok(parsed) = tauri::webview::Cookie::parse(raw.to_string()) {
                let _ = webview.set_cookie(parsed);
            }
        }
    }
}

async fn fetch_bff_session(
    client: &reqwest::Client,
    webview: &WebviewWindow,
    heartbeat: bool,
) -> Result<Value, String> {
    let origin = PLAYGROUND_ORIGIN.to_string();
    let url = if heartbeat {
        format!("{origin}/auth/heartbeat")
    } else {
        format!("{origin}/auth/session")
    };
    let target = Url::parse(&url).map_err(|e| e.to_string())?;
    let mut req = if heartbeat {
        client
            .post(&url)
            .header(reqwest::header::ORIGIN, origin)
            .header(reqwest::header::ACCEPT, "application/json")
    } else {
        client.get(&url).header(reqwest::header::ORIGIN, origin)
    };
    let cookie_header = build_cookie_header(&webview.cookies_for_url(target).unwrap_or_default());
    if !cookie_header.is_empty() {
        req = req.header(reqwest::header::COOKIE, cookie_header);
    }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    let status = resp.status().as_u16();
    sync_set_cookies_to_webview(webview, &resp, &Url::parse(&url).unwrap());
    let mut body: Value = resp.json().await.map_err(|e| e.to_string())?;
    if let Some(map) = body.as_object_mut() {
        map.entry("http_status".to_string())
            .or_insert(Value::from(status));
    }
    Ok(body)
}

fn build_auth_bridge_envelope(request_id: &str, result: &Value) -> Value {
    let obj = result.as_object();
    let mut ok = obj
        .and_then(|m| m.get("ok"))
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let mut status = obj
        .and_then(|m| m.get("http_status"))
        .and_then(Value::as_u64)
        .unwrap_or(if ok { 200 } else { 400 }) as u16;
    if obj
        .and_then(|m| m.get("authenticated"))
        .and_then(Value::as_bool)
        == Some(false)
    {
        status = 401;
        if result.get("reason_code").is_none() && result.get("error").is_none() {
            ok = false;
        }
    }
    if status == 401 && result.get("error").is_none() {
        ok = false;
    }
    let mut data = result.clone();
    if let Some(map) = data.as_object_mut() {
        map.remove("ok");
        map.remove("http_status");
    }
    json!({
        "protocol_version": 1,
        "type": "mini-hbut:container:auth-result",
        "request_id": request_id,
        "ok": ok,
        "status": status,
        "data": data,
        "error": if !ok {
            result
                .get("error")
                .or_else(|| result.get("code"))
                .and_then(Value::as_str)
                .unwrap_or("APP_APPROVAL_REQUIRED")
        } else {
            ""
        }
    })
}

async fn perform_bridge_action(app: AppHandle, action: String, payload: Option<Value>) -> Value {
    let Some(webview) = app.get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL) else {
        return json!({ "ok": false, "authenticated": false, "error": "container_closed" });
    };
    match action.as_str() {
        "openExternal" => {
            let url = Url::parse(PLAYGROUND_ORIGIN).unwrap();
            let _ = crate::transport::tauri::system::open_external_url_impl(&app, url.as_str());
            json!({ "ok": true })
        }
        "logout" => {
            let client = match reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::limited(5))
                .timeout(Duration::from_secs(20))
                .build()
            {
                Ok(c) => c,
                Err(e) => return json!({ "ok": false, "error": e.to_string() }),
            };
            let url = format!("{PLAYGROUND_ORIGIN}/auth/logout");
            if let Ok(target) = Url::parse(&url) {
                let cookies = webview.cookies_for_url(target).unwrap_or_default();
                let mut req = client
                    .post(&url)
                    .header(reqwest::header::ORIGIN, PLAYGROUND_ORIGIN);
                let header = build_cookie_header(&cookies);
                if !header.is_empty() {
                    req = req.header(reqwest::header::COOKIE, header);
                }
                if let Ok(resp) = req.send().await {
                    sync_set_cookies_to_webview(&webview, &resp, &Url::parse(&url).unwrap());
                }
            }
            json!({ "authenticated": false, "ok": true })
        }
        "session" | "heartbeat" => {
            let client = match reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::limited(3))
                .timeout(Duration::from_secs(15))
                .build()
            {
                Ok(c) => c,
                Err(e) => return json!({ "authenticated": false, "error": e.to_string() }),
            };
            let _ = payload;
            match fetch_bff_session(&client, &webview, action.as_str() == "heartbeat").await {
                Ok(mut value) => {
                    if let Some(map) = value.as_object_mut() {
                        map.entry("ok".to_string()).or_insert(Value::Bool(true));
                        map.entry("authenticated".to_string())
                            .or_insert(Value::Bool(true));
                    }
                    value
                }
                Err(err) => json!({
                    "authenticated": false,
                    "ok": false,
                    "error": err
                }),
            }
        }
        "login" => match run_container_login_flow(&app, &webview).await {
            Ok(value) => value,
            Err(err) => json!({ "authenticated": false, "ok": false, "error": err }),
        },
        _ => json!({ "ok": false, "error": "unsupported_action" }),
    }
}

/// 原生登录闭环：BFF `/auth/login` → 容器内受控跳转 `authorization_url` → 拦截深链让主 App
/// 弹原生确认卡（`appId=mini-hbut-playground`）→ 批准后在容器内自动回跳 BFF `/auth/callback`
/// 写入容器 HttpOnly Cookie → Rust 轮询 `/auth/session` 确认后返回会话。
async fn run_container_login_flow(
    app: &AppHandle,
    webview: &WebviewWindow,
) -> Result<Value, String> {
    let state = app.state::<Arc<MiniAppContainerState>>();
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::limited(5))
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|e| e.to_string())?;
    let login_url = format!("{PLAYGROUND_ORIGIN}/auth/login");
    let target = Url::parse(&login_url).map_err(|e| e.to_string())?;
    let cookie_header =
        build_cookie_header(&webview.cookies_for_url(target.clone()).unwrap_or_default());
    let mut req = client
        .post(&login_url)
        .header(reqwest::header::ORIGIN, PLAYGROUND_ORIGIN)
        .header(reqwest::header::ACCEPT, "application/json");
    if !cookie_header.is_empty() {
        req = req.header(reqwest::header::COOKIE, cookie_header);
    }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("BFF login 启动失败: HTTP {}", resp.status()));
    }
    sync_set_cookies_to_webview(webview, &resp, &target);
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    let authorization_url = body
        .get("authorization_url")
        .and_then(Value::as_str)
        .ok_or_else(|| "BFF 未返回 authorization_url".to_string())?;
    let parsed_auth = Url::parse(authorization_url).map_err(|e| e.to_string())?;
    if parsed_auth.scheme() != "https" {
        return Err("授权地址必须走 HTTPS".to_string());
    }

    state.allow_auth_navigation.store(true, Ordering::SeqCst);
    webview
        .navigate(parsed_auth)
        .map_err(|e| format!("容器跳转授权页失败: {e}"))?;
    let _ = webview.set_focus();

    let deadline = Instant::now() + Duration::from_secs(BRIDGE_TIMEOUT_SECS - 5);
    while Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(2000)).await;
        if app
            .get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL)
            .is_none()
        {
            return Err("容器窗口已关闭".to_string());
        }
        if let Some(current_url) = webview.url().ok() {
            if current_url.origin().ascii_serialization() == PLAYGROUND_ORIGIN {
                let query = current_url.query().unwrap_or("");
                if query.contains("auth=denied") {
                    let _ = webview.navigate(Url::parse(PLAYGROUND_ORIGIN).unwrap());
                    return Err("你已取消授权".to_string());
                }
                if query.contains("auth=failed") {
                    let _ = webview.navigate(Url::parse(PLAYGROUND_ORIGIN).unwrap());
                    return Err("授权未完成或已失效，请重试".to_string());
                }
            }
        }
        if let Ok(session) = fetch_bff_session(&client, webview, false).await {
            if session.get("authenticated").and_then(Value::as_bool) == Some(true) {
                let mut result = session;
                if let Some(map) = result.as_object_mut() {
                    map.insert("ok".to_string(), Value::Bool(true));
                }
                let _ = webview.unminimize();
                let _ = webview.show();
                let _ = webview.set_focus();
                return Ok(result);
            }
        }
    }
    Ok(json!({ "authenticated": false, "ok": false, "error": "login_timeout" }))
}

/// 处理自定义协议桥请求：严格校验来源窗口 label 和 Origin/Referer，并配对回传 Promise。
pub fn handle_bridge_protocol(
    ctx: tauri::UriSchemeContext<'_, tauri::Wry>,
    request: tauri::http::Request<Vec<u8>>,
    responder: tauri::UriSchemeResponder,
) {
    let app = ctx.app_handle().clone();
    let label = ctx.webview_label().to_string();
    let origin_header = request
        .headers()
        .get(tauri::http::header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let referer_header = request
        .headers()
        .get(tauri::http::header::REFERER)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let uri: Result<Url, _> = Url::parse(&request.uri().to_string());

    let (envelope, page_url_ok) = match uri {
        Ok(parsed) => {
            let ctx_ok = validate_bridge_request_context(
                &label,
                &parsed,
                origin_header.as_deref(),
                referer_header.as_deref(),
            );
            let page_param = extract_query_param(&parsed, "page");
            let page_ok = page_param
                .as_deref()
                .and_then(|p| Url::parse(p).ok())
                .map(|u| {
                    u.scheme() == "https"
                        && ALLOWED_ORIGINS.contains(&u.origin().ascii_serialization().as_str())
                })
                .unwrap_or(false);
            let body_param = extract_query_param(&parsed, "body").unwrap_or_default();
            if ctx_ok.is_err() || !page_ok {
                (None, false)
            } else {
                (parse_bridge_envelope(body_param.as_bytes()).ok(), true)
            }
        }
        Err(_) => (None, false),
    };

    tauri::async_runtime::spawn(async move {
        let response = match envelope {
            None if !page_url_ok => {
                bridge_response(403, b"{\"error\":\"forbidden_origin\"}".to_vec())
            }
            None => bridge_response(400, b"{\"error\":\"invalid_bridge_request\"}".to_vec()),
            Some(env) => {
                let result = perform_bridge_action(app.clone(), env.action, env.payload).await;
                let full = build_auth_bridge_envelope(&env.request_id, &result);
                if let Some(webview) = app.get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL) {
                    if let Ok(script) = build_bridge_resolve_script(&env.request_id, &full) {
                        let _ = webview.eval(script);
                    }
                }
                bridge_response(200, b"{\"ok\":true}".to_vec())
            }
        };
        responder.respond(response);
    });
}

/// 销毁容器窗口并清理内存桥状态（切号、登出或退出游乐场时调用）。
pub fn destroy_container_window(app: &AppHandle) -> bool {
    let state = app.state::<Arc<MiniAppContainerState>>();
    if let Ok(mut pending) = state.inner.lock() {
        pending.clear();
    }
    if let Some(webview) = app.get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL) {
        webview.destroy().is_ok()
    } else {
        false
    }
}

/// 打开 App 内原生受控容器（仅 `main` 窗口可调用）。
#[tauri::command]
pub async fn mini_app_open(
    window: WebviewWindow,
    app_id: String,
    title: Option<String>,
    launch_url: String,
    allowed_origins: Vec<String>,
    student_id: Option<String>,
) -> Result<MiniAppOpenResult, String> {
    ensure_main_caller(&window)?;
    let req = MiniAppOpenRequest {
        app_id,
        title,
        launch_url,
        allowed_origins,
        student_id,
    };
    let target = validate_container_open_request(&req)?;
    let app = window.app_handle().clone();
    let state: Arc<MiniAppContainerState> =
        app.state::<Arc<MiniAppContainerState>>().inner().clone();

    let next_scope = req
        .student_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if let Ok(mut scope) = state.student_scope.lock() {
        if scope.is_some() && scope.as_deref() != next_scope {
            drop(scope);
            destroy_container_window(&app);
        } else if let Some(sid) = next_scope {
            *scope = Some(sid.to_string());
        }
    }

    if let Some(existing) = app.get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL) {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(MiniAppOpenResult {
            ok: true,
            window_label: MINI_APP_CONTAINER_WINDOW_LABEL.to_string(),
            reused: true,
        });
    }

    let nav_app = app.clone();
    let nav_state = state.clone();
    let title_text = req
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(PLAYGROUND_DISPLAY_NAME)
        .chars()
        .take(60)
        .collect::<String>();
    let allowed_for_nav = ALLOWED_ORIGINS.map(str::to_string).to_vec();

    let mut builder = WebviewWindowBuilder::new(
        &app,
        MINI_APP_CONTAINER_WINDOW_LABEL,
        WebviewUrl::External(target),
    )
    .title(format!("{title_text} - Mini-HBUT 受控容器（Ctrl+O 浏览器打开）"))
    .inner_size(1180.0, 780.0)
    .min_inner_size(360.0, 480.0)
    .resizable(true)
    .user_agent(&format!(
        "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 {APP_CENTER_CONTAINER_UA_TOKEN}"
    ))
    .initialization_script(build_container_initialization_script())
    .on_navigation(move |nav_url| {
        let allowed_once = nav_state.allow_auth_navigation.load(Ordering::SeqCst);
        match classify_container_navigation(nav_url, &allowed_for_nav, allowed_once) {
            ContainerNavigationDecision::Allow => true,
            ContainerNavigationDecision::AllowOneShotAuth => {
                nav_state.allow_auth_navigation.store(false, Ordering::SeqCst);
                true
            }
            ContainerNavigationDecision::ForwardSchoolLogin { canonical_url } => {
                emit_school_login_to_main(&nav_app, &canonical_url);
                false
            }
            ContainerNavigationDecision::ForwardDeepLink { url } => {
                forward_deep_link_to_main(&nav_app, &url);
                false
            }
            ContainerNavigationDecision::Block => false,
        }
    });

    #[cfg(any(
        target_os = "windows",
        all(target_os = "linux", not(target_env = "ohos"))
    ))]
    if let Ok(data_dir) = app.path().app_data_dir() {
        builder = builder.data_directory(data_dir.join("mini-app-playground-profile"));
    }

    let created = builder
        .build()
        .map_err(|e| format!("创建游乐场受控容器失败: {e}"))?;
    let _ = created.set_focus();
    Ok(MiniAppOpenResult {
        ok: true,
        window_label: MINI_APP_CONTAINER_WINDOW_LABEL.to_string(),
        reused: false,
    })
}

/// 关闭容器（退出游乐场 / 切号清理）。
#[tauri::command]
pub async fn mini_app_close(window: WebviewWindow) -> Result<bool, String> {
    ensure_main_caller(&window)?;
    let app = window.app_handle().clone();
    // 销毁前通知 BFF 销毁服务端会话（最多等待 3 秒，网络异常不阻塞本地清理）。
    if let Some(webview) = app.get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL) {
        let cookie_url = format!("{PLAYGROUND_ORIGIN}/");
        let cookies = webview
            .cookies_for_url(Url::parse(&cookie_url).unwrap())
            .unwrap_or_default();
        let cookie_header = build_cookie_header(&cookies);
        if let Ok(client) = reqwest::Client::builder()
            .timeout(Duration::from_secs(3))
            .redirect(reqwest::redirect::Policy::limited(2))
            .build()
        {
            let mut req = client
                .post(format!("{PLAYGROUND_ORIGIN}/auth/logout"))
                .header(reqwest::header::ORIGIN, PLAYGROUND_ORIGIN);
            if !cookie_header.is_empty() {
                req = req.header(reqwest::header::COOKIE, cookie_header);
            }
            let _ = tokio::time::timeout(Duration::from_millis(2800), req.send()).await;
        }
        for cookie in cookies {
            let _ = webview.delete_cookie(cookie);
        }
    }
    Ok(destroy_container_window(&app))
}

/// 逃生口：在系统浏览器打开游乐场 HTTPS 首页。
#[tauri::command]
pub async fn mini_app_open_external(window: WebviewWindow) -> Result<bool, String> {
    ensure_main_caller(&window)?;
    crate::transport::tauri::system::open_external_url_impl(
        window.app_handle(),
        PLAYGROUND_ORIGIN,
    )?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn rejects_http_and_non_allowlisted_origins() {
        for bad in [
            "http://playground.xn--vhq74jc2fzpchter27a.com/",
            "https://evil.example.com/",
            "https://playground.xn--vhq74jc2fzpchter27a.com.evil/",
            "javascript:alert(1)",
            "https://user:pw@playground.xn--vhq74jc2fzpchter27a.com/",
        ] {
            let req = MiniAppOpenRequest {
                app_id: PLAYGROUND_APP_ID.to_string(),
                title: None,
                launch_url: bad.to_string(),
                allowed_origins: vec![PLAYGROUND_ORIGIN.to_string()],
                student_id: None,
            };
            assert!(
                validate_container_open_request(&req).is_err(),
                "应拒绝 {bad}"
            );
        }
        let good = MiniAppOpenRequest {
            app_id: PLAYGROUND_APP_ID.to_string(),
            title: None,
            launch_url: format!("{PLAYGROUND_ORIGIN}/"),
            allowed_origins: vec![PLAYGROUND_ORIGIN.to_string()],
            student_id: None,
        };
        assert!(validate_container_open_request(&good).is_ok());
    }

    #[test]
    fn container_label_is_absent_from_capability_windows() {
        let manifest_dir = env!("CARGO_MANIFEST_DIR");
        let cap = fs::read_to_string(format!("{manifest_dir}/capabilities/main.json"))
            .expect("读取 capabilities/main.json");
        let value: Value = serde_json::from_str(&cap).expect("解析 capability JSON");
        let windows = value.get("windows").and_then(Value::as_array).unwrap();
        let labels: Vec<&str> = windows.iter().filter_map(Value::as_str).collect();
        assert!(labels.contains(&"main"));
        assert!(!labels.contains(&MINI_APP_CONTAINER_WINDOW_LABEL));
        assert!(!labels.iter().any(|l| l.starts_with("mini-app")));
    }

    #[test]
    fn bridge_context_rejects_wrong_label_and_foreign_origin() {
        let uri = Url::parse(&format!(
            "{BRIDGE_URI_SCHEME}://localhost{BRIDGE_PATH}?body=x&page=y"
        ))
        .unwrap();
        assert!(validate_bridge_request_context(
            MINI_APP_CONTAINER_WINDOW_LABEL,
            &uri,
            Some(PLAYGROUND_ORIGIN),
            None
        )
        .is_ok());
        assert!(
            validate_bridge_request_context("main", &uri, Some(PLAYGROUND_ORIGIN), None).is_err()
        );
        assert!(validate_bridge_request_context(
            MINI_APP_CONTAINER_WINDOW_LABEL,
            &uri,
            Some("https://evil.example"),
            None
        )
        .is_err());
    }

    #[test]
    fn request_id_pairing_and_injection_guard() {
        assert!(validate_request_id("req_123-abc").is_ok());
        assert!(validate_request_id("bad\"id;alert(1)").is_err());
        assert!(validate_request_id("").is_err());
        let script = build_bridge_resolve_script(
            "req_1",
            &json!({ "request_id": "req_1", "authenticated": true }),
        )
        .unwrap();
        assert!(script.contains("req_1"));
        assert!(script.contains("authenticated"));
    }

    #[test]
    fn bridge_envelope_matches_sdk_contract() {
        let ok_env = build_auth_bridge_envelope(
            "req_1",
            &json!({ "authenticated": true, "ok": true, "session_expires_at": "2030-01-01T00:00:00.000Z" }),
        );
        assert_eq!(ok_env["type"], "mini-hbut:container:auth-result");
        assert_eq!(ok_env["request_id"], "req_1");
        assert_eq!(ok_env["ok"], true);
        assert_eq!(ok_env["data"]["authenticated"], true);
        assert!(ok_env.get("session_expires_at").is_none());

        let fail_env =
            build_auth_bridge_envelope("req_2", &json!({ "authenticated": false, "ok": true }));
        assert_eq!(fail_env["ok"], false);
        assert_eq!(fail_env["status"], 401);
    }

    #[test]
    fn navigation_guard_blocks_foreign_https_and_forwards_deeplinks() {
        let foreign = Url::parse("https://sso.hbut.site/oauth").unwrap();
        assert_eq!(
            classify_container_navigation(&foreign, &ALLOWED_ORIGINS.map(str::to_string), false),
            ContainerNavigationDecision::Block
        );
        assert_eq!(
            classify_container_navigation(&foreign, &ALLOWED_ORIGINS.map(str::to_string), true),
            ContainerNavigationDecision::AllowOneShotAuth
        );
        let link = "minihbut://school-login?request_id=slr_AbCdEfGhIjKlMnOpQrStUv&code=AbCdEfGhIjKlMnOpQrStUv";
        let nav = classify_container_navigation(
            &Url::parse(link).unwrap(),
            &ALLOWED_ORIGINS.map(str::to_string),
            false,
        );
        assert!(matches!(
            nav,
            ContainerNavigationDecision::ForwardSchoolLogin { .. }
        ));
        assert!(build_container_initialization_script().contains("window.miniHbutNative"));
        assert!(!build_container_initialization_script().contains("__TAURI__.invoke"));
    }
}
