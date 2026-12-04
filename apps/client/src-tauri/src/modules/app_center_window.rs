//! 应用中心第三方应用独立无权限子窗口（#1251，路线 A）。
//!
//! ## 安全模型
//!
//! 1. **零 Tauri IPC 权限**：所有第三方应用窗口 label 固定为 `app-center-<app_id>`，
//!    永远不会等于 `"main"`；而 `capabilities/main.json` 仅授予 `"windows": ["main"]`，
//!    同时本模块命令也再次校验调用方窗口必须为 `"main"`（纵深防御）。
//! 2. **隐私会话隔离**：桌面端强制开启 `.incognito(true)`，与主窗口学校 Cookie、
//!    localStorage、IndexedDB 零共享；退出/切号时可由 `app_center_close_all_windows`
//!    一键销毁所有第三方窗口。
//! 3. **严格准入与导航守卫**：
//!    - `allowed_origins` 为空或包含非裸 HTTPS / 通配符 / userinfo 时一律 fail closed 拒绝；
//!    - 仅允许 `https://` 启动地址（仅 debug 构建且显式 `HBUT_APP_CENTER_ALLOW_LOCAL=1` 时
//!      放行 `http://127.0.0.1:<port>` 本地联调），且其 origin 必须精确命中 `allowed_origins`；
//!    - 导航命中合法 `minihbut://school-login?request_id=slr_<22>&code=<22>` 时拦截加载，
//!      向 `"main"` 窗口转发事件 `app-center://school-login-request` 并尝试聚焦主窗口；
//!    - 危险 scheme（`javascript:`、`file:`、`tauri:`、`data:` 等）一律拦截返回 `false`；
//!    - 日志绝不打印 `code` 或完整深链。

use serde::Serialize;
use tauri::WebviewWindow;
use url::Url;

#[cfg(desktop)]
use serde_json::json;
#[cfg(desktop)]
use std::time::Duration;
#[cfg(desktop)]
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

/// 应用中心子窗口固定 label 前缀（保证永远不会等于 `"main"`）。
pub const APP_CENTER_WINDOW_PREFIX: &str = "app-center-";

/// 子窗口拦截到 `minihbut://school-login` 后转发给主窗口的事件名。
pub const APP_CENTER_SCHOOL_LOGIN_EVENT: &str = "app-center://school-login-request";

/// 仅 debug 构建生效的本地联调环境变量（允许 `http://127.0.0.1:<port>`）。
const ALLOW_LOCAL_ENV: &str = "HBUT_APP_CENTER_ALLOW_LOCAL";

/// 深链总长度上限（与前端 `MINI_HBUT_DEEPLINK_MAX_LENGTH` 对齐，防解析放大）。
const MAX_DEEPLINK_LEN: usize = 2048;

#[cfg(desktop)]
const DEFAULT_WINDOW_WIDTH: f64 = 1180.0;
#[cfg(desktop)]
const DEFAULT_WINDOW_HEIGHT: f64 = 780.0;
#[cfg(desktop)]
const MAX_TITLE_CHARS: usize = 80;

/// 打开独立应用窗口的统一返回体。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppCenterOpenWindowResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reused: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fallback: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

/// 经严格校验的 `minihbut://school-login` 深链结构。
///
/// 安全红线：`code` 与 `canonical_url` 为短期敏感凭据，自定义 `Debug` 强制脱敏，
/// 避免任何日志格式化意外泄露 `code`。
#[derive(Clone, PartialEq, Eq)]
pub struct SchoolLoginDeepLink {
    pub request_id: String,
    pub canonical_url: String,
}

impl SchoolLoginDeepLink {
    /// 仅保留 `request_id` 前 8 位（与 `school_verify::login::short_request_id` 同口径）。
    pub fn short_request_id(&self) -> String {
        crate::school_verify::login::short_request_id(&self.request_id)
    }
}

impl std::fmt::Debug for SchoolLoginDeepLink {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SchoolLoginDeepLink")
            .field("request_id", &self.short_request_id())
            .field("canonical_url", &"<redacted>")
            .finish()
    }
}

/// 子窗口导航拦截决策（纯数据枚举，便于单元测试覆盖全部路径）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NavigationDecision {
    /// 放行正常的 `https://`（或 debug 本地白名单 `http://127.0.0.1:<port>`）导航。
    Allow,
    /// 命中合法 `minihbut://school-login`，拦截子窗口加载并转发至 `"main"` 窗口。
    ForwardSchoolLogin(SchoolLoginDeepLink),
    /// 拦截危险 scheme、带 userinfo 或未授权协议的导航。
    Block,
}

