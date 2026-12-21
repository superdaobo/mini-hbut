//! 进程内内存态 Scheme/Bridge 协议路由分发器（#1499）。
//!
//! ## 设计目的
//! - 通过 `tower::ServiceExt::oneshot` 将 `axum::Router`（含统一鉴权中间件与业务/反代路由）
//!   在进程内以纯内存请求/响应对象直接调度，彻底消除移动端明文 `127.0.0.1:4399` 端口暴露；
//! - 直接承接 HarmonyOS NEXT ArkWeb `WebSchemeHandler` 对 `minihbut-app://localhost` 桥接路径的拦截转发；
//! - 严格零 `tauri` 依赖，在宿主机单测中无需绑定任何本地 TCP 端口即可验证完整鉴权与路由行为。

pub mod auth;
mod routes;

use std::collections::BTreeMap;
use std::sync::Arc;

use axum::body::Body;
use axum::http::{HeaderName, HeaderValue, Method, Request};
use axum::{middleware, Router};
use base64::{engine::general_purpose, Engine as _};
use http_body_util::BodyExt;
use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;
use tower::ServiceExt;

use crate::http_client::HbutClient;
use crate::ports::CorePorts;

pub use auth::{
    bridge_route_policy, decide_bridge_access_with_extras, generate_bridge_session_token,
    is_trusted_bridge_origin_with_extras, media_capability, media_capability_valid,
    normalize_extra_trusted_origin, sanitize_extra_trusted_origins, tokens_equal,
    BridgeAccessDecision, BridgeRoutePolicy, DEFAULT_HARMONY_SCHEME_ORIGIN,
};
use auth::{scheme_access_middleware, scheme_cors_layer, SchemeAuthState};

/// 内存态协议/桥接请求载荷（面向 ArkWeb `WebSchemeHandler` / NAPI JSON 传输）。
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SchemeRequest {
    pub method: String,
    /// 请求路径（允许相对路径如 `/health`、带 `/bridge` 前缀如 `/bridge/health`，或完整 URL 如 `minihbut-app://localhost/bridge/health`）。
    #[serde(alias = "uri", alias = "url")]
    pub path: String,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    /// 二进制请求体（Base64 编码，优先于 `body`）。
    #[serde(default, alias = "bodyBase64")]
    pub body_base64: Option<String>,
    /// UTF-8 文本请求体（便捷传入 JSON 字符串）。
    #[serde(default)]
    pub body: Option<String>,
}

/// 内存态协议/桥接响应载荷（供 ArkWeb `WebResourceResponse` 无损回填状态码、Header 与二进制体）。
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SchemeResponse {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    #[serde(rename = "bodyBase64", alias = "body_base64")]
    pub body_base64: String,
    #[serde(rename = "contentType", alias = "content_type")]
    pub content_type: String,
}

impl SchemeResponse {
    /// 解码 Base64 响应体原始字节。
    pub fn decode_body(&self) -> Result<Vec<u8>, String> {
        general_purpose::STANDARD
            .decode(self.body_base64.as_bytes())
            .map_err(|e| format!("解码 SchemeResponse Base64 响应体失败: {e}"))
    }
}

/// 内存态桥接路由共享状态（零 Tauri 依赖）。
#[derive(Clone)]
pub struct SchemeBridgeState {
    pub client: Arc<RwLock<HbutClient>>,
    pub ports: Arc<CorePorts>,
    pub bridge_token: Arc<str>,
    pub extra_trusted_origins: Arc<Vec<String>>,
}

/// 进程内内存态桥接分发器实例。
#[derive(Clone)]
pub struct InMemorySchemeBridge {
    router: Router,
    bridge_token: Arc<str>,
    extra_trusted_origins: Arc<Vec<String>>,
}

/// 将完整 URL 或 `/bridge/*` 前缀规范化为标准路由 URI（保留原始百分号编码，防止绕过路径穿越检测）。
pub fn normalize_scheme_uri(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("path 不能为空".to_string());
    }

    let path_and_query = if let Some(scheme_pos) = trimmed.find("://") {
        let after_scheme = &trimmed[scheme_pos + 3..];
        match after_scheme.find('/') {
            Some(slash_idx) => &after_scheme[slash_idx..],
            None => "/",
        }
    } else if trimmed.starts_with('/') {
        trimmed
    } else {
        return Err(format!(
            "非法 Scheme 请求路径（需以 '/' 或协议头开头）: {trimmed}"
        ));
    };

    // 剥离前端/WebSchemeHandler 约定的 `/bridge` 或 `/api-bridge` 虚拟挂载前缀
    let stripped = if let Some(rest) = path_and_query.strip_prefix("/bridge/") {
        format!("/{rest}")
    } else if path_and_query == "/bridge" || path_and_query.starts_with("/bridge?") {
        path_and_query.replacen("/bridge", "/", 1)
    } else if let Some(rest) = path_and_query.strip_prefix("/api-bridge/") {
        format!("/{rest}")
    } else if path_and_query == "/api-bridge" || path_and_query.starts_with("/api-bridge?") {
        path_and_query.replacen("/api-bridge", "/", 1)
    } else {
        path_and_query.to_string()
    };

    // 去除 fragment（HTTP 请求行不含 `#...`）
    let without_fragment = stripped
        .split_once('#')
        .map(|(head, _)| head)
        .unwrap_or(&stripped);
    if without_fragment.is_empty() {
        Ok("/".to_string())
    } else {
        Ok(without_fragment.to_string())
    }
}

