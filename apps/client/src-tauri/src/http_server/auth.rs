//! Bridge 鉴权公共层：路由策略、可信 Origin、Bearer/会话令牌校验、
//! 访问决策中间件与 CORS 层。
//!
//! 拆分自原 http_server.rs，鉴权语义、状态码与错误响应完全不变。

use axum::extract::{Request, State};
use axum::http::{Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::{engine::general_purpose, Engine as _};
use jsonwebtoken::{decode, Algorithm, DecodingKey, Validation};
use rand::RngCore;
use reqwest::header::{HeaderMap, HeaderValue};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::sync::Arc;
use tower_http::cors::{AllowHeaders, AllowOrigin, CorsLayer};

use super::response::{err, ApiResponse};
use super::state::HttpState;

const LOCAL_API_SCOPE: &str = "cache:read";

// ────────────────────────────────────────────────────────────
#[allow(dead_code)]
#[derive(Debug, Deserialize)]
struct LocalClaims {
    sub: String,
    exp: usize,
    scope: Option<String>,
}

// ────────────────────────────────────────────────────────────
pub(crate) fn load_local_api_public_key() -> Option<DecodingKey> {
    if let Ok(pem) = std::env::var("HBUT_LOCAL_API_PUBLIC_KEY") {
        if let Ok(key) = DecodingKey::from_rsa_pem(pem.as_bytes()) {
            return Some(key);
        }
    }

    let path = std::env::var("HBUT_LOCAL_API_PUBLIC_KEY_PATH")
        .ok()
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| {
            std::env::current_dir()
                .unwrap_or_else(|_| std::path::PathBuf::from("."))
                .join("keys")
                .join("local_api_public.pem")
        });
    if let Ok(bytes) = std::fs::read(&path) {
        if let Ok(key) = DecodingKey::from_rsa_pem(&bytes) {
            return Some(key);
        }
    }
    None
}

