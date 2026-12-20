//! 系统级路由与 Handler：健康检查、本地缓存读取、qxzkb 课表查询、
//! module_bundle 静态资源、图书馆、电费、交易、一码通、校园码。

use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::Utc;
use reqwest::header::{HeaderMap, HeaderValue};
use serde::Deserialize;
use std::collections::HashMap;

use crate::http_server::auth::{
    ensure_local_cache_auth, is_allowed_cache_table, normalize_extra_trusted_origin,
};
use crate::http_server::response::{err, ok, ApiResponse};
use crate::http_server::state::HttpState;
use crate::{db, QxzkbQuery, DB_FILENAME};
use mini_hbut_core::modules::module_bundle::{
    self, ModuleBundlePrepareRequest, OpenModuleBundleWindowRequest,
};

// ────────────────────────────────────────────────────────────
#[derive(Debug, Deserialize)]
/// `/cache/get` 查询参数。
///
/// 用 `Option` 而不是必填：axum 的参数提取发生在 handler 之前，必填字段缺失会直接
/// 返回 400，**早于 `ensure_local_cache_auth`**，导致未带凭据的请求拿到 400 而不是 401
/// （2026-11-06 真机发现）。改成可选后由 handler 在鉴权之后自行校验空值。
struct CacheGetQuery {
    table: Option<String>,
    key: Option<String>,
}

// ────────────────────────────────────────────────────────────
#[derive(Debug, Deserialize)]
struct QxzkbJcinfoRequest {
    xnxq: String,
}

#[derive(Debug, Deserialize)]
struct QxzkbZyxxRequest {
    yxid: String,
    nj: String,
}

#[derive(Debug, Deserialize)]
struct QxzkbKkjysRequest {
    kkyxid: String,
}

// ────────────────────────────────────────────────────────────
#[derive(Debug, Deserialize)]
struct LibrarySearchRequest {
    params: serde_json::Value,
}

#[derive(Debug, Deserialize)]
struct LibraryDetailRequest {
    title: String,
    isbn: String,
    record_id: Option<i64>,
}

// ────────────────────────────────────────────────────────────
#[derive(Debug, Deserialize)]
struct ElectricityRequest {
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
    payload: serde_json::Value,
}

#[derive(Debug, Deserialize)]
struct TransactionRequest {
    start_date: String,
    end_date: String,
    page_no: i32,
    page_size: i32,
}

#[derive(Debug, Deserialize)]
struct CampusCodeRequest {
    payload: serde_json::Value,
}

// ────────────────────────────────────────────────────────────
async fn health(State(state): State<HttpState>) -> Json<ApiResponse<serde_json::Value>> {
    let service = crate::application::SessionService::new(
        crate::application::ApplicationContext::new(state.client, crate::DB_FILENAME),
    );
    ok(service.health().await)
}

