//! 系统设置、本地缓存白名单、备份/导出、运行时日志、外链、通知与桌面小组件域非 Tauri 分发处理。
//!
//! 原生能力（外链跳转、本地/定时通知、桌面小组件快照）统一委托至 `CorePorts::host`，
//! 供 HarmonyOS NEXT 原生薄壳（ArkTS）或无头测试替身实现。

use std::collections::HashMap;
use std::sync::Arc;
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
use crate::identity::device_key::{DeviceKey, DeviceKeyStore};
use crate::identity::models::{current_platform, DeviceStatusPayload, PublicKeyPayload};
use crate::identity::v2_service_client::default_v2_service_base;
use crate::modules::usage_stats::log_repo as usage_log_repo;
use crate::modules::usage_stats::types::{
    UsageDeviceProfileInput, UsageEventInput, UsageSessionInput,
};
use crate::modules::{cert_probe, notification};
use crate::runtime_log;

const IDENTITY_CORE_ORIGIN: &str = "https://id.xn--vhq74jc2fzpchter27a.com";
const IDENTITY_AUTH_ORIGIN: &str = "https://auth.xn--vhq74jc2fzpchter27a.com";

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
    // WebDAV 资源分享（3）
    "resource_share_direct_url_native",
    "resource_share_fetch_file_payload_native",
    "resource_share_list_dir_native",
    // 字体与远程图片本地缓存（4）
    "download_deyihei_font",
    "download_deyihei_font_payload",
    "download_remote_font_payload",
    "cache_remote_image",
    // 本地试用频率统计（7）
    "usage_stats_record_event",
    "usage_stats_end_session",
    "usage_stats_upsert_device_profile",
    "usage_stats_rebind_pending_identity",
    "usage_stats_get_personal_summary",
    "usage_stats_list_pending_upload",
    "usage_stats_mark_uploaded",
    // 设备身份基础能力（5）
    "identity_device_status",
    "identity_get_public_key",
    "identity_revoke_current_device_local",
    "identity_v2_service_base",
    "identity_core_fetch",
    // 内存桥状态、令牌与退出兼容（3）
    "ensure_http_bridge",
    "bridge_session_token",
    "exit_app",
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

#[derive(Debug, Deserialize)]
struct ResourceShareNativeArgs {
    endpoint: String,
    path: String,
    username: String,
    password: String,
}

#[derive(Debug, Deserialize)]
struct ResourceShareFetchPayloadArgs {
    endpoint: String,
    path: String,
    username: String,
    password: String,
    #[serde(default, alias = "maxBytes")]
    max_bytes: Option<usize>,
}

#[derive(Debug, Deserialize)]
struct ResourceShareListDirArgs {
    endpoint: String,
    path: String,
    username: String,
    password: String,
    #[serde(default)]
    depth: Option<u8>,
}