/// 校验第三方应用 ID：仅匹配 `^[a-z0-9][a-z0-9_-]{1,63}$`（2~64 字节 ASCII）。
pub fn validate_app_window_id(app_id: &str) -> Result<String, String> {
    let bytes = app_id.as_bytes();
    if bytes.len() < 2 || bytes.len() > 64 {
        return Err("应用标识长度必须为 2~64 个字符".to_string());
    }
    if !(bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit()) {
        return Err("应用标识必须以小写字母或数字开头".to_string());
    }
    if !bytes[1..]
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_' || *b == b'-')
    {
        return Err("应用标识仅允许小写字母、数字、下划线或连字符".to_string());
    }
    Ok(app_id.to_string())
}

/// 根据校验后的 `app_id` 生成子窗口 label（固定 `app-center-<app_id>`，永远不为 `"main"`）。
pub fn build_app_window_label(app_id: &str) -> Result<String, String> {
    let valid_id = validate_app_window_id(app_id)?;
    let label = format!("{APP_CENTER_WINDOW_PREFIX}{valid_id}");
    if label == "main" || !label.starts_with(APP_CENTER_WINDOW_PREFIX) {
        return Err("非法的应用窗口标识".to_string());
    }
    Ok(label)
}

/// 判断 label 是否属于应用中心独立子窗口（永不匹配 `"main"`）。
pub fn is_app_center_window_label(label: &str) -> bool {
    label != "main" && label.starts_with(APP_CENTER_WINDOW_PREFIX)
}

/// 是否开启 debug 本地联调白名单（仅 debug 构建且 `HBUT_APP_CENTER_ALLOW_LOCAL=1`）。
fn local_dev_origin_allowed() -> bool {
    if !cfg!(debug_assertions) {
        return false;
    }
    std::env::var(ALLOW_LOCAL_ENV)
        .map(|value| value.trim() == "1")
        .unwrap_or(false)
}

/// 检查原始 URL 的 authority 段是否出现 `@`（连空 userinfo 如 `https://@host/` 也拒绝）。
fn raw_authority_contains_at(raw_url: &str) -> bool {
    let Some(pos) = raw_url.find("://") else {
        return false;
    };
    let rest = &raw_url[pos + 3..];
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    rest[..authority_end].contains('@')
}

/// 拆分并校验裸 authority（`host` 或 `host:port`），拒绝路径、query、fragment、通配符与 userinfo。
fn split_raw_authority(authority: &str) -> Result<(&str, Option<u16>), String> {
    if authority.is_empty()
        || authority.contains(['/', '?', '#', '@', '*', '\\'])
        || authority
            .chars()
            .any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("origin 只能包含裸主机名与可选端口".to_string());
    }

    let (raw_host, port_opt) = if authority.starts_with('[') {
        let Some(end) = authority.find(']') else {
            return Err("origin IPv6 主机格式无效".to_string());
        };
        let host = &authority[..=end];
        let rest = &authority[end + 1..];
        if rest.is_empty() {
            (host, None)
        } else if let Some(port_str) = rest.strip_prefix(':') {
            (host, Some(parse_strict_port(port_str)?))
        } else {
            return Err("origin 端口格式无效".to_string());
        }
    } else if let Some((host, port_str)) = authority.split_once(':') {
        if port_str.contains(':') {
            return Err("origin 端口格式无效".to_string());
        }
        (host, Some(parse_strict_port(port_str)?))
    } else {
        (authority, None)
    };

    if raw_host.is_empty() || raw_host.starts_with('.') || raw_host.ends_with('.') {
        return Err("origin 主机名无效".to_string());
    }
    Ok((raw_host, port_opt))
}

fn parse_strict_port(port_str: &str) -> Result<u16, String> {
    if port_str.is_empty()
        || port_str.starts_with('0')
        || !port_str.bytes().all(|b| b.is_ascii_digit())
    {
        return Err("origin 端口必须为有效数字".to_string());
    }
    let port = port_str
        .parse::<u16>()
        .map_err(|_| "origin 端口超出有效范围".to_string())?;
    if port == 0 {
        return Err("origin 端口不能为 0".to_string());
    }
    Ok(port)
}

