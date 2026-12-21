//! 系统设置、本地缓存白名单、备份/导出、运行时日志、外链、通知与桌面小组件域非 Tauri 分发处理。
//!
//! 原生能力（外链跳转、本地/定时通知、桌面小组件快照）统一委托至 `CorePorts::host`，
//! 供 HarmonyOS NEXT 原生薄壳（ArkTS）或无头测试替身实现。

use std::time::Duration;

use base64::{engine::general_purpose, Engine as _};
use chrono::Local;
use serde::Deserialize;
use serde_json::{json, Value};

use super::params::{parse_args, parse_wrapped_args, require_non_empty, to_json_value};
use super::{
    CoreDispatcher, DispatchError, ALLOWED_CACHE_TABLES, SUPPORTED_COMMANDS,
    UNSUPPORTED_ON_HARMONY_COMMANDS,
};
use crate::db;
use crate::identity::models::current_platform;
use crate::modules::{cert_probe, notification};
use crate::runtime_log;

const MAX_WIDGET_JSON_BYTES: usize = 512 * 1024;

/// 系统、配置、日志、通知与小组件域命令清单（与下方 `dispatch` 分支严格 1:1 对应）。
pub(super) const COMMANDS: &[&str] = &[
    "core_health",
    "get_local_cache",
    "set_local_cache",
    "set_ocr_endpoint",
    "set_ocr_runtime_config",
    "set_ocr_telemetry_context",
    "get_ocr_runtime_status",
    "set_temp_upload_endpoint",
    "fetch_remote_config",
    "fetch_remote_json",
    "probe_remote_url",
    "probe_school_cert_status",
    "backup_database_now",
    "save_export_file",
    "open_external_url",
    "send_test_notification_native",
    "send_local_notification_native",
    "schedule_local_notification_native",
    "cancel_local_notifications_native",
    "run_background_silent_check",
    "write_widget_snapshot",
    "write_electricity_snapshot",
    "write_exam_snapshot",
    "write_widget_events",
    "write_widget_theme_color",
    "write_widget_theme_mode",
    "clear_widget_snapshot",
    "request_widget_refresh",
    "get_runtime_logs",
    "clear_runtime_logs",
    "push_runtime_log",
    "get_runtime_diag",
];

#[derive(Debug, Deserialize)]
struct CacheReadArgs {
    table: String,
    key: String,
}

#[derive(Debug, Deserialize)]
struct CacheWriteArgs {
    table: String,
    key: String,
    data: Value,
}

#[derive(Debug, Deserialize)]
struct SetOcrEndpointArgs {
    endpoint: String,
}

#[derive(Debug, Deserialize, Default)]
struct SetOcrRuntimeConfigArgs {
    #[serde(default)]
    endpoints: Option<Vec<String>>,
    #[serde(default, alias = "localFallbackEndpoints")]
    local_fallback_endpoints: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct SetOcrTelemetryContextArgs {
    #[serde(alias = "deviceId")]
    device_id: String,
    #[serde(alias = "studentId")]
    student_id: String,
}

#[derive(Debug, Deserialize, Default)]
struct SetTempUploadEndpointArgs {
    #[serde(default)]
    endpoint: Option<String>,
}

#[derive(Debug, Deserialize)]
struct UrlArgs {
    url: String,
}

#[derive(Debug, Deserialize, Default)]
struct ProbeSchoolCertArgs {
    #[serde(default)]
    force: Option<bool>,
}

#[derive(Debug, Deserialize, Default)]
struct BackupDatabaseArgs {
    #[serde(default)]
    keep: Option<usize>,
}

#[derive(Debug, Deserialize)]
struct SaveExportFileArgs {
    #[serde(alias = "fileName")]
    file_name: String,
    #[serde(alias = "mimeType")]
    mime_type: String,
    #[serde(alias = "contentBase64")]
    content_base64: String,
    #[serde(default, alias = "preferMedia")]
    prefer_media: Option<bool>,
}

#[derive(Debug, Deserialize, Default)]
struct TestNotificationArgs {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    body: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct LocalNotificationArgs {
    #[serde(default)]
    id: Option<i32>,
    #[serde(default, alias = "channelId")]
    channel_id: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default, alias = "targetView")]
    target_view: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ScheduleNotificationArgs {
    id: i32,
    #[serde(default, alias = "channelId")]
    channel_id: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default, alias = "targetView")]
    target_view: Option<String>,
    #[serde(alias = "atEpochSecs")]
    at_epoch_secs: i64,
}

