//! 认证、会话、多账号切换与安全凭据域非 Tauri 分发处理。
//!
//! 100% 复用 `application::{AuthService, SessionService}` 与 `credential_store::*_with_store`，
//! 显式绑定 `CoreContext::db_path()` 与 `CorePorts::secrets`，彻底脱离全局环境变量与宿主机 OS keyring。

use serde::Deserialize;
use serde_json::{json, Value};

use super::params::{map_app_error, parse_args, require_non_empty, to_json_value};
use super::{CoreDispatcher, DispatchError};
use crate::application::{AuthService, SessionService};
use crate::credential_store::{
    forget_password_with_store, load_password_with_store, save_remembered_credential_with_store,
    try_load_remembered_credential_with_store,
};
use crate::db;

/// 认证、会话与凭据域命令清单（与下方 `dispatch` 分支严格 1:1 对应）。
pub(super) const COMMANDS: &[&str] = &[
    "get_session_health",
    "get_login_page",
    "get_captcha",
    "recognize_captcha",
    "login",
    "logout",
    "restore_session",
    "restore_latest_session",
    "refresh_session",
    "checkpoint_session",
    "set_offline_user_context",
    "get_cookies",
    "has_restorable_credentials",
    "auto_relogin_from_stored",
    "list_saved_accounts",
    "switch_active_account",
    "switch_active_account_online",
    "delete_saved_account",
    "save_remembered_credential",
    "load_remembered_credential",
    "delete_remembered_credential",
    "load_session_password",
    // Phase 1 既有兼容命令（保持 mini-hbut-ohos 既有冒烟契约稳定）
    "save_saved_credential",
    "load_saved_credential",
    "clear_saved_credential",
];

#[derive(Debug, Deserialize)]
struct RecognizeCaptchaArgs {
    #[serde(alias = "imageBase64")]
    image_base64: String,
}

