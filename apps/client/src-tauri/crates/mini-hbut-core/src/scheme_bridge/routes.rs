//! 进程内内存态 Scheme/Bridge 核心路由集合（#1499）。
//!
//! 覆盖鸿蒙 ArkWeb `WebSchemeHandler` 通过本地桥接访问的高频核心只读与反代链路，
//! 100% 复用 `mini-hbut-core` 既有服务与模块，全程零明文 TCP 端口、零 `tauri` 依赖。

use std::sync::OnceLock;
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::{Path, Query, RawQuery, State};
use axum::http::header::{CONTENT_DISPOSITION, CONTENT_TYPE};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get, post};
use axum::{Json, Router};
use base64::{engine::general_purpose, Engine as _};
use futures::StreamExt;
use serde::Deserialize;
use tokio::sync::Mutex;

use crate::application::electricity::ElectricityReadService;
use crate::application::{AcademicReadService, ApplicationContext, SessionService};
use crate::modules::library_reserve_proxy::{
    build_reserve_embed_remote_url, parse_reserve_embed_proxy_path, rewrite_reserve_embed_html,
};
use crate::modules::school_website_proxy::{
    build_school_website_remote_url, parse_school_website_proxy_path, rewrite_school_website_html,
};
use crate::qxzkb_options;
use crate::semester_catalog;

use super::auth::{
    err_json, extract_bearer, media_capability_valid, ok_json, tokens_equal, BridgeApiResponse,
};
use super::SchemeBridgeState;

type JsonBridgeResult = Result<
    Json<BridgeApiResponse<serde_json::Value>>,
    (StatusCode, Json<BridgeApiResponse<serde_json::Value>>),
>;

const CAMPUS_GUIDE_TARGET_BASE: &str = "https://wisdomscenic.map.qq.com";
const CAMPUS_GUIDE_APP: &str = "wisdom_scenic";
const CAMPUS_GUIDE_SECRET: &str = "gBtshVoSZriuTIxf";

const TOWERGO_TARGET_BASE: &str = "https://ebike-oper.chinatowercom.cn";
const TOWERGO_TARGET_HOST: &str = "ebike-oper.chinatowercom.cn";
const CAMPUS_MAP_QQ_KEY: &str = "LQBBZ-Y42ER-STHWC-WORES-QFUQS-SKFFV";
const CAMPUS_MAP_DIRECTION_BASE: &str = "https://apis.map.qq.com/ws/direction/v1/walking/";
const TOWERGO_APP_ID: &str = "wx278283883c249e3e";
const TOWERGO_MINIPROGRAM_REFERER: &str =
    "https://servicewechat.com/wx278283883c249e3e/47/page-frame.html";
const TOWERGO_USER_AGENT: &str = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.43 MiniProgramEnv/android NetType/WIFI Language/zh_CN ABI/arm64";
const RESERVE_UPSTREAM_REFERER: &str = "https://reserve.chaoxing.com/";
const RESERVE_UPSTREAM_ORIGIN: &str = "https://reserve.chaoxing.com";
const DEFAULT_BROWSER_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

static TOWERGO_WAF_COOKIES: OnceLock<Mutex<String>> = OnceLock::new();

fn towergo_cookie_store() -> &'static Mutex<String> {
    TOWERGO_WAF_COOKIES.get_or_init(|| Mutex::new(String::new()))
}

fn app_context(state: &SchemeBridgeState) -> Result<ApplicationContext, String> {
    let db_path = state.ports.paths.db_path()?;
    Ok(ApplicationContext::new(state.client.clone(), db_path)
        .with_secret_store(state.ports.secrets.clone()))
}

// ─────────────────────── 健康检查与静态导出 ───────────────────────

async fn health(State(state): State<SchemeBridgeState>) -> JsonBridgeResult {
    let ctx = app_context(&state)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, "系统错误", e))?;
    let service = SessionService::new(ctx);
    Ok(ok_json(service.health().await))
}

fn export_content_type(filename: &str) -> &'static str {
    match std::path::Path::new(filename)
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .as_deref()
    {
        Some("ics") => "text/calendar; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("csv") => "text/csv; charset=utf-8",
        Some("txt") => "text/plain; charset=utf-8",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("pdf") => "application/pdf",
        _ => "application/octet-stream",
    }
}

async fn download_export(
    State(state): State<SchemeBridgeState>,
    Path(filename): Path<String>,
) -> impl IntoResponse {
    if filename.is_empty()
        || filename.contains("..")
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains('\0')
    {
        return (StatusCode::BAD_REQUEST, "invalid filename").into_response();
    }
    let export_dir = match state.ports.paths.export_dir() {
        Ok(dir) => dir,
        Err(_) => {
            return (StatusCode::INTERNAL_SERVER_ERROR, "export dir unavailable").into_response()
        }
    };
    let file_path = export_dir.join(&filename);
    if !file_path.is_file() {
        return (StatusCode::NOT_FOUND, "file not found").into_response();
    }
    let bytes = match tokio::fs::read(&file_path).await {
        Ok(bytes) => bytes,
        Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, "read error").into_response(),
    };
    let mut resp = Response::new(Body::from(bytes));
    resp.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static(export_content_type(&filename)),
    );
    let disposition = format!("attachment; filename=\"{filename}\"");
    if let Ok(value) = HeaderValue::from_str(&disposition) {
        resp.headers_mut().insert(CONTENT_DISPOSITION, value);
    }
    resp
}

// ─────────────────────── 学校官网内嵌代理 ───────────────────────

fn copy_school_response_header(name: &str) -> bool {
    matches!(
        name,
        "content-type"
            | "cache-control"
            | "etag"
            | "last-modified"
            | "accept-ranges"
            | "content-language"
    )
}