#[derive(Debug, Deserialize, Default)]
struct CancelNotificationsArgs {
    #[serde(default)]
    ids: Vec<i32>,
}

#[derive(Debug, Deserialize)]
struct WidgetSnapshotArgs {
    #[serde(alias = "snapshotJson")]
    snapshot_json: String,
}

#[derive(Debug, Deserialize)]
struct WidgetJsonArgs {
    json: String,
}

#[derive(Debug, Deserialize)]
struct WidgetEventsArgs {
    #[serde(alias = "eventsJson")]
    events_json: String,
}

#[derive(Debug, Deserialize)]
struct WidgetThemeColorArgs {
    color: String,
}

#[derive(Debug, Deserialize)]
struct WidgetThemeModeArgs {
    mode: String,
}

#[derive(Debug, Deserialize, Default)]
struct GetRuntimeLogsArgs {
    #[serde(default)]
    limit: Option<u32>,
    #[serde(default, alias = "sinceId")]
    since_id: Option<u64>,
    #[serde(default)]
    scope: Option<String>,
    #[serde(default)]
    level: Option<String>,
    #[serde(default)]
    q: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PushRuntimeLogArgs {
    #[serde(default)]
    scope: Option<String>,
    message: String,
    #[serde(default)]
    level: Option<String>,
    #[serde(default)]
    details: Option<Value>,
}

fn is_allowed_cache_table(table: &str) -> bool {
    ALLOWED_CACHE_TABLES.contains(&table)
}

/// 分发系统、配置、缓存、日志、通知与小组件域命令；未命中返回 `None`。
pub(super) async fn dispatch(
    dispatcher: &CoreDispatcher,
    command: &str,
    args: Value,
) -> Option<Result<Value, DispatchError>> {
    match command {
        "core_health" => Some(Ok(json!({
            "ready": true,
            "platform": current_platform(),
            "db_initialized": dispatcher.context().db_path().is_file(),
            "secret_store_persistent": dispatcher.context().ports().secrets.is_persistent_backend(),
            "supported_commands": SUPPORTED_COMMANDS,
            "supported_commands_count": SUPPORTED_COMMANDS.len(),
            "unsupported_on_harmony_count": UNSUPPORTED_ON_HARMONY_COMMANDS.len(),
        }))),

        "get_local_cache" => Some(handle_get_local_cache(dispatcher, args)),
        "set_local_cache" => Some(handle_set_local_cache(dispatcher, args)),
        "set_ocr_endpoint" => Some(handle_set_ocr_endpoint(dispatcher, args).await),
        "set_ocr_runtime_config" => Some(handle_set_ocr_runtime_config(dispatcher, args).await),
        "set_ocr_telemetry_context" => {
            Some(handle_set_ocr_telemetry_context(dispatcher, args).await)
        }
        "get_ocr_runtime_status" => Some(handle_get_ocr_runtime_status(dispatcher).await),
        "set_temp_upload_endpoint" => Some(handle_set_temp_upload_endpoint(dispatcher, args)),
        "fetch_remote_config" => Some(handle_fetch_remote_config(dispatcher, args).await),
        "fetch_remote_json" => Some(handle_fetch_remote_json(args).await),
        "probe_remote_url" => Some(handle_probe_remote_url(args).await),
        "probe_school_cert_status" => Some(handle_probe_school_cert_status(args).await),
        "backup_database_now" => Some(handle_backup_database_now(dispatcher, args).await),
        "save_export_file" => Some(handle_save_export_file(dispatcher, args)),
        "open_external_url" => Some(handle_open_external_url(dispatcher, args)),
        "send_test_notification_native" => Some(handle_send_test_notification(dispatcher, args)),
        "send_local_notification_native" => Some(handle_send_local_notification(dispatcher, args)),
        "schedule_local_notification_native" => {
            Some(handle_schedule_local_notification(dispatcher, args))
        }
        "cancel_local_notifications_native" => {
            Some(handle_cancel_local_notifications(dispatcher, args))
        }
        "run_background_silent_check" => {
            Some(handle_run_background_silent_check(dispatcher, args).await)
        }
        "write_widget_snapshot" => Some(handle_write_widget_snapshot(dispatcher, args)),
        "write_electricity_snapshot" => Some(handle_write_electricity_snapshot(dispatcher, args)),
        "write_exam_snapshot" => Some(handle_write_exam_snapshot(dispatcher, args)),
        "write_widget_events" => Some(handle_write_widget_events(dispatcher, args)),
        "write_widget_theme_color" => Some(handle_write_widget_theme_color(dispatcher, args)),
        "write_widget_theme_mode" => Some(handle_write_widget_theme_mode(dispatcher, args)),
        "clear_widget_snapshot" => Some(handle_clear_widget_snapshot(dispatcher)),
        "request_widget_refresh" => Some(write_widget_payload(dispatcher, "refresh", "{}")),
        "get_runtime_logs" => Some(handle_get_runtime_logs(args)),
        "clear_runtime_logs" => {
            runtime_log::clear_logs();
            Some(Ok(json!({ "success": true })))
        }
        "push_runtime_log" => Some(handle_push_runtime_log(args)),
        "get_runtime_diag" => Some(handle_get_runtime_diag(dispatcher).await),
        _ => None,
    }
}

fn handle_get_local_cache(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: CacheReadArgs = parse_args(args, "缓存读取")?;
    let table = require_non_empty(&parsed.table, "table")?;
    let key = require_non_empty(&parsed.key, "key")?;
    if !is_allowed_cache_table(table) {
        return Err(DispatchError::InvalidParams(format!(
            "不允许访问缓存表: {table}"
        )));
    }
    match db::get_cache(dispatcher.context().db_path(), table, key)
        .map_err(|err| DispatchError::RuntimeError(format!("读取缓存失败: {err}")))?
    {
        Some((data, sync_time)) => Ok(json!({
            "found": true,
            "data": data,
            "sync_time": sync_time,
        })),
        None => Ok(json!({
            "found": false,
            "data": Value::Null,
        })),
    }
}

fn handle_set_local_cache(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: CacheWriteArgs = parse_args(args, "缓存写入")?;
    let table = require_non_empty(&parsed.table, "table")?;
    let key = require_non_empty(&parsed.key, "key")?;
    if !is_allowed_cache_table(table) {
        return Err(DispatchError::InvalidParams(format!(
            "不允许写入缓存表: {table}"
        )));
    }
    db::save_cache(dispatcher.context().db_path(), table, key, &parsed.data)
        .map_err(|err| DispatchError::RuntimeError(format!("写入缓存失败: {err}")))?;
    Ok(json!({
        "saved": true,
        "table": table,
        "key": key,
    }))
}

async fn handle_set_ocr_endpoint(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: SetOcrEndpointArgs = parse_args(args, "设置 OCR 端点")?;
    let mut client = dispatcher.client().write().await;
    client.set_ocr_endpoint(parsed.endpoint);
    Ok(Value::Null)
}

async fn handle_set_ocr_runtime_config(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: SetOcrRuntimeConfigArgs = parse_args(args, "设置 OCR 运行配置")?;
    let mut client = dispatcher.client().write().await;
    client.set_ocr_runtime_config(
        parsed.endpoints.unwrap_or_default(),
        parsed.local_fallback_endpoints.unwrap_or_default(),
    );
    Ok(Value::Null)
}

async fn handle_set_ocr_telemetry_context(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: SetOcrTelemetryContextArgs = parse_args(args, "设置 OCR 遥测上下文")?;
    let mut client = dispatcher.client().write().await;
    client.set_ocr_telemetry_context(parsed.device_id, parsed.student_id);
    Ok(Value::Null)
}

async fn handle_get_ocr_runtime_status(
    dispatcher: &CoreDispatcher,
) -> Result<Value, DispatchError> {
    let client = dispatcher.client().read().await;
    Ok(client.get_ocr_runtime_status())
}

fn handle_set_temp_upload_endpoint(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: SetTempUploadEndpointArgs = parse_args(args, "设置临时上传端点")?;
    dispatcher.set_temp_upload_endpoint(parsed.endpoint);
    Ok(Value::Null)
}

async fn fetch_json_url(url: &str) -> Result<Value, DispatchError> {
    let trimmed = require_non_empty(url, "url")?;
    let parsed_url = reqwest::Url::parse(trimmed)
        .map_err(|err| DispatchError::InvalidParams(format!("远程 URL 无效: {err}")))?;
    if !matches!(parsed_url.scheme(), "http" | "https") {
        return Err(DispatchError::InvalidParams(
            "仅允许请求 http/https URL".to_string(),
        ));
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|err| DispatchError::RuntimeError(format!("创建远程 JSON 客户端失败: {err}")))?;
    let response = client
        .get(parsed_url)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|err| DispatchError::RuntimeError(format!("请求远程 JSON 失败: {err}")))?;
    let status = response.status();
    let text = response
        .text()
        .await
        .map_err(|err| DispatchError::RuntimeError(format!("读取远程 JSON 响应失败: {err}")))?;
    if !status.is_success() {
        return Err(DispatchError::RuntimeError(format!(
            "远程 JSON 请求失败: {status}"
        )));
    }
    serde_json::from_str(&text)
        .map_err(|err| DispatchError::RuntimeError(format!("解析远程 JSON 失败: {err}")))
}