/// 校验裸 origin（支持通过 `allow_local` 参数进行确定性单测）。
fn validate_bare_https_origin_with_local(
    origin: &str,
    allow_local: bool,
) -> Result<String, String> {
    if origin.is_empty()
        || origin != origin.trim()
        || origin.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("origin 不能为空且不能包含空白或控制字符".to_string());
    }
    if origin.contains(['*', '?', '#', '@', '\\']) {
        return Err("origin 不能包含通配符、userinfo、查询串或锚点".to_string());
    }

    if let Some(authority) = origin.strip_prefix("https://") {
        let (raw_host, _raw_port) = split_raw_authority(authority)?;
        if raw_host.bytes().any(|b| b.is_ascii_uppercase()) {
            return Err("origin 主机名必须为小写".to_string());
        }
        let parsed = Url::parse(origin).map_err(|_| "origin 格式无效".to_string())?;
        if parsed.scheme() != "https"
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.query().is_some()
            || parsed.fragment().is_some()
            || parsed.path() != "/"
        {
            return Err("origin 必须为裸 https://host[:port]".to_string());
        }
        let Some(parsed_host) = parsed.host_str() else {
            return Err("origin 缺少主机名".to_string());
        };
        if raw_host != parsed_host {
            return Err("origin 主机名未规范化或包含非法字符".to_string());
        }
        return Ok(parsed.origin().ascii_serialization());
    }

    if let Some(authority) = origin.strip_prefix("http://") {
        if !allow_local {
            return Err("仅允许裸 https://host[:port] 来源".to_string());
        }
        let (raw_host, raw_port) = split_raw_authority(authority)?;
        if raw_host != "127.0.0.1" || raw_port.is_none() {
            return Err("本地联调来源仅允许 http://127.0.0.1:<port>".to_string());
        }
        let parsed = Url::parse(origin).map_err(|_| "本地 origin 格式无效".to_string())?;
        if parsed.scheme() != "http"
            || parsed.host_str() != Some("127.0.0.1")
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.query().is_some()
            || parsed.fragment().is_some()
            || parsed.path() != "/"
        {
            return Err("本地联调来源必须为裸 http://127.0.0.1:<port>".to_string());
        }
        return Ok(parsed.origin().ascii_serialization());
    }

    Err("origin 必须使用 https:// 协议".to_string())
}

/// 校验裸 HTTPS origin：`https://host[:port]`（小写 host、无 path/query/hash、无 userinfo、无 `*`；
/// 仅 debug 构建 + `HBUT_APP_CENTER_ALLOW_LOCAL=1` 允许 `http://127.0.0.1:<port>`）。
pub fn validate_bare_https_origin(origin: &str) -> Result<String, String> {
    validate_bare_https_origin_with_local(origin, local_dev_origin_allowed())
}

/// 校验启动 URL 并精确匹配非空 `allowed_origins` 白名单（可注入 `allow_local` 供单测）。
fn validate_app_launch_url_with_local(
    launch_url: &str,
    allowed_origins: &[String],
    allow_local: bool,
) -> Result<Url, String> {
    if allowed_origins.is_empty() {
        return Err("allowed_origins 白名单不能为空".to_string());
    }

    let mut normalized_allowlist = Vec::with_capacity(allowed_origins.len());
    for raw_origin in allowed_origins {
        let valid = validate_bare_https_origin_with_local(raw_origin, allow_local)?;
        normalized_allowlist.push(valid);
    }

    if launch_url.chars().any(|c| c.is_control()) {
        return Err("启动地址不能包含控制字符".to_string());
    }
    let raw = launch_url.trim();
    if raw.is_empty() {
        return Err("启动地址不能为空".to_string());
    }
    if raw_authority_contains_at(raw) {
        return Err("启动地址禁止包含 userinfo".to_string());
    }

    let parsed = Url::parse(raw).map_err(|_| "启动地址格式无效".to_string())?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("启动地址禁止包含 userinfo".to_string());
    }

    match parsed.scheme() {
        "https" => {
            if parsed.host_str().unwrap_or("").is_empty() {
                return Err("启动地址缺少主机名".to_string());
            }
        }
        "http" => {
            if !allow_local {
                return Err("启动地址必须使用 https:// 协议".to_string());
            }
            if parsed.host_str() != Some("127.0.0.1") {
                return Err("本地联调启动地址仅允许 http://127.0.0.1:<port>".to_string());
            }
            let after_scheme = raw.get("http://".len()..).unwrap_or("");
            let authority_end = after_scheme
                .find(['/', '?', '#'])
                .unwrap_or(after_scheme.len());
            let (_host, port_opt) = split_raw_authority(&after_scheme[..authority_end])?;
            if port_opt.is_none() {
                return Err("本地联调启动地址必须显式指定端口".to_string());
            }
        }
        _ => {
            return Err("启动地址必须使用 https:// 协议".to_string());
        }
    }

    let origin = parsed.origin().ascii_serialization();
    if !normalized_allowlist
        .iter()
        .any(|allowed| allowed == &origin)
    {
        return Err("启动地址来源不在允许的 origin 白名单内".to_string());
    }

    Ok(parsed)
}