fn sanitize_school_headers(headers: &HeaderMap) -> reqwest::header::HeaderMap {
    let mut out = reqwest::header::HeaderMap::new();
    for key in [
        "accept",
        "accept-language",
        "cache-control",
        "if-modified-since",
        "if-none-match",
        "range",
        "user-agent",
    ] {
        if let Some(value) = headers.get(key).and_then(|v| v.to_str().ok()) {
            if let (Ok(name), Ok(val)) = (
                reqwest::header::HeaderName::from_bytes(key.as_bytes()),
                reqwest::header::HeaderValue::from_str(value),
            ) {
                out.insert(name, val);
            }
        }
    }
    if !out.contains_key("user-agent") {
        out.insert(
            reqwest::header::HeaderName::from_static("user-agent"),
            reqwest::header::HeaderValue::from_static(DEFAULT_BROWSER_UA),
        );
    }
    out
}

async fn school_website_proxy_root(
    method: Method,
    raw_query: RawQuery,
    headers: HeaderMap,
) -> Result<Response, (StatusCode, Json<BridgeApiResponse<serde_json::Value>>)> {
    school_website_proxy(method, Path(String::new()), raw_query, headers).await
}

async fn school_website_proxy(
    method: Method,
    Path(path): Path<String>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
) -> Result<Response, (StatusCode, Json<BridgeApiResponse<serde_json::Value>>)> {
    if !matches!(method, Method::GET | Method::HEAD) {
        return Err(err_json(
            StatusCode::METHOD_NOT_ALLOWED,
            "方法不允许",
            "学校官网代理仅支持只读请求",
        ));
    }
    let target = parse_school_website_proxy_path(&path, query.as_deref())
        .map_err(|msg| err_json(StatusCode::BAD_REQUEST, "参数错误", msg))?;
    let remote_url = build_school_website_remote_url(&target, query.as_deref());
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| {
            err_json(
                StatusCode::INTERNAL_SERVER_ERROR,
                "系统错误",
                format!("创建官网代理客户端失败: {e}"),
            )
        })?;

    let req_method = reqwest::Method::from_bytes(method.as_str().as_bytes()).map_err(|e| {
        err_json(
            StatusCode::BAD_REQUEST,
            "参数错误",
            format!("非法方法: {e}"),
        )
    })?;
    let upstream = client
        .request(req_method, remote_url)
        .headers(sanitize_school_headers(&headers))
        .send()
        .await
        .map_err(|e| {
            err_json(
                StatusCode::BAD_GATEWAY,
                "代理错误",
                format!("学校官网代理请求失败: {e}"),
            )
        })?;

    let status =
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let upstream_headers = upstream.headers().clone();
    let body_bytes = upstream.bytes().await.unwrap_or_default();
    let is_html = upstream_headers
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.contains("text/html"));

    let final_body = if is_html && status.is_success() {
        rewrite_school_website_html(&String::from_utf8_lossy(&body_bytes)).into_bytes()
    } else {
        body_bytes.to_vec()
    };

    let mut response = Response::new(Body::from(final_body));
    *response.status_mut() = status;
    for (name, value) in upstream_headers.iter() {
        let lower = name.as_str().to_ascii_lowercase();
        if copy_school_response_header(&lower) {
            if let (Ok(hname), Ok(hval)) = (
                HeaderName::from_bytes(name.as_str().as_bytes()),
                HeaderValue::from_bytes(value.as_bytes()),
            ) {
                response.headers_mut().insert(hname, hval);
            }
        }
    }
    if is_html && status.is_success() {
        response.headers_mut().insert(
            CONTENT_TYPE,
            HeaderValue::from_static("text/html; charset=utf-8"),
        );
    }
    Ok(response)
}

// ─────────────────────── 图书馆座位预约官方页代理 ───────────────────────

fn sanitize_reserve_headers(headers: &HeaderMap) -> reqwest::header::HeaderMap {
    let mut out = reqwest::header::HeaderMap::new();
    for key in [
        "accept",
        "accept-language",
        "cache-control",
        "content-type",
        "if-modified-since",
        "if-none-match",
        "range",
        "user-agent",
        "x-requested-with",
    ] {
        if let Some(value) = headers.get(key).and_then(|v| v.to_str().ok()) {
            if let (Ok(name), Ok(val)) = (
                reqwest::header::HeaderName::from_bytes(key.as_bytes()),
                reqwest::header::HeaderValue::from_str(value),
            ) {
                out.insert(name, val);
            }
        }
    }
    if !out.contains_key("accept") {
        out.insert(
            reqwest::header::HeaderName::from_static("accept"),
            reqwest::header::HeaderValue::from_static("*/*"),
        );
    }
    if !out.contains_key("user-agent") {
        out.insert(
            reqwest::header::HeaderName::from_static("user-agent"),
            reqwest::header::HeaderValue::from_static(DEFAULT_BROWSER_UA),
        );
    }
    out.insert(
        reqwest::header::HeaderName::from_static("referer"),
        reqwest::header::HeaderValue::from_static(RESERVE_UPSTREAM_REFERER),
    );
    out.insert(
        reqwest::header::HeaderName::from_static("origin"),
        reqwest::header::HeaderValue::from_static(RESERVE_UPSTREAM_ORIGIN),
    );
    out
}