// ────────────────────────────────────────────────────────────
pub(crate) fn extract_bearer(headers: &HeaderMap) -> Option<String> {
    if let Some(value) = headers.get("authorization") {
        if let Ok(raw) = value.to_str() {
            let raw = raw.trim();
            if raw.to_lowercase().starts_with("bearer ") {
                return Some(raw[7..].trim().to_string());
            }
            if !raw.is_empty() {
                return Some(raw.to_string());
            }
        }
    }
    headers
        .get("x-local-token")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

// ────────────────────────────────────────────────────────────
pub(crate) fn ensure_local_cache_auth(
    headers: &HeaderMap,
    state: &HttpState,
) -> Result<(), (StatusCode, Json<ApiResponse<serde_json::Value>>)> {
    let key = state.local_api_key.as_ref().ok_or_else(|| {
        err(
            StatusCode::UNAUTHORIZED,
            "权限不足",
            "本地缓存 API 未配置公钥".to_string(),
        )
    })?;
    let token = extract_bearer(headers).ok_or_else(|| {
        err(
            StatusCode::UNAUTHORIZED,
            "权限不足",
            "缺少本地缓存 API 令牌".to_string(),
        )
    })?;

    let mut validation = Validation::new(Algorithm::RS256);
    validation.validate_exp = true;
    let data = decode::<LocalClaims>(&token, key, &validation).map_err(|e| {
        err(
            StatusCode::UNAUTHORIZED,
            "权限不足",
            format!("令牌无效: {}", e),
        )
    })?;

    if let Some(scope) = data.claims.scope.as_ref() {
        let scopes: Vec<&str> = scope.split(|c| c == ' ' || c == ',').collect();
        if !scopes.iter().any(|s| s.trim() == LOCAL_API_SCOPE) {
            return Err(err(
                StatusCode::FORBIDDEN,
                "权限不足",
                "令牌无缓存读取权限".to_string(),
            ));
        }
    }
    Ok(())
}

// ────────────────────────────────────────────────────────────
#[cfg(debug_assertions)]
pub(crate) fn ensure_debug_bridge_enabled(
    state: &HttpState,
) -> Result<(), (StatusCode, Json<ApiResponse<serde_json::Value>>)> {
    let Some(debug_host) = state.debug_host.as_ref() else {
        return Err(err(
            StatusCode::FORBIDDEN,
            "调试接口已禁用",
            "当前运行宿主未挂载调试桥（DebugBridgeHost=None）".to_string(),
        ));
    };
    if !debug_host.is_bridge_tools_enabled() {
        return Err(err(
            StatusCode::FORBIDDEN,
            "调试接口已禁用",
            "debug.enable_bridge_tools 未开启".to_string(),
        ));
    }
    Ok(())
}

// ────────────────────────────────────────────────────────────
/// 登录、cookie 导出等敏感 Bridge 路由鉴权。
///
/// Router 中间件会先执行同一套策略；这里保留二次校验，避免未来将敏感 handler
/// 挂载到未受保护的 Router 时静默失守。
pub(crate) fn ensure_sensitive_bridge_auth(
    headers: &HeaderMap,
    state: &HttpState,
) -> Result<(), (StatusCode, Json<ApiResponse<serde_json::Value>>)> {
    if has_explicit_untrusted_origin_with_extras(headers, state.extra_trusted_origins.as_slice()) {
        return Err(bridge_auth_error(
            StatusCode::FORBIDDEN,
            "请求 Origin 不在 Bridge 白名单",
        ));
    }

    // #1163 T02：handler 级二次校验与中间件保持同一语义 —— 只认凭据。
    if bridge_token_matches(headers, state) {
        return Ok(());
    }

    Err(bridge_auth_error(
        StatusCode::UNAUTHORIZED,
        "缺少有效 Bridge 令牌",
    ))
}

// ────────────────────────────────────────────────────────────
pub(crate) fn is_allowed_cache_table(table: &str) -> bool {
    matches!(
        table,
        "grades_cache"
            | "schedule_cache"
            | "exams_cache"
            | "studentinfo_cache"
            | "calendar_cache"
            | "ranking_cache"
            | "academic_progress_cache"
            | "training_plan_cache"
            | "classroom_cache"
            | "electricity_cache"
            | "transaction_cache"
            | "student_login_access_cache"
            | "calendar_public_cache"
            | "classroom_public_cache"
            | "semesters_public_cache"
            | "qxzkb_public_cache"
            | "library_public_cache"
    )
}

// ────────────────────────────────────────────────────────────
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BridgeRoutePolicy {
    PublicHealth,
    PublicEmbed,
    /// `/reserve-embed*`（#1081）：iframe 顶层导航 + 官方页自己的写请求。
    /// GET/HEAD 无条件放行（导航请求可能没有 Origin）；其余方法要求可信桥上下文
    /// （iframe 内的 `Origin` 恒为 `http://127.0.0.1:4399`）。
    PublicEmbedWrite,
    Protected,
    /// `/local/*` 只读数据端点族（#698）：传输层仅拦不可信 Origin，
    /// 真正鉴权由 handler 内 `ensure_local_data_auth` 校验本机 Agent 令牌。
    LocalData,
    /// `/proxy/video`（#1163 T02 契约 R4）：`<video src>` 无法携带 header，
    /// 传输层放行 GET/HEAD，凭据校验（桥令牌 **或** 媒体能力串）由 handler 完成。
    MediaProxy,
    /// `/cache/get` 本机缓存读取（#1163 T02 收口）：传输层只放行 GET/HEAD，
    /// 真正鉴权由 handler 内 `ensure_local_cache_auth` 校验 `local_api` JWT（scope=cache:read）。
    /// 与 `LocalData` 同思路：来源不再是授权依据，凭据校验下沉到 handler。
    LocalCacheRead,
    DebugOnly,
}

/// 路径里出现穿越/编码歧义时一律按 `Protected` 处理（fail closed）。
///
/// 原因：中间件用**原始** `uri().path()` 分类，而 axum 路由匹配发生在**百分号解码**之后，
/// 两者不一致时可能把「看起来像公开前缀」的路径交给别的 handler。这里直接把这类路径
/// 归入最高保护级别，宁可多要一个令牌，也不给分类/路由错位留空间（#1163 G-B）。
fn has_ambiguous_path_encoding(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    lower.contains("%2e") || lower.contains("%2f") || lower.contains("%5c")
}

pub(crate) fn bridge_route_policy(path: &str) -> BridgeRoutePolicy {
    if has_ambiguous_path_encoding(path) || path.contains("..") || path.contains('\\') {
        return BridgeRoutePolicy::Protected;
    }
    if path == "/health" {
        BridgeRoutePolicy::PublicHealth
    } else if path.starts_with("/local/") {
        // #698：本机只读学业数据端点族，独立于 WebView/Bridge 令牌体系
        BridgeRoutePolicy::LocalData
    } else if path.starts_with("/reserve-embed") {
        // #1081：图书馆预约官方页代理（GET/HEAD 放行 + 写方法需可信上下文）
        BridgeRoutePolicy::PublicEmbedWrite
    } else if path.starts_with("/exports/")
        || path.starts_with("/module_bundle/content/")
        || path == "/school-website"
        || path == "/school-website/"
        || path.starts_with("/school-website/")
    {
        // 这些 URL 会作为子 WebView 的顶层导航地址，请求可能没有 Origin。
        // 仅允许 GET/HEAD，且不得携带显式不可信 Origin。
        BridgeRoutePolicy::PublicEmbed
    } else if path == "/proxy/video" {
        // #1163 T02：`<video src>` 子资源无法带 header → 传输层只放行 GET/HEAD，
        // 由 handler 校验「桥令牌」或「媒体能力串」。
        BridgeRoutePolicy::MediaProxy
    } else if path == "/cache/get" {
        // #1163 T02：本机缓存读取走 local_api JWT（RS256 + scope=cache:read），
        // 传输层不再把它当普通 Protected（否则 JWT 会在中间件处被令牌检查拦掉）。
        BridgeRoutePolicy::LocalCacheRead
    } else if path.starts_with("/debug/") || path.starts_with("/campus-guide-debug/") {
        BridgeRoutePolicy::DebugOnly
    } else {
        BridgeRoutePolicy::Protected
    }
}

// ────────────────────────────────────────────────────────────
pub(crate) fn generate_bridge_session_token() -> Arc<str> {
    let mut bytes = [0_u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    Arc::<str>::from(general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}

// ────────────────────────────────────────────────────────────
pub(crate) fn tokens_equal(left: &str, right: &str) -> bool {
    if left.len() != right.len() {
        return false;
    }
    left.as_bytes()
        .iter()
        .zip(right.as_bytes())
        .fold(0_u8, |diff, (a, b)| diff | (a ^ b))
        == 0
}

// ────────────────────────────────────────────────────────────
pub(crate) fn configured_bridge_token() -> Option<String> {
    std::env::var("HBUT_BRIDGE_TOKEN")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

// ────────────────────────────────────────────────────────────
/// 规范化并严格校验额外注入的宿主 Origin（#1483：为鸿蒙等非 Tauri 宿主预留安全白名单）。
///
/// 安全约束（防任意公网放行 / CSP 注入 / 协议走私）：
/// - 禁止空白、分号、换行、通配符、`null` 或携带用户名/密码/路径/查询/fragment；
/// - 仅允许合法自定义应用协议（如 `minihbut-app://localhost`、`harmony://localhost` 等，
///   排除 `http`/`https`/`file`/`data`/`javascript`/`vbscript`/`blob`/`about`/`ws`/`wss`）
///   或精确 `https://<host>`（禁止 `http` 公网域，禁止指向模块内容隔离端口 `127.0.0.1:4398`）；
/// - 必须显式包含非空 host。
pub(crate) fn normalize_extra_trusted_origin(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("null")
        || trimmed.chars().any(|ch| {
            ch.is_ascii_whitespace()
                || ch.is_control()
                || matches!(ch, ';' | ',' | '*' | '\'' | '"')
        })
    {
        return None;
    }

    let url = url::Url::parse(trimmed).ok()?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !matches!(url.path(), "" | "/")
    {
        return None;
    }

    let scheme = url.scheme().to_ascii_lowercase();
    let host = url.host_str()?.to_ascii_lowercase();
    if host.is_empty() {
        return None;
    }

    // 模块内容独立端口永远禁止加入可信宿主白名单
    if matches!(scheme.as_str(), "http" | "https")
        && host == "127.0.0.1"
        && url.port_or_known_default() == Some(crate::modules::module_bundle::module_content_port())
    {
        return None;
    }

    let scheme_allowed = if scheme == "https" {
        true
    } else {
        !matches!(
            scheme.as_str(),
            "http"
                | "file"
                | "data"
                | "javascript"
                | "vbscript"
                | "blob"
                | "about"
                | "ws"
                | "wss"
                | "ftp"
        ) && scheme.starts_with(|c: char| c.is_ascii_alphabetic())
            && scheme
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.'))
    };
    if !scheme_allowed {
        return None;
    }

    let origin = match url.port() {
        Some(port) => format!("{scheme}://{host}:{port}"),
        None => format!("{scheme}://{host}"),
    };
    Some(origin)
}

/// 批量校验并去重额外安全宿主 Origin 列表。
pub(crate) fn sanitize_extra_trusted_origins(raw: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for item in raw {
        if let Some(normalized) = normalize_extra_trusted_origin(item) {
            if !out.contains(&normalized) {
                out.push(normalized);
            }
        }
    }
    out
}

fn origin_matches_extra_list(url: &url::Url, extra_origins: &[String]) -> bool {
    if extra_origins.is_empty() || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let scheme = url.scheme().to_ascii_lowercase();
    let host_lower = host.to_ascii_lowercase();
    let candidate = match url.port() {
        Some(port) => format!("{scheme}://{host_lower}:{port}"),
        None => format!("{scheme}://{host_lower}"),
    };
    extra_origins.iter().any(|allowed| allowed == &candidate)
}

// ────────────────────────────────────────────────────────────
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn is_trusted_bridge_origin(raw: &str) -> bool {
    is_trusted_bridge_origin_with_extras(raw, &[])
}

pub(crate) fn is_trusted_bridge_origin_with_extras(raw: &str, extra_origins: &[String]) -> bool {
    let value = raw.trim();
    if value.is_empty() || value.eq_ignore_ascii_case("null") {
        return false;
    }

    let Ok(url) = url::Url::parse(value) else {
        return false;
    };
    let scheme = url.scheme().to_ascii_lowercase();
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();

    // #1165 T04：模块内容服务（独立 loopback 端口）**永远不是可信来源**。
    // 否则模块页面与业务 API 虽不同源，CORS 仍会回显它的 Origin，
    // 从而让模块读到 `/exports/*`、`/school-website/*` 这类公开只读响应。
    // 这条与「模块内容迁出 Bridge 端口」配合，才是完整的 origin 隔离。
    if matches!(scheme.as_str(), "http" | "https")
        && host == "127.0.0.1"
        && url.port_or_known_default() == Some(crate::modules::module_bundle::module_content_port())
    {
        return false;
    }

    let builtin_trusted = match scheme.as_str() {
        "tauri" | "capacitor" => host == "localhost",
        "http" | "https" => matches!(
            host.as_str(),
            "localhost" | "127.0.0.1" | "::1" | "tauri.localhost"
        ),
        _ => false,
    };
    builtin_trusted || origin_matches_extra_list(&url, extra_origins)
}

// ────────────────────────────────────────────────────────────
#[allow(dead_code)]
pub(crate) fn has_explicit_untrusted_origin(headers: &HeaderMap) -> bool {
    has_explicit_untrusted_origin_with_extras(headers, &[])
}

pub(crate) fn has_explicit_untrusted_origin_with_extras(
    headers: &HeaderMap,
    extra_origins: &[String],
) -> bool {
    headers
        .get("origin")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|origin| !is_trusted_bridge_origin_with_extras(origin, extra_origins))
}

// ────────────────────────────────────────────────────────────
#[allow(dead_code)]
pub(crate) fn has_trusted_bridge_context(headers: &HeaderMap) -> bool {
    has_trusted_bridge_context_with_extras(headers, &[])
}

pub(crate) fn has_trusted_bridge_context_with_extras(
    headers: &HeaderMap,
    extra_origins: &[String],
) -> bool {
    if let Some(origin) = headers.get("origin").and_then(|value| value.to_str().ok()) {
        return is_trusted_bridge_origin_with_extras(origin, extra_origins);
    }

    headers
        .get("referer")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|referer| is_trusted_bridge_origin_with_extras(referer, extra_origins))
}

// ────────────────────────────────────────────────────────────
pub(crate) fn bridge_token_matches(headers: &HeaderMap, state: &HttpState) -> bool {
    let Some(provided) = extract_bearer(headers) else {
        return false;
    };

    tokens_equal(&provided, state.bridge_token.as_ref())
        || configured_bridge_token()
            .as_deref()
            .is_some_and(|expected| tokens_equal(&provided, expected))
}

// ────────────────────────────────────────────────────────────
pub(crate) fn bridge_auth_error(
    status: StatusCode,
    message: &str,
) -> (StatusCode, Json<ApiResponse<serde_json::Value>>) {
    err(status, "权限不足", message.to_string())
}

// ────────────────────────────────────────────────────────────
/// `/local/*` 端点族的机器可读错误码（#698 契约固定形状：`{"error": CODE}`）。
///
/// 该端点族面向外部本机 Agent，错误体不使用桥内 ApiResponse 包装，
/// 保证消费者按稳定错误码解析。
pub(crate) fn local_data_error(
    status: StatusCode,
    code: &str,
) -> (StatusCode, Json<serde_json::Value>) {
    (status, Json(serde_json::json!({ "error": code })))
}

/// 401 + `{"error":"LOCAL_TOKEN_INVALID"}`：缺头 / 格式错 / 不匹配。
pub(crate) fn local_token_invalid_error() -> (StatusCode, Json<serde_json::Value>) {
    local_data_error(StatusCode::UNAUTHORIZED, "LOCAL_TOKEN_INVALID")
}

/// 401 + `{"error":"NOT_LOGGED_IN"}`：未登录学校账号，无本地学业数据可用。
pub(crate) fn not_logged_in_error() -> (StatusCode, Json<serde_json::Value>) {
    local_data_error(StatusCode::UNAUTHORIZED, "NOT_LOGGED_IN")
}

// ────────────────────────────────────────────────────────────
/// 提取 `Authorization: LocalToken <hex>` 头中的令牌
/// （scheme 按 HTTP 规范大小写不敏感；Bearer 或缺失返回 None）。
pub(crate) fn extract_local_agent_token(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get("authorization")?.to_str().ok()?.trim();
    let (scheme, value) = raw.split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("localtoken") {
        return None;
    }
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_string())
}

// ────────────────────────────────────────────────────────────
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LocalTokenDecision {
    Valid,
    Invalid,
}

/// 本机令牌纯校验逻辑（expected 为 None 表示令牌未加载，一律拒绝 fail closed）。
pub(crate) fn check_local_agent_token(
    provided: Option<&str>,
    expected: Option<&str>,
) -> LocalTokenDecision {
    match (provided, expected) {
        (Some(provided), Some(expected)) if tokens_equal(provided, expected) => {
            LocalTokenDecision::Valid
        }
        _ => LocalTokenDecision::Invalid,
    }
}

// ────────────────────────────────────────────────────────────
/// `/local/*` 只读数据端点族的本机令牌门禁（三个端点共用的守卫函数）。
///
/// 通过 → Ok；缺头 / 格式错 / 与启动时加载的本机令牌不匹配 →
/// 401 `{"error":"LOCAL_TOKEN_INVALID"}`。
pub(crate) fn ensure_local_data_auth(
    headers: &HeaderMap,
    state: &HttpState,
) -> Result<(), (StatusCode, Json<serde_json::Value>)> {
    let provided = extract_local_agent_token(headers);
    let expected = state.local_agent_token.as_deref();
    if check_local_agent_token(provided.as_deref(), expected) == LocalTokenDecision::Valid {
        Ok(())
    } else {
        Err(local_token_invalid_error())
    }
}

// ────────────────────────────────────────────────────────────
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BridgeAccessDecision {
    Allow,
    Unauthorized,
    ForbiddenOrigin,
    DebugRouteUnavailable,
}

#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn decide_bridge_access(
    policy: BridgeRoutePolicy,
    method: &Method,
    headers: &HeaderMap,
    token_valid: bool,
    debug_build: bool,
) -> BridgeAccessDecision {
    decide_bridge_access_with_extras(policy, method, headers, token_valid, debug_build, &[])
}