// ────────────────────────────────────────────────────────────
fn module_content_type(path: &std::path::Path) -> &'static str {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .as_deref()
    {
        Some("html") | Some("htm") => "text/html; charset=utf-8",
        Some("js") | Some("mjs") => "application/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("otf") => "font/otf",
        Some("wasm") => "application/wasm",
        Some("txt") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

// ────────────────────────────────────────────────────────────
async fn module_bundle_prepare(
    State(state): State<HttpState>,
    Json(req): Json<ModuleBundlePrepareRequest>,
) -> Result<
    Json<ApiResponse<module_bundle::ModuleBundlePrepareResult>>,
    (StatusCode, Json<ApiResponse<serde_json::Value>>),
> {
    module_bundle::prepare_module_bundle_with_host(state.ports.modules.as_ref(), req)
        .await
        .map(ok)
        .map_err(|e| err(StatusCode::BAD_REQUEST, "模块准备失败", e))
}

// ────────────────────────────────────────────────────────────
async fn module_bundle_open(
    State(state): State<HttpState>,
    Json(req): Json<OpenModuleBundleWindowRequest>,
) -> Result<
    Json<ApiResponse<module_bundle::OpenModuleBundleWindowResult>>,
    (StatusCode, Json<ApiResponse<serde_json::Value>>),
> {
    let Some(window_host) = state.module_window_host.as_ref() else {
        return Err(err(
            StatusCode::BAD_REQUEST,
            "模块打开失败",
            "当前运行宿主不支持独立模块窗口，请改用主窗口内嵌模式".to_string(),
        ));
    };
    window_host
        .open_module_bundle_window(req)
        .await
        .map(ok)
        .map_err(|e| err(StatusCode::BAD_REQUEST, "模块打开失败", e))
}

// ────────────────────────────────────────────────────────────
async fn module_bundle_content_index(
    State(state): State<HttpState>,
    Path((channel, module_id, version)): Path<(String, String, String)>,
) -> impl IntoResponse {
    serve_module_bundle_file(state, channel, module_id, version, None).await
}

// ────────────────────────────────────────────────────────────
async fn module_bundle_content(
    State(state): State<HttpState>,
    Path((channel, module_id, version, path)): Path<(String, String, String, String)>,
) -> impl IntoResponse {
    serve_module_bundle_file(state, channel, module_id, version, Some(path)).await
}

// ────────────────────────────────────────────────────────────
async fn module_content_health() -> impl IntoResponse {
    (
        StatusCode::OK,
        [(CONTENT_TYPE, HeaderValue::from_static("application/json"))],
        r#"{"ok":true}"#,
    )
}

// ────────────────────────────────────────────────────────────
/// 模块内容响应的 CSP（#1166 T05 + Windows/iOS 本地模块生产修复）。
///
/// - 只允许同源脚本：签名清单证明的是「这个包」，包内若再拼远端脚本就等于绕过验签；
/// - `frame-ancestors` 必须完整覆盖各端 Tauri/Capacitor 正式宿主 Origin（含 Windows
///   WebView2 的 `http://tauri.localhost` 以及 iOS/macOS WebKit 非特殊协议匹配所需
///   的 scheme-source `tauri:` / `capacitor:`），否则本地 4398 模块页会被直接拒载；
/// - `connect-src` 仅精确放行官方后端主域与唯一兜底域，保障本地模块模式下小游戏排行榜
///   与五子棋实时对局可达，同时禁止向任意第三方公网域外泄数据。
pub(crate) const MODULE_CONTENT_CSP: &str = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data: https:; media-src 'self' blob: https:; connect-src 'self' https://mini.hbut.site https://mini-hbut-ocr-service.hf.space wss://mini.hbut.site; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self' tauri: tauri://localhost http://tauri.localhost https://tauri.localhost capacitor: capacitor://localhost http://localhost:* http://127.0.0.1:*";

/// 按额外注入的安全宿主 Origin 生成模块内容 CSP（#1483：为鸿蒙等新宿主扩展 `frame-ancestors`）。
///
/// - 默认无额外 Origin 时精确返回 [`MODULE_CONTENT_CSP`]；
/// - 仅拼接通过 [`normalize_extra_trusted_origin`] 校验的安全 Origin（非标准自定义协议自动补充
///   `<scheme>:` scheme-source 兼容 WebKit/ArkWeb 匹配），严禁注入通配符或高危指令。
pub(crate) fn build_module_content_csp(extra_origins: &[String]) -> String {
    let mut additions: Vec<String> = Vec::new();
    for raw in extra_origins {
        let Some(origin) = normalize_extra_trusted_origin(raw) else {
            continue;
        };
        if let Some((scheme, _)) = origin.split_once("://") {
            if scheme != "https" && scheme != "http" {
                let scheme_source = format!("{scheme}:");
                if !MODULE_CONTENT_CSP.contains(&scheme_source)
                    && !additions.contains(&scheme_source)
                {
                    additions.push(scheme_source);
                }
            }
        }
        if !MODULE_CONTENT_CSP.contains(&origin) && !additions.contains(&origin) {
            additions.push(origin);
        }
    }
    if additions.is_empty() {
        MODULE_CONTENT_CSP.to_string()
    } else {
        format!("{MODULE_CONTENT_CSP} {}", additions.join(" "))
    }
}

async fn serve_module_bundle_file(
    state: HttpState,
    channel: String,
    module_id: String,
    version: String,
    relative_path: Option<String>,
) -> Response {
    let file_path = match module_bundle::resolve_module_bundle_file_with_host(
        state.ports.modules.as_ref(),
        &channel,
        &module_id,
        &version,
        relative_path.as_deref(),
    ) {
        Ok(path) => path,
        Err(message) => return (StatusCode::NOT_FOUND, message).into_response(),
    };

    let bytes = match tokio::fs::read(&file_path).await {
        Ok(bytes) => bytes,
        Err(err) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("读取模块文件失败: {}", err),
            )
                .into_response()
        }
    };

    let mut response = Response::new(Body::from(bytes));
    response.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static(module_content_type(&file_path)),
    );
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    // #1166 T05 / #1483：模块内容自身的 CSP —— 已签名产物不得再加载未受验证的远端脚本。
    // 允许同源脚本与内联（现有模块多为打包产物），禁止 object/base 与顶层表单提交；
    // frame-ancestors 默认覆盖 Tauri/Capacitor/localhost，并按需拼接已验证的安全扩展宿主 Origin。
    let csp_value = if state.extra_trusted_origins.is_empty() {
        HeaderValue::from_static(MODULE_CONTENT_CSP)
    } else {
        let dynamic_csp = build_module_content_csp(state.extra_trusted_origins.as_slice());
        HeaderValue::from_str(&dynamic_csp)
            .unwrap_or_else(|_| HeaderValue::from_static(MODULE_CONTENT_CSP))
    };
    response
        .headers_mut()
        .insert("content-security-policy", csp_value);
    response
}