async fn reserve_embed_proxy_root(
    State(state): State<SchemeBridgeState>,
    method: Method,
    raw_query: RawQuery,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, (StatusCode, Json<BridgeApiResponse<serde_json::Value>>)> {
    reserve_embed_proxy(
        State(state),
        method,
        Path(String::new()),
        raw_query,
        headers,
        body,
    )
    .await
}

async fn reserve_embed_proxy(
    State(state): State<SchemeBridgeState>,
    method: Method,
    Path(path): Path<String>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, (StatusCode, Json<BridgeApiResponse<serde_json::Value>>)> {
    if method == Method::OPTIONS {
        let mut response = Response::new(Body::empty());
        *response.status_mut() = StatusCode::NO_CONTENT;
        return Ok(response);
    }
    let target = parse_reserve_embed_proxy_path(&path)
        .map_err(|msg| err_json(StatusCode::BAD_REQUEST, "参数错误", msg))?;
    let remote_url = build_reserve_embed_remote_url(&target, query.as_deref());
    let req_headers = sanitize_reserve_headers(&headers);
    let req_method = reqwest::Method::from_bytes(method.as_str().as_bytes()).map_err(|e| {
        err_json(
            StatusCode::BAD_REQUEST,
            "参数错误",
            format!("非法方法: {e}"),
        )
    })?;

    let client = state.client.read().await;
    let mut builder = client
        .client
        .request(req_method, remote_url)
        .headers(req_headers);
    if !body.is_empty() {
        builder = builder.body(body.to_vec());
    }
    let upstream = builder.send().await.map_err(|e| {
        err_json(
            StatusCode::BAD_GATEWAY,
            "代理错误",
            format!("预约页代理请求失败: {e}"),
        )
    })?;

    let status =
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let upstream_headers = upstream.headers().clone();
    let body_bytes = upstream.bytes().await.unwrap_or_default();
    let is_html = upstream_headers
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.contains("text/html"));

    let final_body = if is_html && status.is_success() {
        rewrite_reserve_embed_html(&String::from_utf8_lossy(&body_bytes)).into_bytes()
    } else {
        body_bytes.to_vec()
    };

    let mut response = Response::new(Body::from(final_body));
    *response.status_mut() = status;
    for (name, value) in upstream_headers.iter() {
        let lower = name.as_str().to_ascii_lowercase();
        if copy_school_response_header(&lower) {
            if let (Ok(hname), Ok(hval)) = (
                HeaderName::from_bytes(name.as_str().as_bytes()),
                HeaderValue::from_bytes(value.as_bytes()),
            ) {
                response.headers_mut().insert(hname, hval);
            }
        }
    }
    if is_html && status.is_success() {
        response.headers_mut().insert(
            CONTENT_TYPE,
            HeaderValue::from_static("text/html; charset=utf-8"),
        );
    }
    Ok(response)
}

// ─────────────────────── 校园地图、导览与小塔出行代理 ───────────────────────

fn campus_guide_should_include(value: &serde_json::Value) -> bool {
    match value {
        serde_json::Value::Null => false,
        serde_json::Value::Bool(flag) => *flag,
        serde_json::Value::Number(_) => true,
        serde_json::Value::String(text) => !text.is_empty(),
        serde_json::Value::Array(_) | serde_json::Value::Object(_) => true,
    }
}

fn campus_guide_format_value(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::Array(_) | serde_json::Value::Object(_) => {
            serde_json::to_string(value).unwrap_or_default()
        }
        serde_json::Value::String(text) => text.clone(),
        serde_json::Value::Number(num) => num.to_string(),
        serde_json::Value::Bool(flag) => flag.to_string(),
        serde_json::Value::Null => String::new(),
    }
}

fn campus_guide_compute_sign(
    params: &serde_json::Map<String, serde_json::Value>,
    ts: i64,
) -> String {
    let mut keys: Vec<&String> = params.keys().collect();
    keys.sort();
    let mut parts = Vec::new();
    for key in keys {
        let value = &params[key];
        if campus_guide_should_include(value) {
            parts.push(format!("{}={}", key, campus_guide_format_value(value)));
        }
    }
    let raw = format!(
        "{CAMPUS_GUIDE_APP}{CAMPUS_GUIDE_SECRET}{ts}{}",
        parts.join("&")
    );
    format!("{:x}", md5::compute(raw.as_bytes()))
}

async fn campus_guide_proxy(
    method: Method,
    Path(path): Path<String>,
    RawQuery(query): RawQuery,
    body: Bytes,
) -> Result<Response, (StatusCode, Json<BridgeApiResponse<serde_json::Value>>)> {
    if method == Method::OPTIONS {
        let mut response = Response::new(Body::empty());
        *response.status_mut() = StatusCode::NO_CONTENT;
        return Ok(response);
    }
    let clean_path = path.trim_start_matches('/');
    if clean_path.is_empty() || clean_path.contains("..") {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "参数错误",
            "校园导览代理路径非法",
        ));
    }
    let params: serde_json::Map<String, serde_json::Value> = if body.is_empty() {
        serde_json::Map::new()
    } else {
        match serde_json::from_slice::<serde_json::Value>(&body) {
            Ok(serde_json::Value::Object(map)) => map,
            Ok(_) => serde_json::Map::new(),
            Err(e) => {
                return Err(err_json(
                    StatusCode::BAD_REQUEST,
                    "参数错误",
                    format!("校园导览请求体不是 JSON 对象: {e}"),
                ));
            }
        }
    };
    let ts = chrono::Utc::now().timestamp();
    let sign = campus_guide_compute_sign(&params, ts);
    let mut req_headers = reqwest::header::HeaderMap::new();
    req_headers.insert(
        reqwest::header::HeaderName::from_static("app"),
        reqwest::header::HeaderValue::from_static(CAMPUS_GUIDE_APP),
    );
    req_headers.insert(
        reqwest::header::HeaderName::from_static("content-type"),
        reqwest::header::HeaderValue::from_static("application/json"),
    );
    req_headers.insert(
        reqwest::header::HeaderName::from_static("accept"),
        reqwest::header::HeaderValue::from_static("application/json, text/plain, */*"),
    );
    if let Ok(v) = reqwest::header::HeaderValue::from_str(&ts.to_string()) {
        req_headers.insert(reqwest::header::HeaderName::from_static("ts"), v);
    }
    if let Ok(v) = reqwest::header::HeaderValue::from_str(&sign) {
        req_headers.insert(reqwest::header::HeaderName::from_static("sign"), v);
    }

    let remote_url = match query {
        Some(q) if !q.trim().is_empty() => format!("{CAMPUS_GUIDE_TARGET_BASE}/{clean_path}?{q}"),
        _ => format!("{CAMPUS_GUIDE_TARGET_BASE}/{clean_path}"),
    };
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| {
            err_json(
                StatusCode::INTERNAL_SERVER_ERROR,
                "系统错误",
                format!("创建校园导览代理客户端失败: {e}"),
            )
        })?;

    let req_method = reqwest::Method::from_bytes(method.as_str().as_bytes()).map_err(|e| {
        err_json(
            StatusCode::BAD_REQUEST,
            "参数错误",
            format!("非法方法: {e}"),
        )
    })?;
    let request_body = if body.is_empty() {
        b"{}".to_vec()
    } else {
        body.to_vec()
    };
    let upstream = client
        .request(req_method, remote_url)
        .headers(req_headers)
        .body(request_body)
        .send()
        .await
        .map_err(|e| {
            err_json(
                StatusCode::BAD_GATEWAY,
                "代理错误",
                format!("校园导览代理请求失败: {e}"),
            )
        })?;

    let status =
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let body_bytes = upstream.bytes().await.unwrap_or_default();
    let mut response = Response::new(Body::from(body_bytes));
    *response.status_mut() = status;
    response.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    Ok(response)
}