pub(crate) fn decide_bridge_access_with_extras(
    policy: BridgeRoutePolicy,
    method: &Method,
    headers: &HeaderMap,
    token_valid: bool,
    debug_build: bool,
    extra_origins: &[String],
) -> BridgeAccessDecision {
    if policy == BridgeRoutePolicy::PublicHealth && matches!(*method, Method::GET | Method::HEAD) {
        return BridgeAccessDecision::Allow;
    }

    if policy == BridgeRoutePolicy::DebugOnly && !debug_build {
        return BridgeAccessDecision::DebugRouteUnavailable;
    }

    if has_explicit_untrusted_origin_with_extras(headers, extra_origins) {
        return BridgeAccessDecision::ForbiddenOrigin;
    }

    // #698：LocalData 传输层仅放行 GET/HEAD（端点严格只读），
    // 本机令牌校验由 handler 内 ensure_local_data_auth 完成。
    if policy == BridgeRoutePolicy::LocalData {
        return if matches!(*method, Method::GET | Method::HEAD) {
            BridgeAccessDecision::Allow
        } else {
            BridgeAccessDecision::Unauthorized
        };
    }

    if policy == BridgeRoutePolicy::PublicEmbed && matches!(*method, Method::GET | Method::HEAD) {
        return BridgeAccessDecision::Allow;
    }

    // #1081：预约页代理的 GET/HEAD（iframe 顶层导航 + 静态资源）无需桥上下文；
    // 其余方法（官方提交 `POST data/apps/seatengine/submit`）必须来自可信桥上下文
    // —— iframe 内的 `Origin` 恒为 `http://127.0.0.1:4399`，外部站点伪造不出。
    if policy == BridgeRoutePolicy::PublicEmbedWrite
        && matches!(*method, Method::GET | Method::HEAD)
    {
        return BridgeAccessDecision::Allow;
    }

    // #1163 T02：媒体代理的凭据（令牌或能力串）在 handler 内校验，传输层只保证只读。
    if policy == BridgeRoutePolicy::MediaProxy {
        return if matches!(*method, Method::GET | Method::HEAD) {
            BridgeAccessDecision::Allow
        } else {
            BridgeAccessDecision::Unauthorized
        };
    }

    // #1163 T02：`/cache/get` 的凭据校验（local_api JWT）在 handler 内完成，
    // 传输层只保证「只读 + 不可信来源拒绝」。
    if policy == BridgeRoutePolicy::LocalCacheRead {
        return if matches!(*method, Method::GET | Method::HEAD) {
            BridgeAccessDecision::Allow
        } else {
            BridgeAccessDecision::Unauthorized
        };
    }

    // #1081 残余（#1163 契约 R3）：图书馆预约官方页是**第三方页面**，无法携带我们下发的令牌，
    // 因此写方法继续沿用「可信桥上下文」判定；根治在 T04/T07 的「模块与代理来源分离」。
    if policy == BridgeRoutePolicy::PublicEmbedWrite {
        return if has_trusted_bridge_context_with_extras(headers, extra_origins) {
            BridgeAccessDecision::Allow
        } else {
            BridgeAccessDecision::Unauthorized
        };
    }

    // #1163 T02（安全收口）：Protected 只认凭据，**来源不再构成授权**。
    // 主壳（tauri://localhost、dev 的 localhost:5173）与任意 loopback 端口都不再免令牌；
    // 模块 iframe 与 API 同源的问题由这里断开（模块拿不到令牌）。
    if token_valid {
        BridgeAccessDecision::Allow
    } else {
        BridgeAccessDecision::Unauthorized
    }
}