impl InMemorySchemeBridge {
    /// 基于共享 `HbutClient` 与 `CorePorts` 构造内存态桥接分发器（零 TCP 监听）。
    pub fn new(
        client: Arc<RwLock<HbutClient>>,
        ports: Arc<CorePorts>,
        extra_trusted_origins: Vec<String>,
    ) -> Self {
        Self::with_token(
            client,
            ports,
            generate_bridge_session_token(),
            extra_trusted_origins,
        )
    }

    /// 使用显式桥会话令牌构造内存态桥接分发器（便于单测与宿主精确注入）。
    pub fn with_token(
        client: Arc<RwLock<HbutClient>>,
        ports: Arc<CorePorts>,
        bridge_token: Arc<str>,
        mut extra_trusted_origins: Vec<String>,
    ) -> Self {
        if !extra_trusted_origins
            .iter()
            .any(|origin| origin.eq_ignore_ascii_case(DEFAULT_HARMONY_SCHEME_ORIGIN))
        {
            extra_trusted_origins.push(DEFAULT_HARMONY_SCHEME_ORIGIN.to_string());
        }
        let sanitized_origins = Arc::new(sanitize_extra_trusted_origins(&extra_trusted_origins));
        let state = SchemeBridgeState {
            client,
            ports,
            bridge_token: Arc::clone(&bridge_token),
            extra_trusted_origins: Arc::clone(&sanitized_origins),
        };
        let auth_state = SchemeAuthState {
            token: Arc::clone(&bridge_token),
            extra_trusted_origins: Arc::clone(&sanitized_origins),
        };
        let router = routes::build_scheme_router()
            .with_state(state)
            .layer(middleware::from_fn_with_state(
                auth_state,
                scheme_access_middleware,
            ))
            .layer(scheme_cors_layer(Arc::clone(&sanitized_origins)));

        Self {
            router,
            bridge_token,
            extra_trusted_origins: sanitized_origins,
        }
    }

    /// 返回当前进程内内存态桥接的会话令牌（仅供同进程可信宿主使用）。
    pub fn bridge_token(&self) -> &str {
        self.bridge_token.as_ref()
    }

    /// 返回生效的额外可信宿主 Origin 列表。
    pub fn extra_trusted_origins(&self) -> &[String] {
        self.extra_trusted_origins.as_slice()
    }

    /// 通过 `tower::ServiceExt::oneshot` 在进程内纯内存态分发一次 HTTP/Scheme 请求。
    pub async fn dispatch(&self, req: SchemeRequest) -> Result<SchemeResponse, String> {
        let method_raw = req.method.trim().to_ascii_uppercase();
        let method = Method::from_bytes(method_raw.as_bytes())
            .map_err(|e| format!("非法 HTTP Method '{}': {e}", req.method))?;

        let uri = normalize_scheme_uri(&req.path)?;
        let body_bytes = if let Some(b64) = req.body_base64.as_deref() {
            if b64.is_empty() {
                Vec::new()
            } else {
                general_purpose::STANDARD
                    .decode(b64.as_bytes())
                    .map_err(|e| format!("请求体 Base64 解码失败: {e}"))?
            }
        } else if let Some(text) = req.body {
            text.into_bytes()
        } else {
            Vec::new()
        };

        let mut builder = Request::builder().method(method).uri(uri.as_str());
        for (name, value) in &req.headers {
            let trimmed_name = name.trim();
            if trimmed_name.is_empty() {
                continue;
            }
            let header_name = HeaderName::from_bytes(trimmed_name.as_bytes())
                .map_err(|e| format!("非法请求头名 '{trimmed_name}': {e}"))?;
            let header_value = HeaderValue::from_str(value)
                .map_err(|e| format!("非法请求头值 '{trimmed_name}': {e}"))?;
            builder = builder.header(header_name, header_value);
        }

        let http_req = builder
            .body(Body::from(body_bytes))
            .map_err(|e| format!("构造内存态 HTTP 请求失败: {e}"))?;

        let response = self
            .router
            .clone()
            .oneshot(http_req)
            .await
            .map_err(|e| format!("内存态桥接路由执行异常: {e}"))?;

        let status = response.status().as_u16();
        let mut resp_headers = BTreeMap::new();
        for (name, value) in response.headers().iter() {
            if let Ok(val_str) = value.to_str() {
                resp_headers.insert(name.as_str().to_ascii_lowercase(), val_str.to_string());
            }
        }
        let content_type = resp_headers
            .get("content-type")
            .cloned()
            .unwrap_or_else(|| "application/octet-stream".to_string());

        let collected = response
            .into_body()
            .collect()
            .await
            .map_err(|e| format!("读取内存态桥接响应体失败: {e}"))?
            .to_bytes();

        Ok(SchemeResponse {
            status,
            headers: resp_headers,
            body_base64: general_purpose::STANDARD.encode(collected.as_ref()),
            content_type,
        })
    }
}

#[cfg(test)]
mod tests;