#[derive(Debug, Deserialize, Default)]
struct DownloadDeyiheiFontArgs {
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    urls: Option<Vec<String>>,
    #[serde(default)]
    force: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct DownloadRemoteFontArgs {
    urls: Vec<String>,
    #[serde(alias = "cacheName")]
    cache_name: String,
    #[serde(default)]
    force: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct CacheRemoteImageArgs {
    #[serde(alias = "cacheKey")]
    cache_key: String,
    url: String,
    #[serde(default)]
    force: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct UsageRebindArgs {
    #[serde(alias = "studentId")]
    student_id: String,
    #[serde(alias = "deviceId")]
    device_id: String,
}

#[derive(Debug, Deserialize)]
struct UsageSummaryArgs {
    #[serde(alias = "studentId")]
    student_id: String,
}

#[derive(Debug, Deserialize)]
struct UsageListPendingArgs {
    #[serde(alias = "studentId")]
    student_id: String,
    #[serde(alias = "deviceId")]
    device_id: String,
    #[serde(default)]
    limit: Option<u32>,
}

#[derive(Debug, Deserialize)]
struct UsageMarkUploadedArgs {
    #[serde(default, alias = "eventIds")]
    event_ids: Vec<String>,
    #[serde(default, alias = "sessionIds")]
    session_ids: Vec<String>,
    #[serde(alias = "uploadedAt")]
    uploaded_at: i64,
}

#[derive(Debug, Deserialize)]
struct IdentityCoreFetchArgs {
    method: String,
    #[serde(default)]
    origin: Option<String>,
    path: String,
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    body: Option<Value>,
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
        "resource_share_direct_url_native" => Some(handle_resource_share_direct_url(args).await),
        "resource_share_fetch_file_payload_native" => {
            Some(handle_resource_share_fetch_payload(args).await)
        }
        "resource_share_list_dir_native" => Some(handle_resource_share_list_dir(args).await),
        "download_deyihei_font" => Some(handle_download_deyihei_font(dispatcher, args).await),
        "download_deyihei_font_payload" => {
            Some(handle_download_deyihei_font_payload(dispatcher, args).await)
        }
        "download_remote_font_payload" => {
            Some(handle_download_remote_font_payload(dispatcher, args).await)
        }
        "cache_remote_image" => Some(handle_cache_remote_image(dispatcher, args).await),
        "usage_stats_record_event" => Some(handle_usage_record_event(dispatcher, args).await),
        "usage_stats_end_session" => Some(handle_usage_end_session(dispatcher, args).await),
        "usage_stats_upsert_device_profile" => {
            Some(handle_usage_upsert_device_profile(dispatcher, args))
        }
        "usage_stats_rebind_pending_identity" => {
            Some(handle_usage_rebind_pending_identity(dispatcher, args))
        }
        "usage_stats_get_personal_summary" => {
            Some(handle_usage_get_personal_summary(dispatcher, args))
        }
        "usage_stats_list_pending_upload" => {
            Some(handle_usage_list_pending_upload(dispatcher, args))
        }
        "usage_stats_mark_uploaded" => Some(handle_usage_mark_uploaded(dispatcher, args)),
        "identity_device_status" => Some(handle_identity_device_status(dispatcher)),
        "identity_get_public_key" => Some(handle_identity_get_public_key(dispatcher)),
        "identity_revoke_current_device_local" => Some(handle_identity_revoke_local(dispatcher)),
        "identity_v2_service_base" => {
            Some(Ok(Value::String(default_v2_service_base().to_string())))
        }
        "identity_core_fetch" => Some(handle_identity_core_fetch(args).await),
        "ensure_http_bridge" => Some(Ok(json!({
            "enabled": true,
            "healthy": true,
            "respawned": false,
            "addr": "minihbut-app://localhost/bridge",
            "status": "in-memory-scheme-bridge",
        }))),
        "bridge_session_token" => Some(Ok(Value::String(
            dispatcher.bridge_session_token().unwrap_or_default(),
        ))),
        "exit_app" => {
            let _ = dispatcher
                .context()
                .ports()
                .host
                .emit_event("app:exit", "{}");
            Some(Ok(Value::Null))
        }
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

fn normalize_resource_share_path(path: &str) -> String {
    let replaced = path.replace('\\', "/");
    let mut normalized = replaced.trim().to_string();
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
    if normalized.is_empty() {
        "/".to_string()
    } else {
        normalized
    }
}

fn encode_resource_share_path(path: &str) -> String {
    normalize_resource_share_path(path)
        .split('/')
        .map(urlencoding::encode)
        .collect::<Vec<_>>()
        .join("/")
}

fn validate_resource_share_request(
    endpoint: &str,
    username: &str,
    password: &str,
) -> Result<String, DispatchError> {
    let cleaned = endpoint.trim().trim_end_matches('/').to_string();
    if cleaned.is_empty() || !(cleaned.starts_with("http://") || cleaned.starts_with("https://")) {
        return Err(DispatchError::InvalidParams(
            "resource_share endpoint 非法或为空".to_string(),
        ));
    }
    if username.trim().is_empty() || password.trim().is_empty() {
        return Err(DispatchError::InvalidParams(
            "resource_share 缺少账号或密码".to_string(),
        ));
    }
    Ok(cleaned)
}

fn build_resource_share_auth(username: &str, password: &str) -> String {
    format!(
        "Basic {}",
        general_purpose::STANDARD.encode(format!("{username}:{password}").as_bytes())
    )
}

async fn handle_resource_share_direct_url(args: Value) -> Result<Value, DispatchError> {
    let req: ResourceShareNativeArgs = parse_wrapped_args(args, &["req"], "资源分享直链")?;
    let endpoint = validate_resource_share_request(&req.endpoint, &req.username, &req.password)?;
    let encoded_path = encode_resource_share_path(&req.path);
    let remote_url = format!("{endpoint}/dav{encoded_path}");
    let auth = build_resource_share_auth(&req.username, &req.password);

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(25))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| DispatchError::RuntimeError(format!("创建资源直链客户端失败: {e}")))?;

    let head_resp = client
        .head(&remote_url)
        .header("Authorization", auth.clone())
        .send()
        .await
        .map_err(|e| DispatchError::RuntimeError(format!("资源直链 HEAD 请求失败: {e}")))?;

    let mut direct_url = String::new();
    let mut need_auth = false;
    let mut status_code = head_resp.status().as_u16();

    if let Some(loc) = head_resp
        .headers()
        .get("location")
        .and_then(|v| v.to_str().ok())
    {
        direct_url = loc.to_string();
    }

    if direct_url.is_empty() {
        let mut probe_error: Option<String> = None;
        match client
            .get(&remote_url)
            .header("Authorization", auth)
            .header("Range", "bytes=0-0")
            .send()
            .await
        {
            Ok(get_resp) => {
                status_code = get_resp.status().as_u16();
                if let Some(loc) = get_resp
                    .headers()
                    .get("location")
                    .and_then(|v| v.to_str().ok())
                {
                    direct_url = loc.to_string();
                } else if get_resp.status().is_success() {
                    need_auth = true;
                    direct_url = remote_url.clone();
                }
            }
            Err(e) => probe_error = Some(e.to_string()),
        }

        if direct_url.is_empty() && head_resp.status().is_success() {
            status_code = head_resp.status().as_u16();
            need_auth = true;
            direct_url = remote_url;
        }
        if direct_url.is_empty() {
            if let Some(e) = probe_error {
                return Err(DispatchError::RuntimeError(format!(
                    "资源直链 GET 探测失败: {e}"
                )));
            }
            return Err(DispatchError::RuntimeError("未获取到可用直链".to_string()));
        }
    }

    Ok(json!({
        "url": direct_url,
        "status": status_code,
        "needAuth": need_auth,
    }))
}

async fn handle_resource_share_fetch_payload(args: Value) -> Result<Value, DispatchError> {
    let req: ResourceShareFetchPayloadArgs =
        parse_wrapped_args(args, &["req"], "资源分享下载载荷")?;
    let endpoint = validate_resource_share_request(&req.endpoint, &req.username, &req.password)?;
    let encoded_path = encode_resource_share_path(&req.path);
    let remote_url = format!("{endpoint}/dav{encoded_path}");
    let auth = build_resource_share_auth(&req.username, &req.password);

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| DispatchError::RuntimeError(format!("创建资源下载客户端失败: {e}")))?;

    let response = client
        .get(&remote_url)
        .header("Authorization", auth)
        .send()
        .await
        .map_err(|e| DispatchError::RuntimeError(format!("资源下载请求失败: {e}")))?;

    let status = response.status().as_u16();
    if !(status == 200 || status == 206) {
        return Err(DispatchError::RuntimeError(format!(
            "资源下载失败 HTTP {status}"
        )));
    }
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    let bytes = response
        .bytes()
        .await
        .map_err(|e| DispatchError::RuntimeError(format!("读取资源字节失败: {e}")))?;
    if let Some(limit) = req.max_bytes {
        if bytes.len() > limit {
            return Err(DispatchError::RuntimeError(format!(
                "资源体积超过上限: {} bytes > {} bytes",
                bytes.len(),
                limit
            )));
        }
    }
    Ok(json!({
        "status": status,
        "contentType": content_type,
        "size": bytes.len(),
        "base64": general_purpose::STANDARD.encode(bytes),
    }))
}

async fn handle_resource_share_list_dir(args: Value) -> Result<Value, DispatchError> {
    let req: ResourceShareListDirArgs = parse_wrapped_args(args, &["req"], "资源分享列目录")?;
    let endpoint = validate_resource_share_request(&req.endpoint, &req.username, &req.password)?;
    let encoded_path = encode_resource_share_path(&req.path);
    let remote_url = format!("{endpoint}/dav{encoded_path}");
    let auth = build_resource_share_auth(&req.username, &req.password);
    let depth = req.depth.unwrap_or(1).to_string();

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|e| DispatchError::RuntimeError(format!("创建目录客户端失败: {e}")))?;