async fn handle_fetch_remote_json(args: Value) -> Result<Value, DispatchError> {
    let parsed: UrlArgs = parse_args(args, "拉取远程 JSON")?;
    fetch_json_url(&parsed.url).await
}

async fn handle_fetch_remote_config(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed_args: UrlArgs = parse_args(args, "拉取远程配置")?;
    let parsed = fetch_json_url(&parsed_args.url).await?;

    let ocr = parsed.get("ocr").cloned().unwrap_or_default();
    let ocr_enabled = ocr.get("enabled").and_then(Value::as_bool).unwrap_or(true);
    let mut remote_endpoints = Vec::new();
    if ocr_enabled {
        if let Some(arr) = ocr.get("endpoints").and_then(Value::as_array) {
            for item in arr {
                if let Some(text) = item.as_str() {
                    remote_endpoints.push(text.to_string());
                }
            }
        }
        if let Some(single) = ocr
            .get("endpoint")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|v| !v.is_empty())
        {
            remote_endpoints.push(single.to_string());
        }
    }

    let mut local_fallback_endpoints = Vec::new();
    for key in ["local_fallback_endpoints", "localFallbackEndpoints"] {
        if let Some(arr) = ocr.get(key).and_then(Value::as_array) {
            for item in arr {
                if let Some(text) = item.as_str() {
                    local_fallback_endpoints.push(text.to_string());
                }
            }
        }
    }

    {
        let mut client = dispatcher.client().write().await;
        client.set_ocr_runtime_config(remote_endpoints, local_fallback_endpoints);
    }

    let temp_upload = parsed
        .get("temp_upload")
        .or_else(|| parsed.get("tempUpload"));
    if let Some(ep) = temp_upload
        .and_then(|v| v.get("endpoint").or_else(|| v.get("url")))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|v| !v.is_empty())
    {
        dispatcher.set_temp_upload_endpoint(Some(ep.to_string()));
    }

    Ok(parsed)
}