async fn campus_map_direction_proxy(
    RawQuery(query): RawQuery,
) -> Result<Response, (StatusCode, Json<BridgeApiResponse<serde_json::Value>>)> {
    let query_text = query.unwrap_or_default();
    if query_text.trim().is_empty() {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "参数错误",
            "缺少 from/to 参数",
        ));
    }
    let remote_url = format!("{CAMPUS_MAP_DIRECTION_BASE}?{query_text}&key={CAMPUS_MAP_QQ_KEY}");
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| {
            err_json(
                StatusCode::INTERNAL_SERVER_ERROR,
                "系统错误",
                format!("创建校园地图代理客户端失败: {e}"),
            )
        })?;
    let upstream = client.get(remote_url).send().await.map_err(|e| {
        err_json(
            StatusCode::BAD_GATEWAY,
            "代理错误",
            format!("校园地图路线代理请求失败: {e}"),
        )
    })?;
    let status =
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let body_bytes = upstream.bytes().await.unwrap_or_default();
    let mut response = Response::new(Body::from(body_bytes));
    *response.status_mut() = status;
    response.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    Ok(response)
}

fn towergo_is_hop_by_hop(name: &str) -> bool {
    matches!(
        name,
        "accept-encoding"
            | "connection"
            | "content-length"
            | "host"
            | "origin"
            | "proxy-authenticate"
            | "proxy-authorization"
            | "referer"
            | "sec-fetch-dest"
            | "sec-fetch-mode"
            | "sec-fetch-site"
            | "te"
            | "trailer"
            | "transfer-encoding"
            | "upgrade"
            | "user-agent"
    )
}

async fn towergo_proxy(
    method: Method,
    Path(path): Path<String>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, (StatusCode, Json<BridgeApiResponse<serde_json::Value>>)> {
    if method == Method::OPTIONS {
        let mut response = Response::new(Body::empty());
        *response.status_mut() = StatusCode::NO_CONTENT;
        return Ok(response);
    }
    let clean_path = path.trim_start_matches('/');
    if clean_path.is_empty() || clean_path.contains("..") {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "参数错误",
            "小塔出行代理路径非法",
        ));
    }
    let remote_url = match query {
        Some(q) if !q.trim().is_empty() => format!("{TOWERGO_TARGET_BASE}/{clean_path}?{q}"),
        _ => format!("{TOWERGO_TARGET_BASE}/{clean_path}"),
    };
    let waf_cookies = towergo_cookie_store().lock().await.clone();
    let mut out = reqwest::header::HeaderMap::new();
    for (name, value) in headers.iter() {
        let lower = name.as_str().to_ascii_lowercase();
        if towergo_is_hop_by_hop(&lower) || lower == "authorization" || lower == "x-local-token" {
            continue;
        }
        if let (Ok(hname), Ok(hval)) = (
            reqwest::header::HeaderName::from_bytes(name.as_str().as_bytes()),
            reqwest::header::HeaderValue::from_bytes(value.as_bytes()),
        ) {
            out.insert(hname, hval);
        }
    }
    out.insert(
        reqwest::header::HeaderName::from_static("host"),
        reqwest::header::HeaderValue::from_static(TOWERGO_TARGET_HOST),
    );
    out.insert(
        reqwest::header::HeaderName::from_static("user-agent"),
        reqwest::header::HeaderValue::from_static(TOWERGO_USER_AGENT),
    );
    out.insert(
        reqwest::header::HeaderName::from_static("referer"),
        reqwest::header::HeaderValue::from_static(TOWERGO_MINIPROGRAM_REFERER),
    );
    out.insert(
        reqwest::header::HeaderName::from_static("origin"),
        reqwest::header::HeaderValue::from_static("https://servicewechat.com"),
    );
    out.insert(
        reqwest::header::HeaderName::from_static("x-miniprogram-appid"),
        reqwest::header::HeaderValue::from_static(TOWERGO_APP_ID),
    );
    out.insert(
        reqwest::header::HeaderName::from_static("x-requested-with"),
        reqwest::header::HeaderValue::from_static("com.tencent.mm"),
    );
    if !waf_cookies.trim().is_empty() {
        if let Ok(val) = reqwest::header::HeaderValue::from_str(&waf_cookies) {
            out.insert(reqwest::header::HeaderName::from_static("cookie"), val);
        }
    }

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| {
            err_json(
                StatusCode::INTERNAL_SERVER_ERROR,
                "系统错误",
                format!("创建小塔代理客户端失败: {e}"),
            )
        })?;
    let req_method = reqwest::Method::from_bytes(method.as_str().as_bytes()).map_err(|e| {
        err_json(
            StatusCode::BAD_REQUEST,
            "参数错误",
            format!("非法方法: {e}"),
        )
    })?;
    let mut builder = client.request(req_method, remote_url).headers(out);
    if !body.is_empty() {
        builder = builder.body(body.to_vec());
    }
    let upstream = builder.send().await.map_err(|_| {
        err_json(
            StatusCode::BAD_GATEWAY,
            "代理错误",
            "小塔出行服务当前不可用（需要网络连接）",
        )
    })?;

    let status =
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let upstream_headers = upstream.headers().clone();
    {
        let mut guard = towergo_cookie_store().lock().await;
        for value in upstream_headers.get_all("set-cookie").iter() {
            if let Ok(raw) = value.to_str() {
                if let Some(cookie) = raw.split(';').next().map(str::trim) {
                    if !cookie.is_empty() && !guard.contains(cookie) {
                        if !guard.is_empty() {
                            guard.push_str("; ");
                        }
                        guard.push_str(cookie);
                    }
                }
            }
        }
    }
    let body_bytes = upstream.bytes().await.unwrap_or_default();
    let mut response = Response::new(Body::from(body_bytes));
    *response.status_mut() = status;
    for (name, value) in upstream_headers.iter() {
        let lower = name.as_str().to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "content-type" | "cache-control" | "etag" | "last-modified"
        ) {
            if let (Ok(hname), Ok(hval)) = (
                HeaderName::from_bytes(name.as_str().as_bytes()),
                HeaderValue::from_bytes(value.as_bytes()),
            ) {
                response.headers_mut().insert(hname, hval);
            }
        }
    }
    Ok(response)
}