    let method = reqwest::Method::from_bytes(b"PROPFIND")
        .map_err(|e| DispatchError::RuntimeError(format!("构造 PROPFIND 方法失败: {e}")))?;
    let body = r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:allprop/></d:propfind>"#;

    let mut last_error = String::new();
    for with_body in [true, false] {
        let mut builder = client
            .request(method.clone(), &remote_url)
            .header("Authorization", auth.clone())
            .header("Depth", depth.clone())
            .header("Accept", "application/xml,text/xml;q=0.9,*/*;q=0.8");
        if with_body {
            builder = builder
                .header("Content-Type", "application/xml; charset=utf-8")
                .body(body.to_string());
        }
        match builder.send().await {
            Ok(response) => {
                let status = response.status().as_u16();
                let text = response
                    .text()
                    .await
                    .map_err(|e| DispatchError::RuntimeError(format!("读取目录响应失败: {e}")))?;
                if status == 207 || (200..300).contains(&status) {
                    return Ok(json!({ "status": status, "xml": text }));
                }
                let snippet: String = text.chars().take(240).collect();
                last_error = format!("PROPFIND 失败 HTTP {status}: {snippet}");
            }
            Err(e) => last_error = format!("PROPFIND 请求失败: {e}"),
        }
    }
    Err(DispatchError::RuntimeError(if last_error.is_empty() {
        "PROPFIND 失败：未知错误".to_string()
    } else {
        last_error
    }))
}