async fn handle_probe_remote_url(args: Value) -> Result<Value, DispatchError> {
    let parsed_args: UrlArgs = parse_args(args, "探测远程 URL")?;
    let parsed = reqwest::Url::parse(parsed_args.url.trim())
        .map_err(|err| DispatchError::InvalidParams(format!("远程 URL 无效: {err}")))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(DispatchError::InvalidParams(
            "仅允许探测 http/https URL".to_string(),
        ));
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .map_err(|err| DispatchError::RuntimeError(format!("创建远程探测客户端失败: {err}")))?;
    let response = client
        .get(parsed)
        .header("Accept", "text/html,*/*")
        .header("Range", "bytes=0-0")
        .send()
        .await
        .map_err(|err| DispatchError::RuntimeError(format!("探测远程 URL 失败: {err}")))?;
    let status = response.status().as_u16();
    let final_url = response.url().to_string();
    Ok(json!({
        "ok": (200..400).contains(&status),
        "status": status,
        "final_url": final_url,
    }))
}

async fn handle_probe_school_cert_status(args: Value) -> Result<Value, DispatchError> {
    let parsed: ProbeSchoolCertArgs = parse_args(args, "探测校内证书")?;
    let res = cert_probe::probe_school_cert_status(parsed.force)
        .await
        .map_err(DispatchError::RuntimeError)?;
    to_json_value(res)
}

