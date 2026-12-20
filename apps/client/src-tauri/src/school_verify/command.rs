//! Tauri 命令 `identity_school_verify`（goal-18 T04）。
//!
//! 只做「取本机事实 → 调纯流程 → 记一行脱敏日志」：
//! - 仅允许已接入系统密钥存储的平台。实际密钥不可用时单独返回设备错误。
//! - 学号：本地登录会话（不接受前端传入）；姓名：内存里的 `user_info` 快照（只用于算哈希）；
//! - 教务 cookie：只在 Rust 侧从 cookie jar 读取，**不经过 WebView**，只发往钉死的 origin；
//! - 设备密钥：没有就按 `DeviceKeyStore::create_if_missing` 规程创建（只进 OS 保险箱，不可用即放弃）。

use tauri::State;

use crate::app_state::AppState;
use crate::identity::device_key::DeviceKeyStore;
use crate::identity::v2_signature::now_unix;

pub use mini_hbut_core::school_verify::transport::{
    allow_local_service, session_student_id, SchoolVerifyTransport,
};

use super::flow::{
    audit_message, platform_supports_device_signing, reason_for_identity_error, resolve_base,
    run_school_verify, SchoolVerifyPayload, VerifyInput, FLOW_TIMEOUT, LOCAL_BASE_ENV,
    REASON_CLIENT_TIMEOUT, REASON_DEVICE_KEY_UNAVAILABLE, REASON_NETWORK_ERROR,
};

/// 学号核验（静默、可重复调用；前端 fire-and-forget）。永远返回 `Ok(payload)`，失败也只是 `ok=false`。
#[tauri::command]
pub(crate) async fn identity_school_verify(
    state: State<'_, AppState>,
) -> Result<SchoolVerifyPayload, String> {
    if !platform_supports_device_signing(std::env::consts::OS) {
        return Ok(SchoolVerifyPayload::unsupported());
    }
    let student_id = match session_student_id() {
        Ok(sid) => sid,
        Err(err) => {
            return Ok(SchoolVerifyPayload::failed(
                reason_for_identity_error(&err),
                None,
                false,
            ))
        }
    };
    // 读锁内只拷出需要的两样东西，尽快释放（不在持锁时联网）
    let (student_name, campus_cookie) = {
        let client = state.client.read().await;
        let name = client
            .user_info
            .as_ref()
            .map(|u| u.student_name.trim().to_string())
            .unwrap_or_default();
        (name, client.school_session_cookie_header())
    };
    // keyring 是同步 blocking API（Windows CredRead 的既有经验），放 spawn_blocking
    let key = match tokio::task::spawn_blocking(|| DeviceKeyStore::real().create_if_missing()).await
    {
        Ok(Ok(key)) => key,
        Ok(Err(err)) => {
            return Ok(SchoolVerifyPayload::failed(
                reason_for_identity_error(&err),
                None,
                false,
            ))
        }
        Err(_) => {
            return Ok(SchoolVerifyPayload::failed(
                REASON_DEVICE_KEY_UNAVAILABLE,
                None,
                false,
            ))
        }
    };
    let base = resolve_base(
        allow_local_service(),
        std::env::var(LOCAL_BASE_ENV).ok().as_deref(),
    );
    let transport = match SchoolVerifyTransport::new(&base) {
        Ok(transport) => transport,
        Err(_) => {
            return Ok(SchoolVerifyPayload::failed(
                REASON_NETWORK_ERROR,
                None,
                false,
            ))
        }
    };
    let input = VerifyInput {
        student_id: student_id.clone(),
        student_name,
        campus_cookie,
    };
    let payload = match tokio::time::timeout(
        FLOW_TIMEOUT,
        run_school_verify(&transport, &key, &input, &now_unix),
    )
    .await
    {
        Ok(payload) => payload,
        // 超时时无法确知第二轮是否已发出：有 cookie 就按「可能已发送」保守报告
        Err(_) => SchoolVerifyPayload::failed(
            REASON_CLIENT_TIMEOUT,
            None,
            !input.campus_cookie.is_empty(),
        ),
    };
    log::info!("{}", audit_message(&student_id, &payload));
    Ok(payload)
}