async fn download_deyihei_font_file(
    dispatcher: &CoreDispatcher,
    parsed: &DownloadDeyiheiFontArgs,
) -> Result<String, DispatchError> {
    let force = parsed.force.unwrap_or(false);
    let cache_dir = dispatcher
        .context()
        .ports()
        .paths
        .app_cache_dir()
        .map_err(DispatchError::RuntimeError)?
        .join("fonts");
    tokio::fs::create_dir_all(&cache_dir)
        .await
        .map_err(|e| DispatchError::RuntimeError(format!("创建字体缓存目录失败: {e}")))?;

    let font_path = cache_dir.join("SmileySans-Oblique.ttf");
    if !force {
        if let Ok(meta) = tokio::fs::metadata(&font_path).await {
            if meta.len() > 50_000 {
                return Ok(font_path.to_string_lossy().to_string());
            }
        }
    }

    let mut candidates = Vec::new();
    if let Some(ref primary) = parsed.url {
        if !primary.trim().is_empty() {
            candidates.push(primary.trim().to_string());
        }
    }
    if let Some(ref extra) = parsed.urls {
        for item in extra {
            if !item.trim().is_empty() {
                candidates.push(item.trim().to_string());
            }
        }
    }
    candidates.push(
        "https://raw.gitcode.com/superdaobo/mini-hbut-config/blobs/c297dc6928402fc0c73cec17ea7518d3731f7022/SmileySans-Oblique.ttf".to_string(),
    );
    candidates.sort();
    candidates.dedup();

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| DispatchError::RuntimeError(format!("创建字体下载客户端失败: {e}")))?;

    let mut last_error = "字体下载失败".to_string();
    for candidate in candidates {
        for _ in 0..2 {
            let response = match client
                .get(&candidate)
                .header(
                    reqwest::header::USER_AGENT,
                    "Mini-HBUT/1.0 (font-downloader; +https://github.com/superdaobo/mini-hbut)",
                )
                .header(
                    reqwest::header::ACCEPT,
                    "font/ttf,application/octet-stream,*/*",
                )
                .send()
                .await
            {
                Ok(resp) => resp,
                Err(e) => {
                    last_error = format!("request failed: {candidate} ({e})");
                    continue;
                }
            };
            if !response.status().is_success() {
                last_error = format!("non-success status: {candidate} ({})", response.status());
                continue;
            }
            let bytes = match response.bytes().await {
                Ok(data) => data,
                Err(e) => {
                    last_error = format!("read bytes failed: {candidate} ({e})");
                    continue;
                }
            };
            if bytes.len() < 50_000 {
                last_error = format!(
                    "downloaded file too small: {candidate} ({} bytes)",
                    bytes.len()
                );
                continue;
            }
            tokio::fs::write(&font_path, &bytes)
                .await
                .map_err(|e| DispatchError::RuntimeError(format!("写入字体缓存失败: {e}")))?;
            return Ok(font_path.to_string_lossy().to_string());
        }
    }
    Err(DispatchError::RuntimeError(last_error))
}