// ─────────────────────── 学习通视频代理（域名白名单 + 能力串/令牌鉴权） ───────────────────────

async fn chaoxing_video_proxy(
    State(state): State<SchemeBridgeState>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
) -> Result<Response, (StatusCode, Json<BridgeApiResponse<serde_json::Value>>)> {
    let query_str = query.as_deref().unwrap_or("");
    let target_raw = query_str
        .split('&')
        .find_map(|kv| kv.strip_prefix("url="))
        .unwrap_or("")
        .to_string();
    if target_raw.is_empty() {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "参数错误",
            "缺少 url 参数",
        ));
    }
    let target = urlencoding::decode(&target_raw)
        .map(|s| s.into_owned())
        .unwrap_or(target_raw);

    let host_ok = match reqwest::Url::parse(&target) {
        Ok(u) => {
            let has_userinfo = !u.username().is_empty() || u.password().is_some();
            let host = u.host_str().unwrap_or("");
            let scheme_ok = matches!(u.scheme(), "http" | "https");
            let allowed = host == "cldisk.com"
                || host.ends_with(".cldisk.com")
                || host == "chaoxing.com"
                || host.ends_with(".chaoxing.com");
            !has_userinfo && scheme_ok && allowed
        }
        Err(_) => false,
    };
    if !host_ok {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "参数错误",
            "代理目标不在允许的域名内",
        ));
    }

    let exp = query_str
        .split('&')
        .find_map(|kv| kv.strip_prefix("exp="))
        .and_then(|raw| raw.parse::<u64>().ok())
        .unwrap_or(0);
    let cap = query_str
        .split('&')
        .find_map(|kv| kv.strip_prefix("cap="))
        .unwrap_or("");
    let now_secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or(0);
    let token_ok = extract_bearer(&headers)
        .is_some_and(|provided| tokens_equal(&provided, state.bridge_token.as_ref()));
    let cap_ok = !cap.is_empty()
        && media_capability_valid(state.bridge_token.as_ref(), &target, exp, cap, now_secs);
    if !(token_ok || cap_ok) {
        return Err(err_json(
            StatusCode::UNAUTHORIZED,
            "权限不足",
            "缺少有效 Bridge 令牌或媒体能力串",
        ));
    }

    let client = state.client.read().await;
    let mut builder = client
        .client
        .get(&target)
        .header("Referer", "https://mooc1.chaoxing.com/")
        .header("Origin", "https://mooc1.chaoxing.com");
    if let Some(range) = headers.get("range").and_then(|v| v.to_str().ok()) {
        builder = builder.header("Range", range);
    }
    let upstream = builder.send().await.map_err(|e| {
        err_json(
            StatusCode::BAD_GATEWAY,
            "代理错误",
            format!("视频代理请求失败: {e}"),
        )
    })?;

    let status =
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let upstream_headers = upstream.headers().clone();
    let stream = upstream
        .bytes_stream()
        .map(|chunk| chunk.map_err(|e| std::io::Error::other(e.to_string())));
    let mut response = Response::new(Body::from_stream(stream));
    *response.status_mut() = status;
    for (name, value) in upstream_headers.iter() {
        let lower = name.as_str().to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "content-type"
                | "content-length"
                | "accept-ranges"
                | "content-range"
                | "content-disposition"
                | "etag"
                | "last-modified"
                | "cache-control"
        ) {
            if let (Ok(hname), Ok(hval)) = (
                HeaderName::from_bytes(name.as_str().as_bytes()),
                HeaderValue::from_bytes(value.as_bytes()),
            ) {
                response.headers_mut().insert(hname, hval);
            }
        }
    }
    Ok(response)
}

// ─────────────────────── WebDAV 资源分享代理 ───────────────────────

#[derive(Debug, Deserialize)]
struct ResourceShareProxyQuery {
    endpoint: String,
    path: String,
    username: Option<String>,
    password: Option<String>,
}

fn encode_resource_share_path(path: &str) -> String {
    let mut normalized = path.replace('\\', "/").trim().to_string();
    if normalized.is_empty() {
        return "/".to_string();
    }
    if !normalized.starts_with('/') {
        normalized = format!("/{normalized}");
    }
    while normalized.contains("//") {
        normalized = normalized.replace("//", "/");
    }
    if normalized.len() > 1 {
        normalized = normalized.trim_end_matches('/').to_string();
    }
    normalized
        .split('/')
        .map(urlencoding::encode)
        .collect::<Vec<_>>()
        .join("/")
}

