//! 设置中心诊断命令：只有本地应用主视图可以读取快照或触发使用设备密钥的上传。
mod sign;
#[cfg(test)]
mod tests;
mod upload;

use mini_hbut_core::{
    identity::{device_key::DeviceKeyStore, sign_canonical::mask_student_id},
    runtime_log,
    school_verify::{
        flow::{resolve_school_verify_base, VerifyInput, SCHOOL_VERIFY_ORIGIN},
        transport::session_student_id,
    },
    AppState,
};
use serde_json::{json, Value};
use tauri::{Manager, State, Webview};
use upload::Failure;

pub(crate) fn local_shell(label: &str, url: &url::Url, debug: bool) -> bool {
    label == "main"
        && url.username().is_empty()
        && url.password().is_none()
        && ((url.port().is_none()
            && matches!(
                (url.scheme(), url.host_str()),
                ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
            ))
            || (debug
                && url.scheme() == "http"
                && matches!(url.host_str(), Some("localhost" | "127.0.0.1"))
                && url.port() == Some(5173)))
}
fn allowed(view: &Webview) -> bool {
    view.url()
        .is_ok_and(|u| local_shell(view.label(), &u, cfg!(debug_assertions)))
}
pub(crate) fn same_account(active: bool, ram: Option<&str>, db: &str) -> bool {
    // 只从 Rust 登录态和持久化学号双向确认；前端演示账号不会获得签名能力。
    active
        && db.len() == 10
        && db.bytes().all(|c| c.is_ascii_digit())
        && db != "2026000001"
        && ram.map(str::trim) == Some(db)
}
async fn current(state: &AppState) -> Option<String> {
    let sid = tokio::task::spawn_blocking(session_student_id)
        .await
        .ok()?
        .ok()?;
    let client = state.client.read().await;
    same_account(
        client.is_logged_in,
        client.user_info.as_ref().map(|u| u.student_id.as_str()),
        &sid,
    )
    .then_some(sid)
}
#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn diag_get_runtime_snapshot(
    webview: Webview,
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Value, String> {
    if !allowed(&webview) {
        return Ok(Failure::new("DIAG_FORBIDDEN", 403).json());
    }
    let sid = current(&state).await;
    let (logs, total, buffered) = runtime_log::diagnostic_snapshot(limit.unwrap_or(1000));
    let logs: Vec<_> = logs
        .iter()
        .map(runtime_log::RuntimeLogItem::diagnostic_v1)
        .collect();
    Ok(
        json!({"ok":true,"logs":logs,"stats":{"total":total,"buffered":buffered},
        "diag":{"student_id_masked":sid.as_deref().map(mask_student_id).unwrap_or_default(),"is_logged_in":sid.is_some(),
        "app_version":webview.app_handle().package_info().version.to_string(),"platform":std::env::consts::OS,
        "server_time":chrono::Utc::now().to_rfc3339()}}),
    )
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn diag_upload_diagnostic_report(
    webview: Webview,
    state: State<'_, AppState>,
    base_url: Option<String>,
    meta_json: String,
    bundle_gz_bytes: Option<Vec<u8>>,
    bundle_gz_base64: Option<String>,
    auto_verify: Option<bool>,
) -> Result<Value, String> {
    if !allowed(&webview) {
        return Ok(Failure::new("DIAG_FORBIDDEN", 403).json());
    }
    let start = std::time::Instant::now();
    let result = async {
        let sid = current(&state).await.ok_or_else(Failure::no_session)?;
        let base = upload::destination(base_url.as_deref(), cfg!(debug_assertions))?;
        let bundle = upload::Bundle::new(meta_json, bundle_gz_bytes, bundle_gz_base64)?;
        let key = tokio::task::spawn_blocking(|| DeviceKeyStore::real().create_if_missing())
            .await
            .ok()
            .and_then(Result::ok)
            .ok_or_else(|| Failure::new("DIAG_DEVICE_KEY_UNAVAILABLE", 503))?;
        let client = upload::http(&base)?;
        let check = || async { current(&state).await.as_deref() == Some(&sid) };
        let verify = || async {
            // debug 本地网关若需转发教务 Cookie，还必须有既有的本机显式开关且地址完全相同。
            if base != SCHOOL_VERIFY_ORIGIN && resolve_school_verify_base() != base {
                return Err(Failure::new("DIAG_BINDING_REQUIRED", 403));
            }
            if !check().await {
                return Err(Failure::no_session());
            }
            let input = {
                let c = state.client.read().await;
                if !same_account(
                    c.is_logged_in,
                    c.user_info.as_ref().map(|u| u.student_id.as_str()),
                    &sid,
                ) {
                    return Err(Failure::no_session());
                }
                VerifyInput {
                    student_id: sid.clone(),
                    student_name: c
                        .user_info
                        .as_ref()
                        .map(|u| u.student_name.trim().to_string())
                        .unwrap_or_default(),
                    campus_cookie: c.school_session_cookie_header(),
                }
            };
            upload::bind(&client, &base, &key, &input).await
        };
        upload::submit(
            &client,
            &base,
            &bundle,
            &key,
            &sid,
            auto_verify.unwrap_or(true),
            check,
            verify,
        )
        .await
    }
    .await;
    let error = result.as_ref().err();
    runtime_log::log_event(
        if error.is_some() { "warn" } else { "info" },
        "Diagnostics",
        "提交问题报告",
        None,
        runtime_log::LogContext {
            module: Some("diagnostics"),
            action: Some("upload_report"),
            phase: Some(if error.is_some() {
                "failure"
            } else {
                "success"
            }),
            duration_ms: Some(start.elapsed().as_millis() as u64),
            status_code: Some(error.map_or(200, |e| e.status)),
            error_code: error.map(|e| e.code),
            ..Default::default()
        },
    );
    Ok(result.unwrap_or_else(|e| e.json()))
}