// ────────────────────────────────────────────────────────────
/// 中间件只依赖「当前会话令牌 + 是否 Debug 构建」，不持有 `AppHandle`。
///
/// 这样同一份判定逻辑既能用于真实服务（`HttpState` → 本结构），也能在单元/集成
/// 测试里用 `oneshot` 直接跑完整中间件链路（#1163 T02-D 的验收需要真实 401 响应）。
#[derive(Clone)]
pub(crate) struct BridgeAuthState {
    pub(crate) token: Arc<str>,
    pub(crate) debug_build: bool,
    pub(crate) extra_trusted_origins: Arc<Vec<String>>,
}

impl BridgeAuthState {
    pub(crate) fn new(token: Arc<str>, debug_build: bool) -> Self {
        Self {
            token,
            debug_build,
            extra_trusted_origins: Arc::new(Vec::new()),
        }
    }

    pub(crate) fn with_extra_origins(mut self, extra_origins: Arc<Vec<String>>) -> Self {
        self.extra_trusted_origins = extra_origins;
        self
    }

    fn token_matches(&self, headers: &HeaderMap) -> bool {
        let Some(provided) = extract_bearer(headers) else {
            return false;
        };
        tokens_equal(&provided, self.token.as_ref())
            || configured_bridge_token()
                .as_deref()
                .is_some_and(|expected| tokens_equal(&provided, expected))
    }
}