async fn handle_backup_database_now(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: BackupDatabaseArgs = parse_args(args, "备份数据库")?;
    let ports = dispatcher.context().ports();
    let app_data = ports
        .paths
        .app_data_dir()
        .map_err(DispatchError::RuntimeError)?;
    let db_path = dispatcher.context().db_path().to_path_buf();
    let backup_dir = app_data.join("backup");
    let keep = parsed.keep.unwrap_or(db::BACKUP_KEEP_DEFAULT);
    let report = db::run_blocking(move || db::backup_database(&db_path, &backup_dir, keep))
        .await
        .map_err(DispatchError::RuntimeError)?;
    Ok(json!({
        "backup_path": report.backup_path.to_string_lossy().to_string(),
        "kept": report.kept,
        "keep_policy": report.keep_policy,
        "pruned": report
            .pruned
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect::<Vec<_>>(),
    }))
}

fn extension_from_mime(mime_type: &str) -> &'static str {
    let normalized = mime_type.to_ascii_lowercase();
    if normalized.contains("calendar") || normalized.contains("ics") {
        ".ics"
    } else if normalized.contains("json") {
        ".json"
    } else if normalized.contains("png") {
        ".png"
    } else if normalized.contains("jpeg") || normalized.contains("jpg") {
        ".jpg"
    } else if normalized.contains("webp") {
        ".webp"
    } else {
        ".bin"
    }
}

fn sanitize_export_file_name(raw: &str, default_ext: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.' {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    let mut out = out.trim_matches('_').trim_matches('.').to_string();
    if out.is_empty() {
        out = format!("mini-hbut-export{default_ext}");
    }
    if !out.to_ascii_lowercase().ends_with(default_ext) {
        out.push_str(default_ext);
    }
    out
}

fn handle_save_export_file(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let req: SaveExportFileArgs = parse_wrapped_args(args, &["req"], "保存导出文件")?;
    let ext = extension_from_mime(&req.mime_type);
    let file_name = sanitize_export_file_name(&req.file_name, ext);
    let bytes = general_purpose::STANDARD
        .decode(req.content_base64.trim())
        .map_err(|err| DispatchError::InvalidParams(format!("导出数据解析失败: {err}")))?;
    let export_dir = dispatcher
        .context()
        .ports()
        .paths
        .export_dir()
        .map_err(DispatchError::RuntimeError)?;
    std::fs::create_dir_all(&export_dir)
        .map_err(|err| DispatchError::RuntimeError(format!("创建导出目录失败: {err}")))?;
    let file_path = export_dir.join(&file_name);
    std::fs::write(&file_path, &bytes)
        .map_err(|err| DispatchError::RuntimeError(format!("写入导出文件失败: {err}")))?;
    let _ = req.prefer_media;
    Ok(json!({
        "path": file_path.to_string_lossy().to_string(),
        "saved_to": "export_dir",
        "size": bytes.len() as u64,
        "needs_manual_import": false,
    }))
}

fn normalize_and_validate_external_url(raw: &str) -> Result<String, DispatchError> {
    let mut target = require_non_empty(raw, "url")?.to_string();
    if target.starts_with("#小程序://") || target.starts_with("小程序://") {
        let normalized = target.trim_start_matches('#');
        if let Some(token) = normalized.rsplit('/').next().filter(|t| !t.is_empty()) {
            target = format!("weixin://dl/business/?t={token}");
        }
    }
    let allowed = target.starts_with("http://")
        || target.starts_with("https://")
        || target.starts_with("mailto:")
        || target.starts_with("tel:")
        || target.starts_with("weixin://")
        || target.starts_with("wechat://");
    if !allowed {
        return Err(DispatchError::InvalidParams(
            "unsupported url scheme".to_string(),
        ));
    }
    Ok(target)
}