async fn handle_download_deyihei_font(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: DownloadDeyiheiFontArgs = parse_args(args, "下载得意黑字体")?;
    let path = download_deyihei_font_file(dispatcher, &parsed).await?;
    Ok(Value::String(path))
}

async fn handle_download_deyihei_font_payload(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: DownloadDeyiheiFontArgs = parse_args(args, "下载得意黑字体载荷")?;
    let path = download_deyihei_font_file(dispatcher, &parsed).await?;
    let bytes = tokio::fs::read(&path)
        .await
        .map_err(|e| DispatchError::RuntimeError(format!("读取字体缓存失败: {e}")))?;
    Ok(json!({
        "path": path,
        "base64": general_purpose::STANDARD.encode(bytes),
    }))
}

async fn handle_download_remote_font_payload(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: DownloadRemoteFontArgs = parse_args(args, "下载远程字体")?;
    let force = parsed.force.unwrap_or(false);
    let cache_dir = dispatcher
        .context()
        .ports()
        .paths
        .app_cache_dir()
        .map_err(DispatchError::RuntimeError)?
        .join("fonts");
    tokio::fs::create_dir_all(&cache_dir)
        .await
        .map_err(|e| DispatchError::RuntimeError(format!("创建字体缓存目录失败: {e}")))?;

    let safe_name: String = parsed
        .cache_name
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_' || *c == '.')
        .collect();
    if safe_name.is_empty() {
        return Err(DispatchError::InvalidParams("cache_name 无效".to_string()));
    }
    let font_path = cache_dir.join(&safe_name);
    if !force {
        if let Ok(meta) = tokio::fs::metadata(&font_path).await {
            if meta.len() > 10_000 {
                let bytes = tokio::fs::read(&font_path)
                    .await
                    .map_err(|e| DispatchError::RuntimeError(format!("读取字体缓存失败: {e}")))?;
                return Ok(json!({
                    "path": font_path.to_string_lossy().to_string(),
                    "base64": general_purpose::STANDARD.encode(bytes),
                }));
            }
        }
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| DispatchError::RuntimeError(format!("创建字体下载客户端失败: {e}")))?;
    let mut last_error = "远程字体下载失败".to_string();
    for candidate in &parsed.urls {
        let trimmed = candidate.trim();
        if trimmed.is_empty() {
            continue;
        }
        for _ in 0..2 {
            let response = match client
                .get(trimmed)
                .header(
                    reqwest::header::USER_AGENT,
                    "Mini-HBUT/1.0 (font-downloader; +https://github.com/superdaobo/mini-hbut)",
                )
                .header(
                    reqwest::header::ACCEPT,
                    "font/woff2,font/woff,font/ttf,application/octet-stream,*/*",
                )
                .send()
                .await
            {
                Ok(resp) => resp,
                Err(e) => {
                    last_error = format!("request failed: {trimmed} ({e})");
                    continue;
                }
            };
            if !response.status().is_success() {
                last_error = format!("non-success status: {trimmed} ({})", response.status());
                continue;
            }
            let bytes = match response.bytes().await {
                Ok(data) => data,
                Err(e) => {
                    last_error = format!("read bytes failed: {trimmed} ({e})");
                    continue;
                }
            };
            if bytes.len() < 10_000 {
                last_error = format!(
                    "downloaded file too small: {trimmed} ({} bytes)",
                    bytes.len()
                );
                continue;
            }
            tokio::fs::write(&font_path, &bytes)
                .await
                .map_err(|e| DispatchError::RuntimeError(format!("写入字体缓存失败: {e}")))?;
            return Ok(json!({
                "path": font_path.to_string_lossy().to_string(),
                "base64": general_purpose::STANDARD.encode(&bytes),
            }));
        }
    }
    Err(DispatchError::RuntimeError(last_error))
}

fn sanitize_cache_key(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    let trimmed = out.trim_matches('_');
    if trimmed.is_empty() {
        "asset".to_string()
    } else {
        trimmed.to_string()
    }
}