pub(crate) async fn bridge_access_middleware(
    State(auth): State<BridgeAuthState>,
    request: Request,
    next: Next,
) -> Response {
    let path = request.uri().path().to_string();
    let method = request.method().clone();
    let policy = bridge_route_policy(&path);

    let token_valid = auth.token_matches(request.headers());
    match decide_bridge_access_with_extras(
        policy,
        &method,
        request.headers(),
        token_valid,
        auth.debug_build,
        auth.extra_trusted_origins.as_slice(),
    ) {
        BridgeAccessDecision::Allow => next.run(request).await,
        BridgeAccessDecision::Unauthorized => {
            let mut rejection =
                bridge_auth_error(StatusCode::UNAUTHORIZED, "缺少有效 Bridge 令牌").into_response();
            // Only the pre-dispatch gate may mark a stale bridge session. A downstream
            // school service's 401 must not make the client replay a request.
            rejection.headers_mut().insert(
                "x-hbut-bridge-session",
                HeaderValue::from_static("rejected"),
            );
            rejection
        }
        BridgeAccessDecision::ForbiddenOrigin => {
            bridge_auth_error(StatusCode::FORBIDDEN, "请求 Origin 不在 Bridge 白名单")
                .into_response()
        }
        BridgeAccessDecision::DebugRouteUnavailable => {
            bridge_auth_error(StatusCode::NOT_FOUND, "调试路由在 Release 构建中不存在")
                .into_response()
        }
    }
}

