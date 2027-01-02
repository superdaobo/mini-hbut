//! Tauri 命令 `identity_school_verify`（goal-18 T04）。
//!
//! 只做「取本机事实 → 调纯流程 → 记一行脱敏日志」：
//! - 仅允许已接入系统密钥存储的平台。实际密钥不可用时单独返回设备错误。
//! - 学号取自本地登录会话，前端的预期账号只用于拒绝换号竞态；姓名仅用于算哈希；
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

fn matches_owner(expected: &str, stored: &str, active: bool, ram: Option<&str>) -> bool {
    expected == stored && crate::diagnostics::same_account(active, ram, stored)
}

#[test]
fn manual_verification_rejects_mixed_sessions() {
    let a = "0000000001";
    let b = "0000000002";
    assert!(matches_owner(a, a, true, Some(a)));
    assert!(!matches_owner(a, b, true, Some(b)));
    assert!(!matches_owner(a, a, true, Some(b)));
    assert!(!matches_owner(a, a, false, Some(a)));
    assert!(!matches_owner(a, a, true, None));
}

/// 手动核验需比对发起账号。旧的后台调用没有该参数，仍沿用本地会话。
#[tauri::command]
pub(crate) async fn identity_school_verify(
    state: State<'_, AppState>,
    expected_account: Option<String>,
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
        // 同一读锁内检查会话并取凭据，避免将旧账号学号与新账号的登录状态组合。
        if let Some(expected) = expected_account.as_deref() {
            let ram = client
                .user_info
                .as_ref()
                .filter(|user| !user.role.is_teacher())
                .map(|user| user.student_id.as_str());
            if !matches_owner(expected, &student_id, client.is_logged_in, ram) {
                return Ok(SchoolVerifyPayload::failed("account_changed", None, false));
            }
        }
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