fn infer_image_extension(url: &str) -> &'static str {
    let lower = url.to_ascii_lowercase();
    if lower.contains(".png") {
        ".png"
    } else if lower.contains(".webp") {
        ".webp"
    } else {
        ".jpg"
    }
}

async fn handle_cache_remote_image(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: CacheRemoteImageArgs = parse_args(args, "缓存远程图片")?;
    let url = require_non_empty(&parsed.url, "url")?;
    let cache_dir = dispatcher
        .context()
        .ports()
        .paths
        .app_cache_dir()
        .map_err(DispatchError::RuntimeError)?
        .join("maps");
    tokio::fs::create_dir_all(&cache_dir)
        .await
        .map_err(|e| DispatchError::RuntimeError(format!("创建图片缓存目录失败: {e}")))?;

    let key = sanitize_cache_key(&parsed.cache_key);
    let ext = infer_image_extension(url);
    let file_path = cache_dir.join(format!("{key}{ext}"));
    let force = parsed.force.unwrap_or(false);
    if !force {
        if let Ok(meta) = tokio::fs::metadata(&file_path).await {
            if meta.len() > 1_024 {
                return Ok(json!({
                    "path": file_path.to_string_lossy().to_string(),
                    "from_cache": true,
                    "updated_at": Local::now().to_rfc3339(),
                    "size": meta.len(),
                }));
            }
        }
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .connect_timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| DispatchError::RuntimeError(format!("创建图片下载客户端失败: {e}")))?;
    let response = client
        .get(url)
        .header(
            reqwest::header::USER_AGENT,
            "Mini-HBUT/1.0 (map-cache; +https://github.com/superdaobo/mini-hbut)",
        )
        .send()
        .await
        .map_err(|e| DispatchError::RuntimeError(format!("下载图片失败: {e}")))?;
    if !response.status().is_success() {
        return Err(DispatchError::RuntimeError(format!(
            "下载图片失败: HTTP {}",
            response.status()
        )));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|e| DispatchError::RuntimeError(format!("读取图片字节失败: {e}")))?;
    if bytes.len() < 1_024 {
        return Err(DispatchError::RuntimeError(format!(
            "下载图片体积过小: {} bytes",
            bytes.len()
        )));
    }
    tokio::fs::write(&file_path, &bytes)
        .await
        .map_err(|e| DispatchError::RuntimeError(format!("写入图片缓存失败: {e}")))?;
    Ok(json!({
        "path": file_path.to_string_lossy().to_string(),
        "from_cache": false,
        "updated_at": Local::now().to_rfc3339(),
        "size": bytes.len() as u64,
    }))
}