// ────────────────────────────────────────────────────────────
// 媒体能力串（#1163 T02 契约 R4）
//
// 背景：`<video src>` / `<img src>` 无法携带 Authorization 头，而又不能把主令牌放进 URL。
// 方案：由**已持有令牌的主窗口**用 HMAC-SHA256(token, "media|target|exp") 自行派生一个
// 短时能力串，随 URL 传递；Rust 用同一令牌复算校验。模块拿不到令牌 ⇒ 无法派生。

const MEDIA_CAP_PREFIX: &str = "media";

fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    const BLOCK: usize = 64;
    let mut normalized = [0u8; BLOCK];
    if key.len() > BLOCK {
        let digest = Sha256::digest(key);
        normalized[..32].copy_from_slice(&digest);
    } else {
        normalized[..key.len()].copy_from_slice(key);
    }

    let mut inner_pad = [0x36u8; BLOCK];
    let mut outer_pad = [0x5cu8; BLOCK];
    for index in 0..BLOCK {
        inner_pad[index] ^= normalized[index];
        outer_pad[index] ^= normalized[index];
    }

    let mut inner = Sha256::new();
    inner.update(inner_pad);
    inner.update(message);
    let inner_digest = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(outer_pad);
    outer.update(inner_digest);
    let digest = outer.finalize();

    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

/// 计算媒体能力串：`base64url(HMAC-SHA256(token, "media|target|exp"))`。
pub(crate) fn media_capability(token: &str, target: &str, exp: u64) -> String {
    let message = format!("{MEDIA_CAP_PREFIX}|{target}|{exp}");
    general_purpose::URL_SAFE_NO_PAD.encode(hmac_sha256(token.as_bytes(), message.as_bytes()))
}

/// 校验媒体能力串：过期、目标不符、长度/内容不符一律拒绝（常量时间比较）。
pub(crate) fn media_capability_valid(
    token: &str,
    target: &str,
    exp: u64,
    provided: &str,
    now_secs: u64,
) -> bool {
    if token.is_empty() || provided.is_empty() || exp <= now_secs {
        return false;
    }
    let expected = media_capability(token, target, exp);
    tokens_equal(provided, &expected)
}

// ────────────────────────────────────────────────────────────
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn bridge_cors_layer() -> CorsLayer {
    bridge_cors_layer_with_extras(Arc::new(Vec::new()))
}