/// 校验第三方应用启动 URL：必须合法 `https://`（无 userinfo），
/// 且提取的 origin 精确命中非空 `allowed_origins` 白名单（空列表一律 fail closed 拒绝）。
pub fn validate_app_launch_url(
    launch_url: &str,
    allowed_origins: &[String],
) -> Result<Url, String> {
    validate_app_launch_url_with_local(launch_url, allowed_origins, local_dev_origin_allowed())
}

/// 识别并校验 `minihbut://school-login?request_id=slr_<22>&code=<22>` 深链。
///
/// - 拒绝超长 URL、控制字符、userinfo、非 `minihbut` scheme、非 `school-login` host、
///   非空/非 `/` 路径、重复参数及形状不符的 `request_id` / `code`；
/// - 返回仅含规范化最小参数的脱敏结构，供转发至 `"main"` 窗口。
pub fn extract_school_login_deeplink(raw_url: &str) -> Option<SchoolLoginDeepLink> {
    if raw_url.is_empty()
        || raw_url.len() > MAX_DEEPLINK_LEN
        || raw_url.chars().any(|c| c.is_control())
    {
        return None;
    }
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_DEEPLINK_LEN || raw_authority_contains_at(trimmed)
    {
        return None;
    }

    let parsed = Url::parse(trimmed).ok()?;
    if parsed.scheme() != "minihbut" {
        return None;
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return None;
    }
    if parsed.host_str() != Some("school-login") || parsed.port().is_some() {
        return None;
    }
    if !matches!(parsed.path(), "" | "/") {
        return None;
    }

    let mut request_id: Option<String> = None;
    let mut code: Option<String> = None;
    for (key, value) in parsed.query_pairs() {
        match key.as_ref() {
            "request_id" => {
                if request_id.is_some() {
                    return None;
                }
                request_id = Some(value.into_owned());
            }
            "code" => {
                if code.is_some() {
                    return None;
                }
                code = Some(value.into_owned());
            }
            _ => {}
        }
    }

    let request_id = request_id?;
    let code = code?;
    if !crate::school_verify::login::is_valid_request_id(&request_id)
        || !crate::school_verify::login::is_valid_code(&code)
    {
        return None;
    }

    let canonical_url = format!("minihbut://school-login?request_id={request_id}&code={code}");
    Some(SchoolLoginDeepLink {
        request_id,
        canonical_url,
    })
}

/// 判定子窗口导航动作：
/// - `minihbut://school-login?...`（校验通过）→ 拦截加载并转发给主窗口；
/// - 正常 `https://`（无 userinfo，含 Casdoor OIDC / `mini.hbut.site/authorize` / 应用回调）→ 放行；
/// - 仅 debug 本地联调且精确命中 `allowed_local_origins` 的 `http://127.0.0.1:<port>` → 放行；
/// - 其余一切协议（`javascript:`、`file:`、`tauri:`、`data:`、明文 `http:`、非法 `minihbut:`）→ 拦截。
pub fn classify_window_navigation(
    nav_url: &Url,
    allowed_local_origins: &[String],
    allow_local: bool,
) -> NavigationDecision {
    match nav_url.scheme() {
        "minihbut" => match extract_school_login_deeplink(nav_url.as_str()) {
            Some(deeplink) => NavigationDecision::ForwardSchoolLogin(deeplink),
            None => NavigationDecision::Block,
        },
        "https" => {
            if !nav_url.username().is_empty()
                || nav_url.password().is_some()
                || nav_url.host_str().unwrap_or("").is_empty()
            {
                NavigationDecision::Block
            } else {
                NavigationDecision::Allow
            }
        }
        "http" => {
            if allow_local
                && nav_url.username().is_empty()
                && nav_url.password().is_none()
                && nav_url.host_str() == Some("127.0.0.1")
                && allowed_local_origins
                    .iter()
                    .any(|allowed| allowed == &nav_url.origin().ascii_serialization())
            {
                NavigationDecision::Allow
            } else {
                NavigationDecision::Block
            }
        }
        _ => NavigationDecision::Block,
    }
}