async fn handle_usage_record_event(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let event: UsageEventInput = parse_wrapped_args(args, &["event"], "记录使用事件")?;
    let db_path = dispatcher.context().db_path().to_path_buf();
    tokio::task::spawn_blocking(move || {
        let conn = db::open_db_connection(&db_path).map_err(|e| e.to_string())?;
        usage_log_repo::append_event(&conn, &event).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| DispatchError::RuntimeError(e.to_string()))?
    .map_err(DispatchError::RuntimeError)?;
    Ok(Value::Bool(true))
}

async fn handle_usage_end_session(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let session: UsageSessionInput = parse_wrapped_args(args, &["session"], "结束使用会话")?;
    let db_path = dispatcher.context().db_path().to_path_buf();
    tokio::task::spawn_blocking(move || {
        let conn = db::open_db_connection(&db_path).map_err(|e| e.to_string())?;
        usage_log_repo::append_session(&conn, &session).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| DispatchError::RuntimeError(e.to_string()))?
    .map_err(DispatchError::RuntimeError)?;
    Ok(Value::Bool(true))
}

fn handle_usage_upsert_device_profile(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let profile: UsageDeviceProfileInput =
        parse_wrapped_args(args, &["profile"], "更新设备统计档案")?;
    let conn = db::open_db_connection(dispatcher.context().db_path())
        .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
    usage_log_repo::upsert_device_profile(&conn, &profile)
        .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
    Ok(Value::Bool(true))
}

fn handle_usage_rebind_pending_identity(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: UsageRebindArgs = parse_args(args, "重绑待上报统计身份")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    let did = require_non_empty(&parsed.device_id, "device_id")?;
    let conn = db::open_db_connection(dispatcher.context().db_path())
        .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
    let count = usage_log_repo::rebind_pending_identity(&conn, sid, did)
        .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
    Ok(json!(count))
}

fn handle_usage_get_personal_summary(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: UsageSummaryArgs = parse_args(args, "查询个人使用统计")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    let conn = db::open_db_connection(dispatcher.context().db_path())
        .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
    let summary = usage_log_repo::get_personal_summary(&conn, sid)
        .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
    to_json_value(summary)
}

fn handle_usage_list_pending_upload(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: UsageListPendingArgs = parse_args(args, "列出待上报统计")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    let did = require_non_empty(&parsed.device_id, "device_id")?;
    let conn = db::open_db_connection(dispatcher.context().db_path())
        .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
    let batch = usage_log_repo::list_pending_upload(&conn, sid, did, parsed.limit.unwrap_or(200))
        .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
    to_json_value(batch)
}

fn handle_usage_mark_uploaded(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: UsageMarkUploadedArgs = parse_args(args, "标记统计已上报")?;
    let conn = db::open_db_connection(dispatcher.context().db_path())
        .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
    usage_log_repo::mark_uploaded(
        &conn,
        &parsed.event_ids,
        &parsed.session_ids,
        parsed.uploaded_at,
    )
    .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
    Ok(Value::Bool(true))
}

fn handle_identity_device_status(dispatcher: &CoreDispatcher) -> Result<Value, DispatchError> {
    let store =
        DeviceKeyStore::with_secret_store(Arc::clone(&dispatcher.context().ports().secrets));
    let payload = match store.load() {
        Ok(key) => DeviceStatusPayload {
            available: true,
            has_key: key.is_some(),
            fingerprint: key.as_ref().map(DeviceKey::fingerprint),
            error: None,
        },
        Err(err) => DeviceStatusPayload {
            available: false,
            has_key: false,
            fingerprint: None,
            error: Some(err.to_string()),
        },
    };
    to_json_value(payload)
}

fn handle_identity_get_public_key(dispatcher: &CoreDispatcher) -> Result<Value, DispatchError> {
    let store =
        DeviceKeyStore::with_secret_store(Arc::clone(&dispatcher.context().ports().secrets));
    let key = store
        .create_if_missing()
        .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
    to_json_value(PublicKeyPayload {
        public_jwk: key.public_jwk(),
        fingerprint: key.fingerprint(),
        key_algorithm: "Ed25519",
    })
}

fn handle_identity_revoke_local(dispatcher: &CoreDispatcher) -> Result<Value, DispatchError> {
    let store =
        DeviceKeyStore::with_secret_store(Arc::clone(&dispatcher.context().ports().secrets));
    store
        .delete()
        .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
    Ok(Value::Null)
}

async fn handle_identity_core_fetch(args: Value) -> Result<Value, DispatchError> {
    let input: IdentityCoreFetchArgs = parse_wrapped_args(args, &["input"], "身份服务代理请求")?;
    let method = input.method.to_ascii_uppercase();
    if !matches!(method.as_str(), "GET" | "POST") {
        return Err(DispatchError::InvalidParams(
            "identity_core_fetch: 仅支持 GET/POST".to_string(),
        ));
    }
    let origin = match input.origin.as_deref() {
        Some("bff") => IDENTITY_AUTH_ORIGIN,
        _ => IDENTITY_CORE_ORIGIN,
    };
    let path = input.path.trim();
    if !path.starts_with('/') || path.contains("://") || path.contains("..") {
        return Err(DispatchError::InvalidParams(
            "identity_core_fetch: 非法路径".to_string(),
        ));
    }
    let url = format!("{origin}{path}");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| DispatchError::RuntimeError(format!("identity_core_fetch 构建失败: {e}")))?;
    let req_method = reqwest::Method::from_bytes(method.as_bytes())
        .map_err(|e| DispatchError::InvalidParams(e.to_string()))?;
    let mut req = client.request(req_method, &url);
    for (k, v) in &input.headers {
        req = req.header(k, v);
    }
    if let Some(b) = &input.body {
        req = req.json(b);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| DispatchError::RuntimeError(format!("identity_core_fetch 请求失败: {e}")))?;
    let status = resp.status().as_u16();
    let body = resp.text().await.unwrap_or_default();
    Ok(json!({ "status": status, "body": body }))
}