fn handle_open_external_url(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: UrlArgs = parse_args(args, "打开外部链接")?;
    let target = normalize_and_validate_external_url(&parsed.url)?;
    dispatcher
        .context()
        .ports()
        .host
        .open_external_url(&target)
        .map_err(DispatchError::RuntimeError)?;
    Ok(Value::Null)
}

fn handle_send_test_notification(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: TestNotificationArgs = parse_args(args, "发送测试通知")?;
    let title = parsed
        .title
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("Mini-HBUT");
    let body = parsed
        .body
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("这是一条测试通知。");
    let extra = json!({ "targetView": "notifications" }).to_string();
    dispatcher
        .context()
        .ports()
        .host
        .send_local_notification(title, body, Some(&extra))
        .map_err(DispatchError::RuntimeError)?;
    Ok(Value::Null)
}

fn handle_send_local_notification(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: LocalNotificationArgs = parse_args(args, "发送本地通知")?;
    let title = parsed
        .title
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("Mini-HBUT");
    let body = parsed
        .body
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("您有新的校园提醒。");
    let extra = json!({
        "id": parsed.id,
        "channelId": parsed.channel_id,
        "targetView": parsed.target_view.unwrap_or_else(|| "notifications".to_string()),
    })
    .to_string();
    dispatcher
        .context()
        .ports()
        .host
        .send_local_notification(title, body, Some(&extra))
        .map_err(DispatchError::RuntimeError)?;
    Ok(Value::Null)
}

fn handle_schedule_local_notification(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: ScheduleNotificationArgs = parse_args(args, "预约本地通知")?;
    if parsed.at_epoch_secs <= 0 {
        return Err(DispatchError::InvalidParams(format!(
            "invalid schedule timestamp: {}",
            parsed.at_epoch_secs
        )));
    }
    let req_json = json!({
        "id": parsed.id,
        "channelId": parsed.channel_id,
        "title": parsed
            .title
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .unwrap_or("Mini-HBUT"),
        "body": parsed
            .body
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .unwrap_or("这是一条课程/考试提醒。"),
        "targetView": parsed
            .target_view
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .unwrap_or("notifications"),
        "atEpochSecs": parsed.at_epoch_secs,
    })
    .to_string();
    dispatcher
        .context()
        .ports()
        .host
        .schedule_local_notification(&req_json)
        .map_err(DispatchError::RuntimeError)?;
    Ok(Value::Null)
}

fn handle_cancel_local_notifications(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: CancelNotificationsArgs = parse_args(args, "取消本地定时通知")?;
    let payload = json!({ "ids": parsed.ids }).to_string();
    dispatcher
        .context()
        .ports()
        .host
        .cancel_local_notifications(&payload)
        .map_err(DispatchError::RuntimeError)?;
    Ok(Value::Bool(true))
}

async fn handle_run_background_silent_check(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: notification::BackgroundSilentCheckRequest = parse_args(args, "执行后台静默巡检")?;
    let report = notification::run_silent_background_check(
        dispatcher.client(),
        dispatcher.context().db_path(),
        dispatcher.context().ports().host.as_ref(),
        parsed,
    )
    .await;
    to_json_value(report)
}

fn write_widget_payload(
    dispatcher: &CoreDispatcher,
    kind: &str,
    payload: &str,
) -> Result<Value, DispatchError> {
    if payload.len() > MAX_WIDGET_JSON_BYTES {
        return Err(DispatchError::InvalidParams(
            "Widget 快照超过 512KB 限制".to_string(),
        ));
    }
    dispatcher
        .context()
        .ports()
        .host
        .write_widget_snapshot(kind, payload)
        .map_err(DispatchError::RuntimeError)?;
    Ok(Value::Null)
}

fn handle_write_widget_snapshot(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: WidgetSnapshotArgs = parse_args(args, "写入课表小组件快照")?;
    write_widget_payload(dispatcher, "schedule", &parsed.snapshot_json)
}