/// 纵深防御：仅允许主窗口（`"main"`）调用应用中心窗口管理命令。
fn ensure_main_window_caller(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("APP_CENTER_FORBIDDEN_WINDOW: 仅允许主窗口调用应用中心窗口命令".to_string());
    }
    Ok(())
}

#[cfg(desktop)]
fn sanitize_window_title(title: &str, app_id: &str) -> String {
    let cleaned: String = title
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(MAX_TITLE_CHARS)
        .collect();
    if cleaned.is_empty() {
        format!("{app_id} - Mini-HBUT")
    } else {
        cleaned
    }
}

#[cfg(desktop)]
fn forward_school_login_to_main(app: &AppHandle, app_id: &str, deeplink: &SchoolLoginDeepLink) {
    // 安全红线：日志只记录脱敏后的 request_id 前缀，绝不输出 code 或完整 URL。
    log::info!(
        "app_center_window 拦截并转发 school-login app_id={} request={}",
        app_id,
        deeplink.short_request_id()
    );
    let _ = app.emit_to(
        "main",
        APP_CENTER_SCHOOL_LOGIN_EVENT,
        json!({
            "appId": app_id,
            "url": deeplink.canonical_url,
        }),
    );
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
    } else if let Some(main_win) = app.get_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
    }
}

/// 打开经审核第三方应用的桌面独立无权限子窗口（`incognito(true)` + 导航拦截）。
#[cfg(desktop)]
#[tauri::command]
pub async fn app_center_open_window(
    window: WebviewWindow,
    app_id: String,
    title: String,
    launch_url: String,
    allowed_origins: Vec<String>,
) -> Result<AppCenterOpenWindowResult, String> {
    ensure_main_window_caller(&window)?;
    let app = window.app_handle().clone();

    let valid_id = validate_app_window_id(&app_id)?;
    let label = build_app_window_label(&valid_id)?;
    let allow_local = local_dev_origin_allowed();
    let target_url =
        validate_app_launch_url_with_local(&launch_url, &allowed_origins, allow_local)?;

    // 仅在 debug 本地联调开启时收集白名单内的 `http://127.0.0.1:<port>` origin，
    // 绝不放行任意明文 http（尤其是 4399 本地 Bridge）。
    let allowed_local_origins: Vec<String> = if allow_local {
        allowed_origins
            .iter()
            .filter_map(|origin| validate_bare_https_origin_with_local(origin, true).ok())
            .filter(|origin| origin.starts_with("http://127.0.0.1"))
            .collect()
    } else {
        Vec::new()
    };

    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.unminimize();
        let _ = existing.show();
        if existing.set_focus().is_ok() {
            return Ok(AppCenterOpenWindowResult {
                ok: true,
                window_label: Some(label),
                reused: Some(true),
                fallback: None,
                reason: None,
            });
        }
        let _ = existing.destroy();
        tokio::time::sleep(Duration::from_millis(120)).await;
    }

    let window_title = sanitize_window_title(&title, &valid_id);
    let app_for_nav = app.clone();
    let app_id_for_nav = valid_id.clone();

    let created = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(target_url))
        .title(window_title)
        .inner_size(DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT)
        .resizable(true)
        // 强制隐私模式：与主窗口学校 Cookie / localStorage / IndexedDB 零共享。
        .incognito(true)
        .on_navigation(move |nav_url| {
            match classify_window_navigation(nav_url, &allowed_local_origins, allow_local) {
                NavigationDecision::Allow => true,
                NavigationDecision::ForwardSchoolLogin(deeplink) => {
                    forward_school_login_to_main(&app_for_nav, &app_id_for_nav, &deeplink);
                    false
                }
                NavigationDecision::Block => false,
            }
        })
        .build()
        .map_err(|e| format!("创建应用中心独立窗口失败: {e}"))?;

    let _ = created.set_focus();
    Ok(AppCenterOpenWindowResult {
        ok: true,
        window_label: Some(label),
        reused: Some(false),
        fallback: None,
        reason: None,
    })
}