// ────────────────────────────────────────────────────────────
async fn cache_get(
    State(state): State<HttpState>,
    Query(req): Query<CacheGetQuery>,
    headers: HeaderMap,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    ensure_local_cache_auth(&headers, &state)?;

    let table = req.table.as_deref().unwrap_or_default().trim();
    let key = req.key.as_deref().unwrap_or_default().trim();
    if table.is_empty() || key.is_empty() {
        return Err(err(
            StatusCode::BAD_REQUEST,
            "参数错误",
            "table 和 key 不能为空".to_string(),
        ));
    }
    if !is_allowed_cache_table(table) {
        return Err(err(
            StatusCode::BAD_REQUEST,
            "参数错误",
            "不允许访问该缓存表".to_string(),
        ));
    }

    match db::get_cache(DB_FILENAME, table, key) {
        Ok(Some((data, sync_time))) => {
            let payload = serde_json::json!({
                "success": true,
                "data": data,
                "sync_time": sync_time,
                "offline": true
            });
            Ok(ok(payload))
        }
        Ok(None) => Err(err(
            StatusCode::NOT_FOUND,
            "未找到",
            "缓存不存在".to_string(),
        )),
        Err(e) => Err(err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "系统错误",
            e.to_string(),
        )),
    }
}

// ────────────────────────────────────────────────────────────
async fn fetch_qxzkb_options(
    State(state): State<HttpState>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let client = state.client.write().await;
    let context = client.resolve_schedule_context(None).await;
    Ok(ok(crate::qxzkb_options::qxzkb_options_for_context(
        &context,
    )))
}