async fn resource_share_direct_url(Query(req): Query<ResourceShareProxyQuery>) -> JsonBridgeResult {
    let endpoint = req.endpoint.trim().trim_end_matches('/').to_string();
    if endpoint.is_empty() || !(endpoint.starts_with("http://") || endpoint.starts_with("https://"))
    {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "参数错误",
            "endpoint 非法或为空",
        ));
    }
    let username = req.username.unwrap_or_default();
    let password = req.password.unwrap_or_default();
    if username.trim().is_empty() || password.trim().is_empty() {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "参数错误",
            "缺少 WebDAV 账号或密码",
        ));
    }
    let remote_url = format!("{endpoint}/dav{}", encode_resource_share_path(&req.path));
    let auth = format!(
        "Basic {}",
        general_purpose::STANDARD.encode(format!("{username}:{password}").as_bytes())
    );
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| {
            err_json(
                StatusCode::INTERNAL_SERVER_ERROR,
                "系统错误",
                format!("创建客户端失败: {e}"),
            )
        })?;

    let head = client
        .head(&remote_url)
        .header("Authorization", auth)
        .send()
        .await
        .map_err(|e| {
            err_json(
                StatusCode::BAD_GATEWAY,
                "代理错误",
                format!("HEAD 请求失败: {e}"),
            )
        })?;
    let status_code = head.status().as_u16();
    let location = head
        .headers()
        .get("location")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let (direct_url, need_auth) = match location {
        Some(loc) if !loc.is_empty() => (loc, false),
        _ if head.status().is_success() => (remote_url, true),
        _ => {
            return Err(err_json(
                StatusCode::BAD_GATEWAY,
                "代理错误",
                "未获取到可用直链",
            ));
        }
    };
    Ok(ok_json(serde_json::json!({
        "url": direct_url,
        "status": status_code,
        "need_auth": need_auth
    })))
}

async fn resource_share_proxy(
    headers: HeaderMap,
    Query(req): Query<ResourceShareProxyQuery>,
) -> Result<Response, (StatusCode, Json<BridgeApiResponse<serde_json::Value>>)> {
    let endpoint = req.endpoint.trim().trim_end_matches('/').to_string();
    if endpoint.is_empty() || !(endpoint.starts_with("http://") || endpoint.starts_with("https://"))
    {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "参数错误",
            "endpoint 非法或为空",
        ));
    }
    let username = req.username.unwrap_or_default();
    let password = req.password.unwrap_or_default();
    if username.trim().is_empty() || password.trim().is_empty() {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "参数错误",
            "缺少 WebDAV 账号或密码",
        ));
    }
    let remote_url = format!("{endpoint}/dav{}", encode_resource_share_path(&req.path));
    let auth = format!(
        "Basic {}",
        general_purpose::STANDARD.encode(format!("{username}:{password}").as_bytes())
    );
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| {
            err_json(
                StatusCode::INTERNAL_SERVER_ERROR,
                "系统错误",
                format!("创建代理客户端失败: {e}"),
            )
        })?;

    let mut builder = client.get(remote_url).header("Authorization", auth);
    if let Some(range) = headers.get("range").and_then(|v| v.to_str().ok()) {
        builder = builder.header("Range", range);
    }
    let upstream = builder.send().await.map_err(|e| {
        err_json(
            StatusCode::BAD_GATEWAY,
            "代理错误",
            format!("资源代理请求失败: {e}"),
        )
    })?;
    let status =
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let upstream_headers = upstream.headers().clone();
    let stream = upstream
        .bytes_stream()
        .map(|chunk| chunk.map_err(|e| std::io::Error::other(e.to_string())));
    let mut response = Response::new(Body::from_stream(stream));
    *response.status_mut() = status;
    for key in [
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
        "cache-control",
        "etag",
        "last-modified",
    ] {
        if let Some(value) = upstream_headers.get(key) {
            if let (Ok(hname), Ok(hval)) = (
                HeaderName::from_bytes(key.as_bytes()),
                HeaderValue::from_bytes(value.as_bytes()),
            ) {
                response.headers_mut().insert(hname, hval);
            }
        }
    }
    Ok(response)
}

// ─────────────────────── 高频核心只读/查询桥接 JSON 路由 ───────────────────────

#[derive(Debug, Deserialize)]
struct QxzkbJcinfoReq {
    xnxq: String,
}
#[derive(Debug, Deserialize)]
struct QxzkbZyxxReq {
    yxid: String,
    nj: String,
}
#[derive(Debug, Deserialize)]
struct QxzkbKkjysReq {
    kkyxid: String,
}
#[derive(Debug, Deserialize)]
struct LibrarySearchReq {
    params: serde_json::Value,
}
#[derive(Debug, Deserialize)]
struct LibraryDetailReq {
    title: String,
    isbn: String,
    record_id: Option<i64>,
}
#[derive(Debug, Deserialize)]
struct ElectricityReq {
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
    payload: serde_json::Value,
}
#[derive(Debug, Deserialize)]
struct TransactionReq {
    start_date: String,
    end_date: String,
    page_no: i32,
    page_size: i32,
}
#[derive(Debug, Deserialize)]
struct CampusCodeReq {
    payload: serde_json::Value,
}

async fn get_semesters() -> JsonBridgeResult {
    let current = semester_catalog::current_semester_by_date();
    let semesters = semester_catalog::build_recent_semesters(&current);
    Ok(ok_json(serde_json::json!({
        "semesters": semesters,
        "current": current
    })))
}