/// 移动端不支持独立无权限桌面子窗口：校验参数后返回降级指示，由上层走系统隔离浏览器。
#[cfg(not(desktop))]
#[tauri::command]
pub async fn app_center_open_window(
    window: WebviewWindow,
    app_id: String,
    _title: String,
    launch_url: String,
    allowed_origins: Vec<String>,
) -> Result<AppCenterOpenWindowResult, String> {
    ensure_main_window_caller(&window)?;
    let _valid_id = validate_app_window_id(&app_id)?;
    let _url = validate_app_launch_url(&launch_url, &allowed_origins)?;

    Ok(AppCenterOpenWindowResult {
        ok: false,
        window_label: None,
        reused: None,
        fallback: Some("external_browser".to_string()),
        reason: Some("desktop_window_unsupported".to_string()),
    })
}

/// 关闭全部 `app-center-*` 独立窗口并返回关闭数量（供登出 / 切换账号时立即清理第三方会话）。
#[cfg(desktop)]
#[tauri::command]
pub async fn app_center_close_all_windows(window: WebviewWindow) -> Result<usize, String> {
    ensure_main_window_caller(&window)?;
    let app = window.app_handle();

    let mut closed = 0usize;
    for (label, target) in app.webview_windows() {
        if !is_app_center_window_label(&label) {
            continue;
        }
        // 使用 destroy 防止恶意页面通过 beforeunload 阻断退出清理。
        if target.destroy().is_ok() {
            closed += 1;
        }
    }
    Ok(closed)
}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn app_center_close_all_windows(window: WebviewWindow) -> Result<usize, String> {
    ensure_main_window_caller(&window)?;
    Ok(0)
}