// ────────────────────────────────────────────────────────────
async fn fetch_qxzkb_jcinfo(
    State(state): State<HttpState>,
    Json(req): Json<QxzkbJcinfoRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let client = state.client.write().await;
    client
        .fetch_qxzkb_jcinfo(&req.xnxq)
        .await
        .map(ok)
        .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

// ────────────────────────────────────────────────────────────
async fn fetch_qxzkb_zyxx(
    State(state): State<HttpState>,
    Json(req): Json<QxzkbZyxxRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let client = state.client.write().await;
    client
        .fetch_qxzkb_zyxx(&req.yxid, &req.nj)
        .await
        .map(ok)
        .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

// ────────────────────────────────────────────────────────────
async fn fetch_qxzkb_kkjys(
    State(state): State<HttpState>,
    Json(req): Json<QxzkbKkjysRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let client = state.client.write().await;
    client
        .fetch_qxzkb_kkjys(&req.kkyxid)
        .await
        .map(ok)
        .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

// ────────────────────────────────────────────────────────────
async fn fetch_qxzkb_list(
    State(state): State<HttpState>,
    Json(query): Json<QxzkbQuery>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    if query.xnxq.trim().is_empty() {
        return Err(err(
            StatusCode::BAD_REQUEST,
            "业务错误",
            "请选择学年学期".to_string(),
        ));
    }

    let client = state.client.write().await;
    let mut params: HashMap<String, String> = HashMap::new();
    params.insert(
        "queryFields".to_string(),
        crate::qxzkb_options::QXZKB_QUERY_FIELDS.to_string(),
    );
    params.insert("_search".to_string(), "false".to_string());
    params.insert("nd".to_string(), Utc::now().timestamp_millis().to_string());
    params.insert("xnxq".to_string(), query.xnxq.clone());

    let get_val = |val: &Option<String>| -> String {
        val.as_ref()
            .map(|v| v.trim())
            .filter(|v| !v.is_empty())
            .unwrap_or("")
            .to_string()
    };

    params.insert("xqid".to_string(), get_val(&query.xqid));
    params.insert("nj".to_string(), get_val(&query.nj));
    params.insert("yxid".to_string(), get_val(&query.yxid));
    params.insert("zyid".to_string(), get_val(&query.zyid));
    params.insert("kkyxid".to_string(), get_val(&query.kkyxid));
    params.insert("kkjysid".to_string(), get_val(&query.kkjysid));
    params.insert("kcxz".to_string(), get_val(&query.kcxz));
    params.insert("kclb".to_string(), get_val(&query.kclb));
    params.insert("xslx".to_string(), get_val(&query.xslx));
    params.insert("kcmc".to_string(), get_val(&query.kcmc));
    params.insert("skjs".to_string(), get_val(&query.skjs));
    params.insert("jxlid".to_string(), get_val(&query.jxlid));
    params.insert("jslx".to_string(), get_val(&query.jslx));
    params.insert("ksxs".to_string(), get_val(&query.ksxs));
    params.insert("ksfs".to_string(), get_val(&query.ksfs));
    params.insert("jsmc".to_string(), get_val(&query.jsmc));
    params.insert("zxjc".to_string(), get_val(&query.zxjc));
    params.insert("zdjc".to_string(), get_val(&query.zdjc));
    params.insert("zxxq".to_string(), get_val(&query.zxxq));
    params.insert("zdxq".to_string(), get_val(&query.zdxq));

    let xsqbkb = query.xsqbkb.clone().unwrap_or_else(|| "0".to_string());
    params.insert("xsqbkb".to_string(), xsqbkb.clone());
    if xsqbkb != "1" {
        params.insert("zxzc".to_string(), get_val(&query.zxzc));
        params.insert("zdzc".to_string(), get_val(&query.zdzc));
    }

    let kklx = query
        .kklx
        .as_ref()
        .map(|list| {
            list.iter()
                .filter(|v| !v.trim().is_empty())
                .cloned()
                .collect::<Vec<_>>()
                .join(",")
        })
        .unwrap_or_default();
    params.insert("kklx".to_string(), kklx.clone());

    let page = query.page.unwrap_or(1);
    let page_size = query.page_size.unwrap_or(50);
    params.insert("page.pn".to_string(), page.to_string());
    params.insert("page.size".to_string(), page_size.to_string());
    let sort = query.sort.as_deref().unwrap_or("kcmc");
    let sort = if sort.trim().is_empty() { "kcmc" } else { sort };
    let order = query.order.as_deref().unwrap_or("asc");
    let order = if order.trim().is_empty() {
        "asc"
    } else {
        order
    };
    params.insert("sort".to_string(), sort.to_string());
    params.insert("order".to_string(), order.to_string());

    let query_fields = vec![
        "xnxq", "xqid", "nj", "yxid", "zyid", "kkyxid", "kkjysid", "kcxz", "kclb", "xslx", "kcmc",
        "skjs", "jxlid", "jslx", "ksxs", "ksfs", "jsmc", "zxjc", "zdjc", "zxzc", "zdzc", "zxxq",
        "zdxq", "xsqbkb", "kklx",
    ];
    for key in query_fields {
        if xsqbkb == "1" && (key == "zxzc" || key == "zdzc") {
            continue;
        }
        let value = params.get(key).cloned().unwrap_or_default();
        params.insert(format!("query.{}||", key), value);
    }

    client
        .fetch_qxzkb_list(&params)
        .await
        .map(ok)
        .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

// ────────────────────────────────────────────────────────────
async fn fetch_library_dict(
    State(state): State<HttpState>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    // 图书馆业务统一走 AcademicReadService（缓存降级语义与 Tauri 端一致），本 handler 只做传输适配。
    crate::application::AcademicReadService::new(crate::application::ApplicationContext::new(
        state.client,
        crate::DB_FILENAME,
    ))
    .fetch_library_dict()
    .await
    .map(ok)
    .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

// ────────────────────────────────────────────────────────────
async fn search_library_books(
    State(state): State<HttpState>,
    Json(req): Json<LibrarySearchRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    crate::application::AcademicReadService::new(crate::application::ApplicationContext::new(
        state.client,
        crate::DB_FILENAME,
    ))
    .search_library_books(req.params)
    .await
    .map(ok)
    .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

// ────────────────────────────────────────────────────────────
async fn fetch_library_book_detail(
    State(state): State<HttpState>,
    Json(req): Json<LibraryDetailRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    crate::application::AcademicReadService::new(crate::application::ApplicationContext::new(
        state.client,
        crate::DB_FILENAME,
    ))
    .fetch_library_book_detail(req.title.clone(), req.isbn.clone(), req.record_id)
    .await
    .map(ok)
    .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

// ────────────────────────────────────────────────────────────
async fn electricity_query_account(
    State(state): State<HttpState>,
    Json(req): Json<ElectricityRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    crate::application::electricity::ElectricityReadService::new(
        crate::application::ApplicationContext::new(state.client, DB_FILENAME),
    )
    .account(req.payload, req.student_id.as_deref())
    .await
    .map(ok)
    .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

// ────────────────────────────────────────────────────────────
async fn fetch_transaction_history(
    State(state): State<HttpState>,
    Json(req): Json<TransactionRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let mut client = state.client.write().await;
    client
        .fetch_transaction_history(&req.start_date, &req.end_date, req.page_no, req.page_size)
        .await
        .map(ok)
        .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

// ────────────────────────────────────────────────────────────
async fn one_code_token(
    State(state): State<HttpState>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let mut client = state.client.write().await;
    client
        .get_one_code_token()
        .await
        .map(ok)
        .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))
}

// ────────────────────────────────────────────────────────────
async fn campus_code_config(
    State(state): State<HttpState>,
    Json(req): Json<CampusCodeRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let mut client = state.client.write().await;
    client
        .query_campus_code_config(req.payload)
        .await
        .map(ok)
        .map_err(|e| err(StatusCode::BAD_REQUEST, e.kind(), e.to_string()))
}

// ────────────────────────────────────────────────────────────
async fn campus_code_qrcode(
    State(state): State<HttpState>,
    Json(req): Json<CampusCodeRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let mut client = state.client.write().await;
    client
        .query_campus_code_qrcode(req.payload)
        .await
        .map(ok)
        .map_err(|e| err(StatusCode::BAD_REQUEST, e.kind(), e.to_string()))
}

// ────────────────────────────────────────────────────────────
async fn campus_code_order_status(
    State(state): State<HttpState>,
    Json(req): Json<CampusCodeRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let mut client = state.client.write().await;
    client
        .query_campus_code_order_status(req.payload)
        .await
        .map(ok)
        .map_err(|e| err(StatusCode::BAD_REQUEST, e.kind(), e.to_string()))
}

// GENERATED DOMAIN ROUTERS — 路由协议由原始 method+path 清单生成。

/// #1165 T04：模块静态内容的**独立 Router**，只由模块内容端口监听。
///
/// 关键点：
/// - 这里**没有** `bridge_access_middleware`，也没有 CORS 层 —— 它只提供公开的静态资源；
/// - 业务 API（含 `/module_bundle/prepare`、成绩、Cookie 导出）仍在 Bridge 端口，
///   两者 **origin 不同**，模块页面即使发同源请求也读不到桥响应；
/// - 除这两条路由外一律 404（没有默认 fallback，不留旁路）。
pub(crate) fn module_content_router() -> Router<HttpState> {
    Router::new()
        .route("/module_bundle/health", get(module_content_health))
        .route(
            "/module_bundle/content/:channel/:module_id/:version",
            get(module_bundle_content_index),
        )
        .route(
            "/module_bundle/content/:channel/:module_id/:version/*path",
            get(module_bundle_content),
        )
}

pub(crate) fn router() -> Router<HttpState> {
    Router::new()
        // A liveness probe must not queue behind login's write lock. GET still returns
        // the full session-aware payload for callers that need it.
        .route("/health", get(health).head(|| async { StatusCode::OK }))
        .route("/module_bundle/prepare", post(module_bundle_prepare))
        .route("/module_bundle/open", post(module_bundle_open))
        .route("/cache/get", get(cache_get))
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

#[cfg(test)]
mod tests {
    use super::MODULE_CONTENT_CSP;

    fn directive(name: &str) -> String {
        MODULE_CONTENT_CSP
            .split(';')
            .map(str::trim)
            .find(|part| part.starts_with(name))
            .unwrap_or("")
            .to_string()
    }

    #[test]
    fn module_content_csp_allows_all_official_tauri_host_origins() {
        let fa = directive("frame-ancestors");
        for origin in [
            "'self'",
            "tauri:",
            "tauri://localhost",
            "http://tauri.localhost",
            "https://tauri.localhost",
            "capacitor:",
            "capacitor://localhost",
            "http://localhost:*",
            "http://127.0.0.1:*",
        ] {
            assert!(
                fa.contains(origin),
                "frame-ancestors 缺失官方宿主 Origin: {origin} ({fa})"
            );
        }
        assert!(
            !fa.split_whitespace().any(|tok| tok == "*"),
            "frame-ancestors 禁止通配放开所有站点: {fa}"
        );
    }

    #[test]
    fn module_content_csp_connect_src_and_script_boundaries_stay_strict() {
        let cs = directive("connect-src");
        for allowed in [
            "'self'",
            "https://mini.hbut.site",
            "https://mini-hbut-ocr-service.hf.space",
            "wss://mini.hbut.site",
        ] {
            assert!(
                cs.contains(allowed),
                "connect-src 缺失官方游戏后端: {allowed} ({cs})"
            );
        }
        assert!(
            !cs.split_whitespace()
                .any(|tok| tok == "*" || tok == "https:"),
            "connect-src 不得盲目放开任意公网域名: {cs}"
        );

        let ss = directive("script-src");
        assert!(
            !ss.contains("https:") && !ss.contains('*'),
            "script-src 严禁允许任意远端脚本: {ss}"
        );
        assert_eq!(directive("object-src"), "object-src 'none'");
        assert_eq!(directive("base-uri"), "base-uri 'none'");
        assert_eq!(directive("form-action"), "form-action 'none'");
    }

    #[tokio::test]
    async fn module_content_health_returns_ok_json() {
        use axum::response::IntoResponse;
        let response = super::module_content_health().await.into_response();
        assert_eq!(response.status(), axum::http::StatusCode::OK);
    }
}