#[derive(Debug, Deserialize)]
struct QxzkbListReq {
    xnxq: String,
    #[serde(default)]
    xqid: Option<String>,
    #[serde(default)]
    nj: Option<String>,
    #[serde(default)]
    yxid: Option<String>,
    #[serde(default)]
    zyid: Option<String>,
    #[serde(default)]
    kkyxid: Option<String>,
    #[serde(default)]
    kkjysid: Option<String>,
    #[serde(default)]
    kcxz: Option<String>,
    #[serde(default)]
    kclb: Option<String>,
    #[serde(default)]
    xslx: Option<String>,
    #[serde(default)]
    kcmc: Option<String>,
    #[serde(default)]
    skjs: Option<String>,
    #[serde(default)]
    jxlid: Option<String>,
    #[serde(default)]
    jslx: Option<String>,
    #[serde(default)]
    ksxs: Option<String>,
    #[serde(default)]
    ksfs: Option<String>,
    #[serde(default)]
    jsmc: Option<String>,
    #[serde(default)]
    zxjc: Option<String>,
    #[serde(default)]
    zdjc: Option<String>,
    #[serde(default)]
    zxxq: Option<String>,
    #[serde(default)]
    zdxq: Option<String>,
    #[serde(default)]
    zxzc: Option<String>,
    #[serde(default)]
    zdzc: Option<String>,
    #[serde(default)]
    xsqbkb: Option<String>,
    #[serde(default)]
    kklx: Option<Vec<String>>,
    #[serde(default)]
    page: Option<u32>,
    #[serde(default)]
    page_size: Option<u32>,
    #[serde(default)]
    sort: Option<String>,
    #[serde(default)]
    order: Option<String>,
}

async fn fetch_qxzkb_options(State(state): State<SchemeBridgeState>) -> JsonBridgeResult {
    let ctx = app_context(&state)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, "系统错误", e))?;
    let client = ctx.client_snapshot().await;
    let schedule_ctx = client.resolve_schedule_context(None).await;
    Ok(ok_json(qxzkb_options::qxzkb_options_for_context(
        &schedule_ctx,
    )))
}