fn handle_write_electricity_snapshot(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: WidgetJsonArgs = parse_args(args, "写入电费小组件快照")?;
    write_widget_payload(dispatcher, "electricity", &parsed.json)
}

fn handle_write_exam_snapshot(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: WidgetJsonArgs = parse_args(args, "写入考试小组件快照")?;
    write_widget_payload(dispatcher, "exam", &parsed.json)
}

fn handle_write_widget_events(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: WidgetEventsArgs = parse_args(args, "写入日程小组件快照")?;
    write_widget_payload(dispatcher, "events", &parsed.events_json)
}

fn handle_write_widget_theme_color(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: WidgetThemeColorArgs = parse_args(args, "设置小组件主题色")?;
    let color = parsed.color.trim();
    if color.len() != 7
        || !color.starts_with('#')
        || !color[1..].bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err(DispatchError::InvalidParams(
            "Widget 主题色不是 #RRGGBB".to_string(),
        ));
    }
    write_widget_payload(dispatcher, "theme_color", color)
}

fn handle_write_widget_theme_mode(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: WidgetThemeModeArgs = parse_args(args, "设置小组件深浅模式")?;
    let mode = parsed.mode.trim();
    if !matches!(mode, "system" | "light" | "dark") {
        return Err(DispatchError::InvalidParams(
            "Widget 模式必须是 system/light/dark".to_string(),
        ));
    }
    write_widget_payload(dispatcher, "theme_mode", mode)
}

fn handle_clear_widget_snapshot(dispatcher: &CoreDispatcher) -> Result<Value, DispatchError> {
    for kind in ["schedule", "electricity", "exam", "events"] {
        dispatcher
            .context()
            .ports()
            .host
            .write_widget_snapshot(kind, "")
            .map_err(DispatchError::RuntimeError)?;
    }
    Ok(Value::Null)
}

fn handle_get_runtime_logs(args: Value) -> Result<Value, DispatchError> {
    let parsed: GetRuntimeLogsArgs = parse_args(args, "读取运行时日志")?;
    let logs = runtime_log::query_logs(runtime_log::LogQuery {
        limit: parsed.limit.unwrap_or(300) as usize,
        since_id: parsed.since_id,
        scope_contains: parsed.scope,
        level: parsed.level,
        message_contains: parsed.q,
    });
    Ok(json!({
        "success": true,
        "stats": runtime_log::stats(),
        "logs": logs,
    }))
}

fn handle_push_runtime_log(args: Value) -> Result<Value, DispatchError> {
    let parsed: PushRuntimeLogArgs = parse_args(args, "写入运行时日志")?;
    let scope = parsed.scope.unwrap_or_else(|| "Frontend".to_string());
    let level = parsed.level.unwrap_or_else(|| "info".to_string());
    if let Some(details) = parsed.details {
        runtime_log::log_with_details(&level, scope, parsed.message, details);
    } else {
        match level.as_str() {
            "error" => runtime_log::log_error(scope, parsed.message),
            "warn" => runtime_log::log_warn(scope, parsed.message),
            "debug" => runtime_log::log_debug(scope, parsed.message),
            _ => runtime_log::log_info(scope, parsed.message),
        }
    }
    Ok(Value::Bool(true))
}

async fn handle_get_runtime_diag(dispatcher: &CoreDispatcher) -> Result<Value, DispatchError> {
    let client = dispatcher.client().read().await;
    let sid = client
        .user_info
        .as_ref()
        .map(|u| u.student_id.clone())
        .unwrap_or_default();
    let logged_in = client.is_logged_in;
    let has_user = client.user_info.is_some();
    let blob = client.get_cookies();
    let keys: Vec<&str> = ["UID", "_uid", "CASTGC", "JSESSIONID", "fid"]
        .into_iter()
        .filter(|k| blob.contains(&format!("{k}=")))
        .collect();
    Ok(json!({
        "success": true,
        "student_id": sid,
        "is_logged_in": logged_in,
        "has_user_info": has_user,
        "cookie": {
            "length": blob.len(),
            "has_keys": keys,
        },
        "runtime_log": runtime_log::stats(),
        "debug_bridge_tools": cfg!(debug_assertions),
        "time": Local::now().to_rfc3339(),
    }))
}
