//! 进程内内存态 Scheme/Bridge 鉴权公共层（#1499）。
//!
//! 保持与 `http_server::auth` 完全同源的安全边界：
//! - 路径穿越与百分号编码歧义（`..` / `\` / `%2e` / `%2f` / `%5c`）一律 fail closed 归入 `Protected`；
//! - `Protected` 路由仅认桥会话令牌（`Authorization: Bearer <token>` 或 `x-local-token`），来源不构成授权；
//! - `PublicEmbedWrite`（如 `/reserve-embed*`）允许只读，写方法要求可信宿主 Origin（含 `minihbut-app://localhost`）；
//! - `MediaProxy`（`/proxy/video`）校验桥会话令牌或主壳派生的短时 HMAC-SHA256 媒体能力串；
//! - 显式不可信 Origin 一律 403 拒绝，不回显凭据。

use std::sync::Arc;

use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::{engine::general_purpose, Engine as _};
use rand::RngCore;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tower_http::cors::{AllowHeaders, AllowOrigin, CorsLayer};

/// 鸿蒙 ArkWeb 默认自定义安全 Origin。
pub const DEFAULT_HARMONY_SCHEME_ORIGIN: &str = "minihbut-app://localhost";

const MEDIA_CAP_PREFIX: &str = "media";

#[derive(Debug, Serialize)]
pub(crate) struct BridgeApiError {
    pub(crate) kind: String,
    pub(crate) message: String,
}

#[derive(Debug, Serialize)]
pub(crate) struct BridgeApiResponse<T> {
    pub(crate) success: bool,
    pub(crate) data: Option<T>,
    pub(crate) error: Option<BridgeApiError>,
    pub(crate) time: String,
}

pub(crate) fn ok_json<T: Serialize>(data: T) -> Json<BridgeApiResponse<T>> {
    Json(BridgeApiResponse {
        success: true,
        data: Some(data),
        error: None,
        time: chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
    })
}