pub(crate) fn bridge_cors_layer_with_extras(extra_origins: Arc<Vec<String>>) -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(move |origin: &HeaderValue, _| {
            origin
                .to_str()
                .map(|raw| is_trusted_bridge_origin_with_extras(raw, extra_origins.as_slice()))
                .unwrap_or(false)
        }))
        .allow_methods([
            Method::GET,
            Method::HEAD,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers(AllowHeaders::mirror_request())
        .expose_headers([reqwest::header::HeaderName::from_static(
            "x-hbut-bridge-session",
        )])
}

// ────────────────────────────────────────────────────────────
// T02 (#1163) 桥授权矩阵：现状锁定 + 目标行为骨架。
//
// 本模块是 T02 的验收载体：
// - `lock_*` 段：必须**一直**通过，防止改造误伤公开/免令牌路由；
// - `target_*` 段：T02 完成后必须成立的判定（#1163 T02 已于本 PR 翻转 Protected 判定，
//   这些用例自此作为常规回归）。
#[cfg(test)]
mod t02_bridge_auth_matrix {
    use super::super::auth::{
        bridge_route_policy, decide_bridge_access, is_trusted_bridge_origin, media_capability,
        media_capability_valid, BridgeAccessDecision, BridgeRoutePolicy,
    };
    use axum::http::Method;
    use reqwest::header::{HeaderMap, HeaderValue};

    fn headers(pairs: &[(&str, &str)]) -> HeaderMap {
        let mut map = HeaderMap::new();
        for (name, value) in pairs {
            map.insert(
                (*name)
                    .parse::<reqwest::header::HeaderName>()
                    .expect("header name"),
                HeaderValue::from_str(value).expect("header value"),
            );
        }
        map
    }

    /// 主壳在 Tauri 里的典型 Origin（桌面窗口）。
    fn tauri_origin() -> HeaderMap {
        headers(&[("origin", "tauri://localhost")])
    }

    /// 任意 loopback 端口（当前实现不限制端口）。
    fn loopback_origin(port: u16) -> HeaderMap {
        headers(&[("origin", &format!("http://127.0.0.1:{port}"))])
    }

    /// 伪造 Referer：不带 Origin，只带一个 loopback Referer。
    fn spoofed_referer() -> HeaderMap {
        headers(&[("referer", "http://127.0.0.1:4399/index.html")])
    }

    // ── 锁定：公开与免令牌路由不得因 T02 改变 ──────────────────

    #[test]
    fn module_content_origin_is_never_trusted() {
        // #1165 T04：模块内容跑在独立 loopback 端口，它的 Origin 不能被视为可信来源，
        // 否则 CORS 会回显、模块能读到桥的公开只读响应。
        let module_origin = format!(
            "http://127.0.0.1:{}",
            crate::modules::module_bundle::module_content_port()
        );
        assert!(
            !is_trusted_bridge_origin(&module_origin),
            "模块内容 origin 必须不可信: {module_origin}"
        );
        // 反向：主壳与普通 loopback（开发用）仍然可信
        for origin in [
            "tauri://localhost",
            "https://tauri.localhost",
            "http://localhost:5173",
            "http://127.0.0.1:4399",
        ] {
            assert!(
                is_trusted_bridge_origin(origin),
                "普通宿主/开发 origin 应保持可信: {origin}"
            );
        }
    }

    #[test]
    fn ambiguous_paths_are_always_treated_as_protected() {
        // 分类用原始路径、路由匹配用解码路径 → 这类歧义路径必须 fail closed。
        for path in [
            "/exports/../sync_grades",
            "/exports/..%2Fsync_grades",
            "/exports/%2e%2e/sync_grades",
            "/school-website/%2e%2e/%2e%2e/sync_grades",
            "/module_bundle/content/..%5C..%5Csync_grades",
            r"/exports\..\sync_grades",
        ] {
            assert_eq!(
                bridge_route_policy(path),
                BridgeRoutePolicy::Protected,
                "{path} 必须归入 Protected"
            );
        }
        // 正常路径不受影响
        assert_eq!(
            bridge_route_policy("/exports/demo.ics"),
            BridgeRoutePolicy::PublicEmbed
        );
        assert_eq!(
            bridge_route_policy("/module_bundle/content/main/demo/1/index.html"),
            BridgeRoutePolicy::PublicEmbed
        );
        assert_eq!(
            bridge_route_policy("/health"),
            BridgeRoutePolicy::PublicHealth
        );
    }

    #[test]
    fn lock_public_health_is_open_for_reads_only() {
        for method in [Method::GET, Method::HEAD] {
            assert_eq!(
                decide_bridge_access(
                    BridgeRoutePolicy::PublicHealth,
                    &method,
                    &HeaderMap::new(),
                    false,
                    true
                ),
                BridgeAccessDecision::Allow
            );
        }
        for method in [Method::POST, Method::PUT] {
            assert_ne!(
                decide_bridge_access(
                    BridgeRoutePolicy::PublicHealth,
                    &method,
                    &HeaderMap::new(),
                    false,
                    true
                ),
                BridgeAccessDecision::Allow
            );
        }
    }

    #[test]
    fn lock_public_embed_allows_read_without_context() {
        for method in [Method::GET, Method::HEAD] {
            assert_eq!(
                decide_bridge_access(
                    BridgeRoutePolicy::PublicEmbed,
                    &method,
                    &HeaderMap::new(),
                    false,
                    true
                ),
                BridgeAccessDecision::Allow
            );
        }
        assert_ne!(
            decide_bridge_access(
                BridgeRoutePolicy::PublicEmbed,
                &Method::POST,
                &HeaderMap::new(),
                false,
                true
            ),
            BridgeAccessDecision::Allow
        );
    }

    #[test]
    fn lock_reserve_embed_read_allowed_write_needs_context() {
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::PublicEmbedWrite,
                &Method::GET,
                &HeaderMap::new(),
                false,
                true
            ),
            BridgeAccessDecision::Allow
        );
        // 写方法在 T02 中**保持**「可信上下文」语义（官方页无法携带我们下发的令牌）。
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::PublicEmbedWrite,
                &Method::POST,
                &loopback_origin(4399),
                false,
                true
            ),
            BridgeAccessDecision::Allow
        );
    }

    #[test]
    fn lock_local_data_read_allowed_and_write_rejected() {
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::LocalData,
                &Method::GET,
                &HeaderMap::new(),
                false,
                true
            ),
            BridgeAccessDecision::Allow
        );
        assert_ne!(
            decide_bridge_access(
                BridgeRoutePolicy::LocalData,
                &Method::POST,
                &HeaderMap::new(),
                false,
                true
            ),
            BridgeAccessDecision::Allow
        );
    }

    #[test]
    fn lock_explicit_untrusted_origin_is_forbidden() {
        for origin in ["https://evil.example", "null", "http://192.168.1.10:8080"] {
            assert_eq!(
                decide_bridge_access(
                    BridgeRoutePolicy::Protected,
                    &Method::GET,
                    &headers(&[("origin", origin)]),
                    true,
                    true
                ),
                BridgeAccessDecision::ForbiddenOrigin
            );
        }
    }

    #[test]
    fn lock_valid_token_is_accepted_without_any_origin() {
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::Protected,
                &Method::GET,
                &HeaderMap::new(),
                true,
                true
            ),
            BridgeAccessDecision::Allow
        );
    }

    #[test]
    fn lock_debug_route_hidden_in_release() {
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::DebugOnly,
                &Method::GET,
                &HeaderMap::new(),
                true,
                false
            ),
            BridgeAccessDecision::DebugRouteUnavailable
        );
    }

    #[test]
    fn media_capability_is_deterministic_and_bound_to_target() {
        let token = "bridge-session-token";
        let target = "https://v3.cldisk.com/x/1.mp4";
        let exp = 4_000_000_000_u64;
        let cap = media_capability(token, target, exp);
        assert_eq!(
            cap,
            media_capability(token, target, exp),
            "同输入必须同输出"
        );
        // 与标准 HMAC-SHA256（RFC 2104）参考向量对齐：该值由 Node crypto 独立算出，
        // WebCrypto 侧（bridge_media_capability.spec.ts）也断言同一向量。
        // 手写 HMAC 若有 padding/多重摘要错误，这条会立刻失败。
        assert_eq!(cap, "ucvtQnQy8ov1EEVita6kMooZhnY_aeBMuD9Am30VvNw");
        assert!(media_capability_valid(token, target, exp, &cap, 1_000));
        assert!(!media_capability_valid(
            token,
            "https://v3.cldisk.com/x/2.mp4",
            exp,
            &cap,
            1_000
        ));
        assert!(!media_capability_valid(
            "other-token",
            target,
            exp,
            &cap,
            1_000
        ));
        assert!(!media_capability_valid(token, target, exp, &cap, exp + 1));
        assert!(!media_capability_valid(token, target, exp, "", 1_000));
        assert!(!media_capability_valid("", target, exp, &cap, 1_000));
        assert!(!media_capability_valid(
            token,
            target,
            exp,
            &format!("{cap}x"),
            1_000
        ));
        assert!(!media_capability_valid(token, target, 0, &cap, 1_000));
    }

    #[test]
    fn lock_media_proxy_transport_is_read_only() {
        for method in [Method::GET, Method::HEAD] {
            assert_eq!(
                decide_bridge_access(
                    BridgeRoutePolicy::MediaProxy,
                    &method,
                    &HeaderMap::new(),
                    false,
                    true
                ),
                BridgeAccessDecision::Allow
            );
        }
        for method in [Method::POST, Method::PUT, Method::DELETE] {
            assert_ne!(
                decide_bridge_access(
                    BridgeRoutePolicy::MediaProxy,
                    &method,
                    &HeaderMap::new(),
                    false,
                    true
                ),
                BridgeAccessDecision::Allow
            );
        }
    }

    #[test]
    fn lock_cache_get_transport_is_read_only() {
        // #1163 T02：`/cache/get` 的 JWT 校验在 handler 内，传输层只放行只读。
        for method in [Method::GET, Method::HEAD] {
            assert_eq!(
                decide_bridge_access(
                    BridgeRoutePolicy::LocalCacheRead,
                    &method,
                    &HeaderMap::new(),
                    false,
                    true
                ),
                BridgeAccessDecision::Allow
            );
        }
        for method in [Method::POST, Method::PUT, Method::DELETE] {
            assert_ne!(
                decide_bridge_access(
                    BridgeRoutePolicy::LocalCacheRead,
                    &method,
                    &HeaderMap::new(),
                    false,
                    true
                ),
                BridgeAccessDecision::Allow
            );
        }
    }

    // ── 目标：T02 完成后应成立（T7 已翻转判定，这些用例转为常规回归）──

    #[test]
    fn target_protected_rejects_tauri_origin_without_token() {
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::Protected,
                &Method::GET,
                &tauri_origin(),
                false,
                true
            ),
            BridgeAccessDecision::Unauthorized
        );
    }

    #[test]
    fn target_protected_rejects_any_loopback_port_without_token() {
        for port in [4399_u16, 5173, 8080, 1] {
            assert_eq!(
                decide_bridge_access(
                    BridgeRoutePolicy::Protected,
                    &Method::GET,
                    &loopback_origin(port),
                    false,
                    true
                ),
                BridgeAccessDecision::Unauthorized
            );
        }
    }

    #[test]
    fn target_protected_rejects_spoofed_referer_without_token() {
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::Protected,
                &Method::POST,
                &spoofed_referer(),
                false,
                true
            ),
            BridgeAccessDecision::Unauthorized
        );
    }

    #[test]
    fn target_protected_write_rejects_trusted_origin_without_token() {
        for policy in [BridgeRoutePolicy::Protected] {
            for method in [Method::POST, Method::PUT, Method::DELETE] {
                assert_eq!(
                    decide_bridge_access(policy, &method, &tauri_origin(), false, true),
                    BridgeAccessDecision::Unauthorized
                );
            }
        }
    }
}