#[derive(Debug, Deserialize)]
struct LoginArgs {
    username: String,
    password: String,
    #[serde(default)]
    captcha: Option<String>,
    #[serde(default)]
    lt: Option<String>,
    #[serde(default)]
    execution: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RestoreSessionArgs {
    cookies: String,
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct OptionalStudentIdArgs {
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct StudentIdArgs {
    #[serde(alias = "studentId")]
    student_id: String,
}

#[derive(Debug, Deserialize)]
struct SaveCredentialArgs {
    #[serde(alias = "studentId", alias = "accountKey")]
    account_key: String,
    password: String,
}

#[derive(Debug, Deserialize)]
struct AccountKeyArgs {
    #[serde(alias = "studentId", alias = "accountKey")]
    account_key: String,
}

/// 从显式隔离 DB 与注入 `SecretStore` 解析指定学号的门户密码（绝不回退到其他账号）。
fn resolve_stored_portal_password(dispatcher: &CoreDispatcher, student_id: &str) -> Option<String> {
    let sid = student_id.trim();
    if sid.is_empty() {
        return None;
    }
    if let Ok(Some(session)) = db::get_user_session(dispatcher.context().db_path(), sid) {
        if !session.password.trim().is_empty() {
            return Some(session.password);
        }
    }
    let store = dispatcher.context().ports().secrets.as_ref();
    if let Some(pw) = load_password_with_store(store, sid) {
        if !pw.trim().is_empty() {
            return Some(pw);
        }
    }
    if let Ok(Some(pw)) = try_load_remembered_credential_with_store(store, &format!("hbut:{sid}")) {
        if !pw.trim().is_empty() {
            return Some(pw);
        }
    }
    None
}

/// 分发认证/会话/账号/凭据域命令；未命中返回 `None`。
pub(super) async fn dispatch(
    dispatcher: &CoreDispatcher,
    command: &str,
    args: Value,
) -> Option<Result<Value, DispatchError>> {
    match command {
        "get_session_health" => {
            let service = SessionService::new(dispatcher.app_context());
            Some(Ok(service.health().await))
        }

        "get_login_page" => Some(handle_get_login_page(dispatcher).await),
        "get_captcha" => Some(handle_get_captcha(dispatcher).await),
        "recognize_captcha" => Some(handle_recognize_captcha(dispatcher, args).await),
        "login" => Some(handle_login(dispatcher, args).await),
        "logout" => Some(handle_logout(dispatcher).await),
        "restore_session" => Some(handle_restore_session(dispatcher, args).await),
        "restore_latest_session" => Some(handle_restore_latest_session(dispatcher, args).await),
        "refresh_session" => Some(handle_refresh_session(dispatcher).await),
        "checkpoint_session" => Some(handle_checkpoint_session(dispatcher, args).await),
        "set_offline_user_context" => Some(handle_set_offline_user_context(dispatcher, args).await),
        "get_cookies" => Some(handle_get_cookies(dispatcher, args).await),
        "has_restorable_credentials" => {
            Some(handle_has_restorable_credentials(dispatcher, args).await)
        }
        "auto_relogin_from_stored" => Some(handle_auto_relogin_from_stored(dispatcher, args).await),

        "list_saved_accounts" => Some(handle_list_saved_accounts(dispatcher).await),
        "switch_active_account" => Some(handle_switch_active_account(dispatcher, args).await),
        "switch_active_account_online" => {
            Some(handle_switch_active_account_online(dispatcher, args).await)
        }
        "delete_saved_account" => Some(handle_delete_saved_account(dispatcher, args).await),

        "save_remembered_credential" => {
            Some(handle_save_remembered_credential(dispatcher, args, false))
        }
        "load_remembered_credential" => {
            Some(handle_load_remembered_credential(dispatcher, args, false))
        }
        "delete_remembered_credential" => {
            Some(handle_delete_remembered_credential(dispatcher, args, false))
        }
        "load_session_password" => Some(handle_load_session_password(dispatcher, args)),

        // Phase 1 既有兼容命令：返回 `{ saved } / { found, password } / { cleared }`
        "save_saved_credential" => Some(handle_save_remembered_credential(dispatcher, args, true)),
        "load_saved_credential" => Some(handle_load_remembered_credential(dispatcher, args, true)),
        "clear_saved_credential" => {
            Some(handle_delete_remembered_credential(dispatcher, args, true))
        }

        _ => None,
    }
}

async fn handle_get_login_page(dispatcher: &CoreDispatcher) -> Result<Value, DispatchError> {
    let mut client = dispatcher.client().write().await;
    let info = client
        .get_login_page()
        .await
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    to_json_value(info)
}

async fn handle_get_captcha(dispatcher: &CoreDispatcher) -> Result<Value, DispatchError> {
    let client = dispatcher.client().write().await;
    let image = client
        .get_captcha()
        .await
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    Ok(Value::String(image))
}

async fn handle_recognize_captcha(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: RecognizeCaptchaArgs = parse_args(args, "识别验证码")?;
    let image_base64 = require_non_empty(&parsed.image_base64, "image_base64")?;
    let mut client = dispatcher.client().write().await;
    let text = client
        .recognize_captcha_base64(image_base64)
        .await
        .map_err(|err| DispatchError::RuntimeError(format!("OCR recognize failed: {err}")))?;
    Ok(Value::String(text))
}

async fn handle_login(dispatcher: &CoreDispatcher, args: Value) -> Result<Value, DispatchError> {
    let parsed: LoginArgs = parse_args(args, "登录")?;
    let username = require_non_empty(&parsed.username, "username")?;
    if parsed.password.is_empty() {
        return Err(DispatchError::InvalidParams(
            "password 不能为空".to_string(),
        ));
    }
    let service = AuthService::new(dispatcher.app_context());
    let user_info = service
        .login(
            username,
            &parsed.password,
            parsed.captcha,
            parsed.lt,
            parsed.execution,
        )
        .await
        .map_err(map_app_error)?;
    to_json_value(user_info)
}

async fn handle_logout(dispatcher: &CoreDispatcher) -> Result<Value, DispatchError> {
    let service = AuthService::new(dispatcher.app_context());
    service.logout().await.map_err(map_app_error)?;
    Ok(Value::Null)
}

async fn handle_restore_session(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: RestoreSessionArgs = parse_args(args, "恢复会话")?;
    let cookies = require_non_empty(&parsed.cookies, "cookies")?;
    let service = AuthService::new(dispatcher.app_context());
    let info = service
        .restore_for_target(Some(cookies), parsed.student_id.as_deref())
        .await
        .map_err(map_app_error)?;
    to_json_value(info)
}

async fn handle_restore_latest_session(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: OptionalStudentIdArgs = parse_args(args, "恢复最近会话")?;
    let service = AuthService::new(dispatcher.app_context());
    let info = service
        .restore_for_target(None, parsed.student_id.as_deref())
        .await
        .map_err(map_app_error)?;
    to_json_value(info)
}

async fn handle_refresh_session(dispatcher: &CoreDispatcher) -> Result<Value, DispatchError> {
    let service = AuthService::new(dispatcher.app_context());
    let info = service.refresh_session().await.map_err(map_app_error)?;
    to_json_value(info)
}

async fn handle_checkpoint_session(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: StudentIdArgs = parse_args(args, "固化本地会话")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?.to_string();
    let service = AuthService::new(dispatcher.app_context());
    let ok = service
        .checkpoint_session(sid)
        .await
        .map_err(map_app_error)?;
    Ok(Value::Bool(ok))
}

async fn handle_set_offline_user_context(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: StudentIdArgs = parse_args(args, "设置离线用户上下文")?;
    let sid = parsed.student_id.trim().to_string();
    if !sid.is_empty() {
        let mut client = dispatcher.client().write().await;
        client.set_offline_user_context(&sid);
    }
    Ok(Value::Null)
}

async fn handle_get_cookies(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: OptionalStudentIdArgs = parse_args(args, "读取会话 Cookie")?;
    let client = dispatcher.client().read().await;
    let cookies = match parsed.student_id {
        Some(id) => client
            .cookies_for_account(&id)
            .ok_or_else(|| DispatchError::RuntimeError("当前登录会话不可用".to_string()))?,
        None => client.get_cookies(),
    };
    Ok(Value::String(cookies))
}

async fn handle_has_restorable_credentials(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: StudentIdArgs = parse_args(args, "检查可恢复凭据")?;
    Ok(Value::Bool(
        resolve_stored_portal_password(dispatcher, &parsed.student_id).is_some(),
    ))
}

async fn handle_auto_relogin_from_stored(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: StudentIdArgs = parse_args(args, "自动重登")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    let password = resolve_stored_portal_password(dispatcher, sid).ok_or_else(|| {
        DispatchError::RuntimeError("本地未找到可用的门户密码，无法自动重登".to_string())
    })?;
    let service = AuthService::new(dispatcher.app_context());
    let info = service
        .login(sid, &password, None, None, None)
        .await
        .map_err(map_app_error)?;
    to_json_value(info)
}

async fn handle_list_saved_accounts(dispatcher: &CoreDispatcher) -> Result<Value, DispatchError> {
    let service = AuthService::new(dispatcher.app_context());
    let accounts = service.list_saved_accounts().await.map_err(map_app_error)?;
    to_json_value(accounts)
}

async fn handle_switch_active_account(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: StudentIdArgs = parse_args(args, "切换账号")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    let service = AuthService::new(dispatcher.app_context());
    let info = service
        .switch_active_account(sid)
        .await
        .map_err(map_app_error)?;
    to_json_value(info)
}

async fn handle_switch_active_account_online(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: StudentIdArgs = parse_args(args, "在线切换账号")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    let service = AuthService::new(dispatcher.app_context());
    let result = service
        .switch_active_account_online(sid)
        .await
        .map_err(map_app_error)?;
    to_json_value(result)
}

async fn handle_delete_saved_account(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: StudentIdArgs = parse_args(args, "删除已保存账号")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    let service = AuthService::new(dispatcher.app_context());
    service
        .delete_saved_account(sid)
        .await
        .map_err(map_app_error)?;
    Ok(Value::Null)
}

fn handle_save_remembered_credential(
    dispatcher: &CoreDispatcher,
    args: Value,
    legacy_envelope: bool,
) -> Result<Value, DispatchError> {
    let parsed: SaveCredentialArgs = parse_args(args, "保存凭据")?;
    let account_key = require_non_empty(&parsed.account_key, "account_key")?;
    if legacy_envelope && parsed.password.is_empty() {
        return Err(DispatchError::InvalidParams(
            "account_key 和 password 不能为空".to_string(),
        ));
    }
    save_remembered_credential_with_store(
        dispatcher.context().ports().secrets.as_ref(),
        account_key,
        &parsed.password,
    )
    .map_err(DispatchError::RuntimeError)?;
    if legacy_envelope {
        Ok(json!({ "saved": true }))
    } else {
        Ok(Value::Null)
    }
}

fn handle_load_remembered_credential(
    dispatcher: &CoreDispatcher,
    args: Value,
    legacy_envelope: bool,
) -> Result<Value, DispatchError> {
    let parsed: AccountKeyArgs = parse_args(args, "读取凭据")?;
    let account_key = require_non_empty(&parsed.account_key, "account_key")?;
    let secret = try_load_remembered_credential_with_store(
        dispatcher.context().ports().secrets.as_ref(),
        account_key,
    )
    .map_err(DispatchError::RuntimeError)?;
    if legacy_envelope {
        Ok(json!({
            "found": secret.is_some(),
            "password": secret,
        }))
    } else {
        to_json_value(secret)
    }
}

fn handle_delete_remembered_credential(
    dispatcher: &CoreDispatcher,
    args: Value,
    legacy_envelope: bool,
) -> Result<Value, DispatchError> {
    let parsed: AccountKeyArgs = parse_args(args, "清理凭据")?;
    let account_key = require_non_empty(&parsed.account_key, "account_key")?;
    forget_password_with_store(dispatcher.context().ports().secrets.as_ref(), account_key)
        .map_err(DispatchError::RuntimeError)?;
    if legacy_envelope {
        Ok(json!({ "cleared": true }))
    } else {
        Ok(Value::Null)
    }
}

fn handle_load_session_password(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: StudentIdArgs = parse_args(args, "读取会话密码")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    let secret = load_password_with_store(dispatcher.context().ports().secrets.as_ref(), sid);
    to_json_value(secret)
}