async fn fetch_qxzkb_jcinfo(
    State(state): State<SchemeBridgeState>,
    Json(req): Json<QxzkbJcinfoReq>,
) -> JsonBridgeResult {
    let client = state.client.read().await;
    client
        .fetch_qxzkb_jcinfo(&req.xnxq)
        .await
        .map(ok_json)
        .map_err(|e| err_json(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

async fn fetch_qxzkb_zyxx(
    State(state): State<SchemeBridgeState>,
    Json(req): Json<QxzkbZyxxReq>,
) -> JsonBridgeResult {
    let client = state.client.read().await;
    client
        .fetch_qxzkb_zyxx(&req.yxid, &req.nj)
        .await
        .map(ok_json)
        .map_err(|e| err_json(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

async fn fetch_qxzkb_kkjys(
    State(state): State<SchemeBridgeState>,
    Json(req): Json<QxzkbKkjysReq>,
) -> JsonBridgeResult {
    let client = state.client.read().await;
    client
        .fetch_qxzkb_kkjys(&req.kkyxid)
        .await
        .map(ok_json)
        .map_err(|e| err_json(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

async fn fetch_qxzkb_list(
    State(state): State<SchemeBridgeState>,
    Json(query): Json<QxzkbListReq>,
) -> JsonBridgeResult {
    if query.xnxq.trim().is_empty() {
        return Err(err_json(
            StatusCode::BAD_REQUEST,
            "业务错误",
            "请选择学年学期",
        ));
    }
    let mut params: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    params.insert(
        "queryFields".to_string(),
        qxzkb_options::QXZKB_QUERY_FIELDS.to_string(),
    );
    params.insert("_search".to_string(), "false".to_string());
    params.insert(
        "nd".to_string(),
        chrono::Utc::now().timestamp_millis().to_string(),
    );
    params.insert("xnxq".to_string(), query.xnxq.trim().to_string());
    let get_val = |v: &Option<String>| {
        v.as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("")
            .to_string()
    };
    for (k, v) in [
        ("xqid", get_val(&query.xqid)),
        ("nj", get_val(&query.nj)),
        ("yxid", get_val(&query.yxid)),
        ("zyid", get_val(&query.zyid)),
        ("kkyxid", get_val(&query.kkyxid)),
        ("kkjysid", get_val(&query.kkjysid)),
        ("kcxz", get_val(&query.kcxz)),
        ("kclb", get_val(&query.kclb)),
        ("xslx", get_val(&query.xslx)),
        ("kcmc", get_val(&query.kcmc)),
        ("skjs", get_val(&query.skjs)),
        ("jxlid", get_val(&query.jxlid)),
        ("jslx", get_val(&query.jslx)),
        ("ksxs", get_val(&query.ksxs)),
        ("ksfs", get_val(&query.ksfs)),
        ("jsmc", get_val(&query.jsmc)),
        ("zxjc", get_val(&query.zxjc)),
        ("zdjc", get_val(&query.zdjc)),
        ("zxxq", get_val(&query.zxxq)),
        ("zdxq", get_val(&query.zdxq)),
    ] {
        params.insert(k.to_string(), v);
    }
    let xsqbkb = query.xsqbkb.unwrap_or_else(|| "0".to_string());
    params.insert("xsqbkb".to_string(), xsqbkb.clone());
    if xsqbkb != "1" {
        params.insert("zxzc".to_string(), get_val(&query.zxzc));
        params.insert("zdzc".to_string(), get_val(&query.zdzc));
    }
    let kklx = query
        .kklx
        .map(|list| {
            list.into_iter()
                .filter(|v| !v.trim().is_empty())
                .collect::<Vec<_>>()
                .join(",")
        })
        .unwrap_or_default();
    params.insert("kklx".to_string(), kklx);
    params.insert("page.pn".to_string(), query.page.unwrap_or(1).to_string());
    params.insert(
        "page.size".to_string(),
        query.page_size.unwrap_or(50).to_string(),
    );
    let sort = query
        .sort
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("kcmc");
    let order = query
        .order
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("asc");
    params.insert("sort".to_string(), sort.to_string());
    params.insert("order".to_string(), order.to_string());
    for key in [
        "xnxq", "xqid", "nj", "yxid", "zyid", "kkyxid", "kkjysid", "kcxz", "kclb", "xslx", "kcmc",
        "skjs", "jxlid", "jslx", "ksxs", "ksfs", "jsmc", "zxjc", "zdjc", "zxzc", "zdzc", "zxxq",
        "zdxq", "xsqbkb", "kklx",
    ] {
        if xsqbkb == "1" && (key == "zxzc" || key == "zdzc") {
            continue;
        }
        let val = params.get(key).cloned().unwrap_or_default();
        params.insert(format!("query.{key}||"), val);
    }

    let client = state.client.read().await;
    client
        .fetch_qxzkb_list(&params)
        .await
        .map(ok_json)
        .map_err(|e| err_json(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

async fn fetch_library_dict(State(state): State<SchemeBridgeState>) -> JsonBridgeResult {
    let ctx = app_context(&state)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, "系统错误", e))?;
    AcademicReadService::new(ctx)
        .fetch_library_dict()
        .await
        .map(ok_json)
        .map_err(|e| err_json(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

async fn search_library_books(
    State(state): State<SchemeBridgeState>,
    Json(req): Json<LibrarySearchReq>,
) -> JsonBridgeResult {
    let ctx = app_context(&state)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, "系统错误", e))?;
    AcademicReadService::new(ctx)
        .search_library_books(req.params)
        .await
        .map(ok_json)
        .map_err(|e| err_json(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

async fn fetch_library_book_detail(
    State(state): State<SchemeBridgeState>,
    Json(req): Json<LibraryDetailReq>,
) -> JsonBridgeResult {
    let ctx = app_context(&state)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, "系统错误", e))?;
    AcademicReadService::new(ctx)
        .fetch_library_book_detail(req.title, req.isbn, req.record_id)
        .await
        .map(ok_json)
        .map_err(|e| err_json(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

async fn electricity_query_account(
    State(state): State<SchemeBridgeState>,
    Json(req): Json<ElectricityReq>,
) -> JsonBridgeResult {
    let ctx = app_context(&state)
        .map_err(|e| err_json(StatusCode::INTERNAL_SERVER_ERROR, "系统错误", e))?;
    ElectricityReadService::new(ctx)
        .account(req.payload, req.student_id.as_deref())
        .await
        .map(ok_json)
        .map_err(|e| err_json(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

async fn fetch_transaction_history(
    State(state): State<SchemeBridgeState>,
    Json(req): Json<TransactionReq>,
) -> JsonBridgeResult {
    let mut client = state.client.write().await;
    client
        .fetch_transaction_history(&req.start_date, &req.end_date, req.page_no, req.page_size)
        .await
        .map(ok_json)
        .map_err(|e| err_json(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

async fn one_code_token(State(state): State<SchemeBridgeState>) -> JsonBridgeResult {
    let mut client = state.client.write().await;
    client
        .get_one_code_token()
        .await
        .map(ok_json)
        .map_err(|e| err_json(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

async fn campus_code_config(
    State(state): State<SchemeBridgeState>,
    Json(req): Json<CampusCodeReq>,
) -> JsonBridgeResult {
    let mut client = state.client.write().await;
    client
        .query_campus_code_config(req.payload)
        .await
        .map(ok_json)
        .map_err(|e| err_json(StatusCode::BAD_REQUEST, e.kind(), e.to_string()))
}

async fn campus_code_qrcode(
    State(state): State<SchemeBridgeState>,
    Json(req): Json<CampusCodeReq>,
) -> JsonBridgeResult {
    let mut client = state.client.write().await;
    client
        .query_campus_code_qrcode(req.payload)
        .await
        .map(ok_json)
        .map_err(|e| err_json(StatusCode::BAD_REQUEST, e.kind(), e.to_string()))
}

async fn campus_code_order_status(
    State(state): State<SchemeBridgeState>,
    Json(req): Json<CampusCodeReq>,
) -> JsonBridgeResult {
    let mut client = state.client.write().await;
    client
        .query_campus_code_order_status(req.payload)
        .await
        .map(ok_json)
        .map_err(|e| err_json(StatusCode::BAD_REQUEST, e.kind(), e.to_string()))
}

/// 组装纯内存态业务 Router（无 TCP 监听，零 Tauri 依赖）。
pub(crate) fn build_scheme_router() -> Router<SchemeBridgeState> {
    Router::new()
        .route("/health", get(health).head(|| async { StatusCode::OK }))
        .route("/exports/:filename", get(download_export))
        .route("/school-website", any(school_website_proxy_root))
        .route("/school-website/", any(school_website_proxy_root))
        .route("/school-website/*path", any(school_website_proxy))
        .route("/reserve-embed", any(reserve_embed_proxy_root))
        .route("/reserve-embed/", any(reserve_embed_proxy_root))
        .route("/reserve-embed/*path", any(reserve_embed_proxy))
        .route("/campus-guide/*path", any(campus_guide_proxy))
        .route("/campus-map/direction", get(campus_map_direction_proxy))
        .route("/towergo/*path", any(towergo_proxy))
        .route("/proxy/video", get(chaoxing_video_proxy))
        .route("/resource_share/direct_url", get(resource_share_direct_url))
        .route("/resource_share/proxy", get(resource_share_proxy))
        .route("/semesters", get(get_semesters))
        .route("/qxzkb/options", get(fetch_qxzkb_options))
        .route("/qxzkb/jcinfo", post(fetch_qxzkb_jcinfo))
        .route("/qxzkb/zyxx", post(fetch_qxzkb_zyxx))
        .route("/qxzkb/kkjys", post(fetch_qxzkb_kkjys))
        .route("/qxzkb/query", post(fetch_qxzkb_list))
        .route("/library/dict", post(fetch_library_dict))
        .route("/library/search", post(search_library_books))
        .route("/library/detail", post(fetch_library_book_detail))
        .route(
            "/electricity_query_account",
            post(electricity_query_account),
        )
        .route(
            "/fetch_transaction_history",
            post(fetch_transaction_history),
        )
        .route("/one_code_token", post(one_code_token))
        .route("/campus_code/config", post(campus_code_config))
        .route("/campus_code/qrcode", post(campus_code_qrcode))
        .route("/campus_code/order_status", post(campus_code_order_status))
}