/// 列出当前已打开的 `app-center-*` 窗口 label（按字典序返回）。
#[cfg(desktop)]
#[tauri::command]
pub async fn app_center_list_windows(window: WebviewWindow) -> Result<Vec<String>, String> {
    ensure_main_window_caller(&window)?;
    let app = window.app_handle();

    let mut labels: Vec<String> = app
        .webview_windows()
        .into_keys()
        .filter(|label| is_app_center_window_label(label.as_str()))
        .collect();
    labels.sort();
    Ok(labels)
}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn app_center_list_windows(window: WebviewWindow) -> Result<Vec<String>, String> {
    ensure_main_window_caller(&window)?;
    Ok(Vec::new())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    const VALID_REQUEST_ID: &str = "slr_AbCdEfGhIjKlMnOpQrStUv";
    const VALID_CODE: &str = "0123456789abcdefABCDEF";

    #[test]
    fn validates_app_window_id_and_label_never_equals_main() {
        // 合法 ID（含边界长度 2 与 64，以及特殊值 "main"）
        assert_eq!(validate_app_window_id("ab").unwrap(), "ab");
        assert_eq!(validate_app_window_id("0-demo_1").unwrap(), "0-demo_1");
        let max_id = format!("a{}", "b".repeat(63));
        assert_eq!(max_id.len(), 64);
        assert_eq!(validate_app_window_id(&max_id).unwrap(), max_id);

        // 即使 app_id 是 "main"，生成的窗口 label 仍为 "app-center-main"，永不等于 "main"
        let main_label = build_app_window_label("main").unwrap();
        assert_eq!(main_label, "app-center-main");
        assert_ne!(main_label, "main");
        assert!(is_app_center_window_label(&main_label));
        assert!(!is_app_center_window_label("main"));
        assert!(!is_app_center_window_label("more-module-demo"));

        // 非法 ID：过短、过长、大写、非法首字符、非法符号、路径穿越、空白
        let too_long = "a".repeat(65);
        for invalid in [
            "",
            "a",
            too_long.as_str(),
            "App1",
            "-abc",
            "_abc",
            "ab/cd",
            "ab..cd",
            "ab cd",
            " ab",
            "ab\n",
            "ab.cd",
        ] {
            assert!(
                validate_app_window_id(invalid).is_err(),
                "{invalid:?} 应被拒绝"
            );
            assert!(build_app_window_label(invalid).is_err());
        }
    }

    #[test]
    fn validates_bare_https_origins_strictly() {
        assert_eq!(
            validate_bare_https_origin_with_local("https://app.example.com", false).unwrap(),
            "https://app.example.com"
        );
        assert_eq!(
            validate_bare_https_origin_with_local("https://app.example.com:8443", false).unwrap(),
            "https://app.example.com:8443"
        );
        assert_eq!(
            validate_bare_https_origin_with_local("https://app.example.com:443", false).unwrap(),
            "https://app.example.com"
        );

        // 默认模式拒绝 http / 通配符 / 大写 host / path / query / hash / userinfo / 空白
        for invalid in [
            "",
            "*",
            "https://*",
            "https://*.example.com",
            "http://app.example.com",
            "http://127.0.0.1:5173",
            "https://APP.example.com",
            "https://app.example.com/",
            "https://app.example.com/path",
            "https://app.example.com?a=1",
            "https://app.example.com?",
            "https://app.example.com#frag",
            "https://app.example.com#",
            "https://user:pass@app.example.com",
            "https://user@app.example.com",
            "https://@app.example.com",
            "https://app.example.com:0",
            "https://app.example.com:0443",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "tauri://localhost",
            " https://app.example.com",
        ] {
            assert!(
                validate_bare_https_origin_with_local(invalid, false).is_err(),
                "{invalid:?} 应被拒绝"
            );
        }

        // debug 显式允许本地联调时仅放行 http://127.0.0.1:<port>
        assert_eq!(
            validate_bare_https_origin_with_local("http://127.0.0.1:5173", true).unwrap(),
            "http://127.0.0.1:5173"
        );
        assert!(validate_bare_https_origin_with_local("http://127.0.0.1", true).is_err());
        assert!(validate_bare_https_origin_with_local("http://localhost:5173", true).is_err());
        assert!(validate_bare_https_origin_with_local("http://example.com:8080", true).is_err());
        assert!(validate_bare_https_origin_with_local("http://127.0.0.1:5173/app", true).is_err());
    }

    #[test]
    fn validates_app_launch_url_fail_closed() {
        let allowlist = vec![
            "https://app.example.com".to_string(),
            "https://sub.example.com:8443".to_string(),
        ];

        // 精确命中白名单
        let ok_url = validate_app_launch_url_with_local(
            "https://app.example.com/home?tab=1",
            &allowlist,
            false,
        )
        .unwrap();
        assert_eq!(ok_url.as_str(), "https://app.example.com/home?tab=1");

        let ok_port_url = validate_app_launch_url_with_local(
            "https://sub.example.com:8443/index.html",
            &allowlist,
            false,
        )
        .unwrap();
        assert_eq!(ok_port_url.port(), Some(8443));

        // 空 allowed_origins 一律 fail closed 拒绝
        assert!(
            validate_app_launch_url_with_local("https://app.example.com/", &[], false).is_err()
        );

        // 白名单本身含通配符 / http / path 时一律 fail closed 拒绝
        assert!(validate_app_launch_url_with_local(
            "https://app.example.com/",
            &["*".to_string()],
            false
        )
        .is_err());
        assert!(validate_app_launch_url_with_local(
            "https://app.example.com/",
            &["https://*.example.com".to_string()],
            false
        )
        .is_err());
        assert!(validate_app_launch_url_with_local(
            "https://app.example.com/",
            &["https://app.example.com/path".to_string()],
            false
        )
        .is_err());

        // 跨 origin / 跨端口 / http / userinfo / 危险 scheme 一律拒绝
        for bad_launch in [
            "https://evil.example.com/",
            "https://app.example.com.evil.com/",
            "https://app.example.com:8443/",
            "http://app.example.com/",
            "https://user:pass@app.example.com/",
            "https://app.example.com@evil.example.com/",
            "https://@app.example.com/",
            "javascript:alert(1)",
            "file:///C:/Windows/win.ini",
            "tauri://localhost/index.html",
            "data:text/html,<h1>x</h1>",
            "https://app.example.com/\nfoo",
        ] {
            assert!(
                validate_app_launch_url_with_local(bad_launch, &allowlist, false).is_err(),
                "{bad_launch:?} 应被拒绝"
            );
        }

        // 本地联调模式仅接受精确命中的 http://127.0.0.1:<port>
        let local_allow = vec!["http://127.0.0.1:5173".to_string()];
        assert!(validate_app_launch_url_with_local(
            "http://127.0.0.1:5173/app",
            &local_allow,
            true
        )
        .is_ok());
        assert!(validate_app_launch_url_with_local(
            "http://127.0.0.1:4399/api/grades",
            &local_allow,
            true
        )
        .is_err());
    }

    #[test]
    fn extracts_and_redacts_school_login_deeplink() {
        let valid_url =
            format!("minihbut://school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}");
        let parsed = extract_school_login_deeplink(&valid_url).expect("应识别合法 school-login");
        assert_eq!(parsed.request_id, VALID_REQUEST_ID);
        assert_eq!(parsed.canonical_url, valid_url);
        assert_eq!(parsed.short_request_id(), "slr_AbCd…");

        // Debug 输出绝对不得包含 code
        let debug_repr = format!("{parsed:?}");
        assert!(!debug_repr.contains(VALID_CODE), "{debug_repr}");
        assert!(debug_repr.contains("<redacted>"), "{debug_repr}");

        // 带末尾斜杠与无关额外参数时归一剥离无关参数
        let noisy = format!(
            "minihbut://school-login/?request_id={VALID_REQUEST_ID}&code={VALID_CODE}&evil=1#hash"
        );
        let cleaned = extract_school_login_deeplink(&noisy).expect("应接受规范化路径");
        assert_eq!(cleaned.canonical_url, valid_url);

        // 恶意或畸形 URL 一律拒绝
        let oversized = format!(
            "minihbut://school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}&pad={}",
            "x".repeat(MAX_DEEPLINK_LEN)
        );
        let invalid_cases = vec![
            String::new(),
            // 其它 scheme
            format!("https://school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"),
            format!("javascript://school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"),
            // userinfo 混淆
            format!(
                "minihbut://attacker:pw@school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"
            ),
            format!("minihbut://@school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"),
            // 非 school-login host / 非法 path / 带端口
            format!("minihbut://identity?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"),
            format!(
                "minihbut://school-login/evil?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"
            ),
            format!("minihbut://school-login:80?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"),
            // 缺参 / 长度不对 / 重复参数 / 超长
            format!("minihbut://school-login?request_id={VALID_REQUEST_ID}"),
            format!("minihbut://school-login?code={VALID_CODE}"),
            format!("minihbut://school-login?request_id=slr_short&code={VALID_CODE}"),
            format!("minihbut://school-login?request_id={VALID_REQUEST_ID}&code=short"),
            format!(
                "minihbut://school-login?request_id={VALID_REQUEST_ID}&request_id={VALID_REQUEST_ID}&code={VALID_CODE}"
            ),
            oversized,
        ];
        for invalid in &invalid_cases {
            assert!(
                extract_school_login_deeplink(invalid).is_none(),
                "{invalid:?} 应被拒绝"
            );
        }
    }

    #[test]
    fn classifies_navigation_targets_safely() {
        // 正常 HTTPS 跳转（含 Casdoor OIDC 与回调）正常放行
        let casdoor = Url::parse("https://mini.hbut.site/authorize?client_id=demo").unwrap();
        assert_eq!(
            classify_window_navigation(&casdoor, &[], false),
            NavigationDecision::Allow
        );

        // 合法 school-login 深链：拦截加载并转发给主窗口
        let school_login = Url::parse(&format!(
            "minihbut://school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"
        ))
        .unwrap();
        assert!(matches!(
            classify_window_navigation(&school_login, &[], false),
            NavigationDecision::ForwardSchoolLogin(_)
        ));

        // 危险 scheme、带 userinfo 的 https、非白名单 http、非法 minihbut 一律拦截
        for blocked in [
            "javascript:alert(1)",
            "file:///C:/Windows/win.ini",
            "tauri://localhost/index.html",
            "data:text/html,<script>alert(1)</script>",
            "blob:https://app.example.com/123",
            "about:blank",
            "http://127.0.0.1:4399/api/grades",
            "http://example.com/",
            "https://user:pass@mini.hbut.site/authorize",
            "minihbut://identity?request_id=ar_12345678&handoff=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            "minihbut://school-login?request_id=bad&code=bad",
        ] {
            let parsed = Url::parse(blocked).unwrap();
            assert_eq!(
                classify_window_navigation(&parsed, &[], false),
                NavigationDecision::Block,
                "{blocked} 应被拦截"
            );
        }

        // debug 本地联调模式也只放行白名单内的本地端口，依然拦截 4399 Bridge
        let local_allow = vec!["http://127.0.0.1:5173".to_string()];
        let ok_local = Url::parse("http://127.0.0.1:5173/callback?code=1").unwrap();
        let bridge_local = Url::parse("http://127.0.0.1:4399/api/grades").unwrap();
        assert_eq!(
            classify_window_navigation(&ok_local, &local_allow, true),
            NavigationDecision::Allow
        );
        assert_eq!(
            classify_window_navigation(&bridge_local, &local_allow, true),
            NavigationDecision::Block
        );
    }
}