pub(crate) fn err_json(
    status: StatusCode,
    kind: &str,
    message: impl Into<String>,
) -> (StatusCode, Json<BridgeApiResponse<serde_json::Value>>) {
    (
        status,
        Json(BridgeApiResponse {
            success: false,
            data: None,
            error: Some(BridgeApiError {
                kind: kind.to_string(),
                message: message.into(),
            }),
            time: chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
        }),
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BridgeRoutePolicy {
    PublicHealth,
    PublicEmbed,
    PublicEmbedWrite,
    MediaProxy,
    Protected,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BridgeAccessDecision {
    Allow,
    Unauthorized,
    ForbiddenOrigin,
}

/// 生成 256-bit 随机 URL-safe 会话令牌。
pub fn generate_bridge_session_token() -> Arc<str> {
    let mut bytes = [0_u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    Arc::<str>::from(general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}

/// 常量时间令牌比较，防止时序侧信道。
pub fn tokens_equal(left: &str, right: &str) -> bool {
    if left.len() != right.len() {
        return false;
    }
    left.as_bytes()
        .iter()
        .zip(right.as_bytes())
        .fold(0_u8, |diff, (a, b)| diff | (a ^ b))
        == 0
}

/// 从 `Authorization: Bearer <token>` 或 `x-local-token` 提取桥令牌。
pub fn extract_bearer(headers: &HeaderMap) -> Option<String> {
    if let Some(value) = headers.get("authorization") {
        if let Ok(raw) = value.to_str() {
            let trimmed = raw.trim();
            if trimmed.len() >= 7 && trimmed[..7].eq_ignore_ascii_case("bearer ") {
                let token = trimmed[7..].trim();
                if !token.is_empty() {
                    return Some(token.to_string());
                }
            } else if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    headers
        .get("x-local-token")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn has_ambiguous_path_encoding(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    lower.contains("%2e") || lower.contains("%2f") || lower.contains("%5c")
}

/// 路由访问策略分类（遇路径穿越或编码歧义一律 fail closed 归入 `Protected`）。
pub fn bridge_route_policy(path: &str) -> BridgeRoutePolicy {
    if has_ambiguous_path_encoding(path) || path.contains("..") || path.contains('\\') {
        return BridgeRoutePolicy::Protected;
    }
    if path == "/health" {
        BridgeRoutePolicy::PublicHealth
    } else if path.starts_with("/reserve-embed") {
        BridgeRoutePolicy::PublicEmbedWrite
    } else if path.starts_with("/exports/")
        || path == "/school-website"
        || path == "/school-website/"
        || path.starts_with("/school-website/")
    {
        BridgeRoutePolicy::PublicEmbed
    } else if path == "/proxy/video" {
        BridgeRoutePolicy::MediaProxy
    } else {
        BridgeRoutePolicy::Protected
    }
}

/// 规范化并严格校验额外可信宿主 Origin（拒绝通配、危险协议、用户信息、路径与模块隔离端口）。
pub fn normalize_extra_trusted_origin(raw: &str) -> Option<String> {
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

    let parsed = url::Url::parse(trimmed).ok()?;
    if !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || !matches!(parsed.path(), "" | "/")
    {
        return None;
    }

    let scheme = parsed.scheme().to_ascii_lowercase();
    let host = parsed.host_str()?.to_ascii_lowercase();
    if host.is_empty() {
        return None;
    }

    // 禁止将独立模块内容端口加入可信宿主白名单
    if matches!(scheme.as_str(), "http" | "https")
        && host == "127.0.0.1"
        && parsed.port_or_known_default()
            == Some(crate::modules::module_bundle::module_content_port())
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

    let origin = match parsed.port() {
        Some(port) => format!("{scheme}://{host}:{port}"),
        None => format!("{scheme}://{host}"),
    };
    Some(origin)
}

/// 清洗并去重额外可信宿主 Origin 列表。
pub fn sanitize_extra_trusted_origins(raw: &[String]) -> Vec<String> {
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

fn origin_matches_extra_list(parsed: &url::Url, extra_origins: &[String]) -> bool {
    if extra_origins.is_empty() || !parsed.username().is_empty() || parsed.password().is_some() {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let scheme = parsed.scheme().to_ascii_lowercase();
    let host_lower = host.to_ascii_lowercase();
    let candidate = match parsed.port() {
        Some(port) => format!("{scheme}://{host_lower}:{port}"),
        None => format!("{scheme}://{host_lower}"),
    };
    extra_origins.iter().any(|allowed| allowed == &candidate)
}

/// 校验 Origin 是否属于可信宿主上下文（内置 `minihbut-app://localhost`、`tauri://localhost`、`capacitor://localhost` 与 loopback）。
pub fn is_trusted_bridge_origin_with_extras(raw: &str, extra_origins: &[String]) -> bool {
    let value = raw.trim();
    if value.is_empty() || value.eq_ignore_ascii_case("null") {
        return false;
    }

    let Ok(parsed) = url::Url::parse(value) else {
        return false;
    };
    let scheme = parsed.scheme().to_ascii_lowercase();
    let host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();

    if matches!(scheme.as_str(), "http" | "https")
        && host == "127.0.0.1"
        && parsed.port_or_known_default()
            == Some(crate::modules::module_bundle::module_content_port())
    {
        return false;
    }

    let builtin_trusted = match scheme.as_str() {
        "tauri" | "capacitor" | "minihbut-app" => host == "localhost",
        "http" | "https" => matches!(
            host.as_str(),
            "localhost" | "127.0.0.1" | "::1" | "tauri.localhost"
        ),
        _ => false,
    };
    builtin_trusted || origin_matches_extra_list(&parsed, extra_origins)
}

pub fn has_explicit_untrusted_origin_with_extras(
    headers: &HeaderMap,
    extra_origins: &[String],
) -> bool {
    headers
        .get("origin")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|origin| !is_trusted_bridge_origin_with_extras(origin, extra_origins))
}

pub fn has_trusted_bridge_context_with_extras(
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

pub fn decide_bridge_access_with_extras(
    policy: BridgeRoutePolicy,
    method: &Method,
    headers: &HeaderMap,
    token_valid: bool,
    extra_origins: &[String],
) -> BridgeAccessDecision {
    if policy == BridgeRoutePolicy::PublicHealth && matches!(*method, Method::GET | Method::HEAD) {
        return BridgeAccessDecision::Allow;
    }

    if has_explicit_untrusted_origin_with_extras(headers, extra_origins) {
        return BridgeAccessDecision::ForbiddenOrigin;
    }

    if policy == BridgeRoutePolicy::PublicEmbed && matches!(*method, Method::GET | Method::HEAD) {
        return BridgeAccessDecision::Allow;
    }

    if policy == BridgeRoutePolicy::PublicEmbedWrite
        && matches!(*method, Method::GET | Method::HEAD)
    {
        return BridgeAccessDecision::Allow;
    }

    if policy == BridgeRoutePolicy::MediaProxy {
        return if matches!(*method, Method::GET | Method::HEAD) {
            BridgeAccessDecision::Allow
        } else {
            BridgeAccessDecision::Unauthorized
        };
    }

    if policy == BridgeRoutePolicy::PublicEmbedWrite {
        return if has_trusted_bridge_context_with_extras(headers, extra_origins) {
            BridgeAccessDecision::Allow
        } else {
            BridgeAccessDecision::Unauthorized
        };
    }

    if token_valid {
        BridgeAccessDecision::Allow
    } else {
        BridgeAccessDecision::Unauthorized
    }
}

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
    for idx in 0..BLOCK {
        inner_pad[idx] ^= normalized[idx];
        outer_pad[idx] ^= normalized[idx];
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

/// 派生短时媒体能力串：`base64url(HMAC-SHA256(token, "media|target|exp"))`。
pub fn media_capability(token: &str, target: &str, exp: u64) -> String {
    let message = format!("{MEDIA_CAP_PREFIX}|{target}|{exp}");
    general_purpose::URL_SAFE_NO_PAD.encode(hmac_sha256(token.as_bytes(), message.as_bytes()))
}

/// 校验媒体能力串（过期、篡改或目标不符一律拒绝）。
pub fn media_capability_valid(
    token: &str,
    target: &str,
    exp: u64,
    provided: &str,
    now_secs: u64,
) -> bool {
    if provided.is_empty() || exp <= now_secs {
        return false;
    }
    let expected = media_capability(token, target, exp);
    tokens_equal(&expected, provided)
}

#[derive(Clone)]
pub(crate) struct SchemeAuthState {
    pub(crate) token: Arc<str>,
    pub(crate) extra_trusted_origins: Arc<Vec<String>>,
}

impl SchemeAuthState {
    pub(crate) fn token_matches(&self, headers: &HeaderMap) -> bool {
        let Some(provided) = extract_bearer(headers) else {
            return false;
        };
        tokens_equal(&provided, self.token.as_ref())
    }
}

pub(crate) async fn scheme_access_middleware(
    State(auth): State<SchemeAuthState>,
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
        auth.extra_trusted_origins.as_slice(),
    ) {
        BridgeAccessDecision::Allow => next.run(request).await,
        BridgeAccessDecision::Unauthorized => {
            let mut rejection =
                err_json(StatusCode::UNAUTHORIZED, "权限不足", "缺少有效 Bridge 令牌")
                    .into_response();
            rejection.headers_mut().insert(
                "x-hbut-bridge-session",
                HeaderValue::from_static("rejected"),
            );
            rejection
        }
        BridgeAccessDecision::ForbiddenOrigin => err_json(
            StatusCode::FORBIDDEN,
            "权限不足",
            "请求 Origin 不在 Bridge 白名单",
        )
        .into_response(),
    }
}

pub(crate) fn scheme_cors_layer(extra_origins: Arc<Vec<String>>) -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(move |origin: &HeaderValue, _| {
            origin
                .to_str()
                .ok()
                .is_some_and(|raw| is_trusted_bridge_origin_with_extras(raw, &extra_origins))
        }))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::HEAD,
            Method::OPTIONS,
        ])
        .allow_headers(AllowHeaders::mirror_request())
        .expose_headers([axum::http::header::HeaderName::from_static(
            "x-hbut-bridge-session",
        )])
}
