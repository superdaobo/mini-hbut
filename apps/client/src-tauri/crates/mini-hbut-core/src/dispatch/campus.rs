//! 校园生活与消息中心域非 Tauri 分发处理：天气、学校收件箱、智慧迎新、校园网认证。
//!
//! 100% 复用 `modules::{weather, school_inbox, smart_orientation, campus_network}`，
//! 学校收件箱缓存显式绑定 `CoreContext::db_path()`。

use serde::Deserialize;
use serde_json::Value;

use super::params::{parse_args, require_non_empty, to_json_value};
use super::{CoreDispatcher, DispatchError};
use crate::modules::{campus_network, school_inbox, smart_orientation, weather};

/// 校园生活与消息域命令清单（与下方 `dispatch` 分支严格 1:1 对应）。
pub(super) const COMMANDS: &[&str] = &[
    "fetch_weather",
    "school_inbox_fetch",
    "school_inbox_detail_fetch",
    "school_inbox_mark_read",
    "smart_orientation_list_panels",
    "smart_orientation_list_messages",
    "smart_orientation_profile_blocks",
    "campus_network_probe",
    "campus_network_login",
    "campus_network_logout",
];

#[derive(Debug, Deserialize, Default)]
struct SchoolInboxFetchArgs {
    #[serde(default, alias = "loginMode")]
    login_mode: Option<String>,
    #[serde(default)]
    force: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct SchoolInboxDetailArgs {
    #[serde(default, alias = "loginMode")]
    login_mode: Option<String>,
    #[serde(alias = "itemId")]
    item_id: String,
    #[serde(default)]
    fallback: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct SchoolInboxMarkReadArgs {
    #[serde(default, alias = "loginMode")]
    login_mode: Option<String>,
    #[serde(alias = "itemId")]
    item_id: String,
}

#[derive(Debug, Deserialize, Default)]
struct CampusNetworkProbeArgs {
    #[serde(default, alias = "gatewayOverride")]
    gateway_override: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CampusNetworkLoginArgs {
    #[serde(alias = "studentId")]
    student_id: String,
    password: String,
    carrier: campus_network::CampusCarrier,
    #[serde(default, alias = "gatewayOverride")]
    gateway_override: Option<String>,
    #[serde(default, alias = "queryString")]
    query_string: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CampusNetworkLogoutArgs {
    #[serde(alias = "studentId")]
    student_id: String,
    carrier: campus_network::CampusCarrier,
    #[serde(default, alias = "gatewayOverride")]
    gateway_override: Option<String>,
    #[serde(default, alias = "clientIp")]
    client_ip: Option<String>,
}

/// 分发校园生活与消息域命令；未命中返回 `None`。
pub(super) async fn dispatch(
    dispatcher: &CoreDispatcher,
    command: &str,
    args: Value,
) -> Option<Result<Value, DispatchError>> {
    match command {
        "fetch_weather" => Some(handle_fetch_weather().await),
        "school_inbox_fetch" => Some(handle_school_inbox_fetch(dispatcher, args).await),
        "school_inbox_detail_fetch" => {
            Some(handle_school_inbox_detail_fetch(dispatcher, args).await)
        }
        "school_inbox_mark_read" => Some(handle_school_inbox_mark_read(dispatcher, args).await),
        "smart_orientation_list_panels" => Some(handle_smart_orientation_panels(dispatcher).await),
        "smart_orientation_list_messages" => {
            Some(handle_smart_orientation_messages(dispatcher).await)
        }
        "smart_orientation_profile_blocks" => {
            Some(handle_smart_orientation_profile_blocks(dispatcher).await)
        }
        "campus_network_probe" => Some(handle_campus_network_probe(args).await),
        "campus_network_login" => Some(handle_campus_network_login(args).await),
        "campus_network_logout" => Some(handle_campus_network_logout(args).await),
        _ => None,
    }
}

async fn handle_fetch_weather() -> Result<Value, DispatchError> {
    let data = weather::fetch_weather()
        .await
        .map_err(DispatchError::RuntimeError)?;
    to_json_value(data)
}

async fn handle_school_inbox_fetch(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: SchoolInboxFetchArgs = parse_args(args, "拉取学校消息中心")?;
    let mode = parsed.login_mode.unwrap_or_default();
    let force = parsed.force.unwrap_or(false);
    let db_path = dispatcher.context().db_path().to_string_lossy().to_string();
    let mut client = dispatcher.client().write().await;
    let resp = school_inbox::fetch_school_inbox_at(&mut client, &db_path, &mode, force)
        .await
        .map_err(DispatchError::RuntimeError)?;
    to_json_value(resp)
}

async fn handle_school_inbox_detail_fetch(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: SchoolInboxDetailArgs = parse_args(args, "拉取学校消息详情")?;
    let item_id = require_non_empty(&parsed.item_id, "item_id")?;
    let mode = parsed.login_mode.unwrap_or_default();
    let fallback_item = parsed
        .fallback
        .and_then(|v| serde_json::from_value::<school_inbox::SchoolInboxItem>(v).ok());
    let db_path = dispatcher.context().db_path().to_string_lossy().to_string();
    let mut client = dispatcher.client().write().await;
    let resp = school_inbox::fetch_school_inbox_detail_at(
        &mut client,
        &db_path,
        &mode,
        item_id,
        fallback_item,
    )
    .await
    .map_err(DispatchError::RuntimeError)?;
    to_json_value(resp)
}

async fn handle_school_inbox_mark_read(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: SchoolInboxMarkReadArgs = parse_args(args, "标记学校消息已读")?;
    let item_id = require_non_empty(&parsed.item_id, "item_id")?;
    let mode = parsed.login_mode.unwrap_or_default();
    let mut client = dispatcher.client().write().await;
    let resp = school_inbox::mark_school_inbox_read(&mut client, &mode, item_id)
        .await
        .map_err(DispatchError::RuntimeError)?;
    to_json_value(resp)
}

async fn handle_smart_orientation_panels(
    dispatcher: &CoreDispatcher,
) -> Result<Value, DispatchError> {
    let mut client = dispatcher.client().write().await;
    let resp = smart_orientation::list_panels(&mut client)
        .await
        .map_err(DispatchError::RuntimeError)?;
    to_json_value(resp)
}

async fn handle_smart_orientation_messages(
    dispatcher: &CoreDispatcher,
) -> Result<Value, DispatchError> {
    let mut client = dispatcher.client().write().await;
    let resp = smart_orientation::list_messages(&mut client)
        .await
        .map_err(DispatchError::RuntimeError)?;
    to_json_value(resp)
}

async fn handle_smart_orientation_profile_blocks(
    dispatcher: &CoreDispatcher,
) -> Result<Value, DispatchError> {
    let mut client = dispatcher.client().write().await;
    let resp = smart_orientation::profile_blocks(&mut client)
        .await
        .map_err(DispatchError::RuntimeError)?;
    to_json_value(resp)
}

async fn handle_campus_network_probe(args: Value) -> Result<Value, DispatchError> {
    let parsed: CampusNetworkProbeArgs = parse_args(args, "探测校园网状态")?;
    let resp = campus_network::probe_network(parsed.gateway_override.as_deref())
        .await
        .map_err(DispatchError::RuntimeError)?;
    to_json_value(resp)
}

async fn handle_campus_network_login(args: Value) -> Result<Value, DispatchError> {
    let parsed: CampusNetworkLoginArgs = parse_args(args, "校园网登录")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    if parsed.password.is_empty() {
        return Err(DispatchError::InvalidParams(
            "password 不能为空".to_string(),
        ));
    }
    let resp = campus_network::login_campus_network(
        sid,
        &parsed.password,
        parsed.carrier,
        parsed.gateway_override.as_deref(),
        parsed.query_string.as_deref(),
    )
    .await;
    to_json_value(resp)
}

async fn handle_campus_network_logout(args: Value) -> Result<Value, DispatchError> {
    let parsed: CampusNetworkLogoutArgs = parse_args(args, "校园网登出")?;
    let sid = require_non_empty(&parsed.student_id, "student_id")?;
    let msg = campus_network::logout_campus_network(
        parsed.gateway_override.as_deref(),
        sid,
        parsed.carrier,
        parsed.client_ip.as_deref(),
    )
    .await
    .map_err(DispatchError::RuntimeError)?;
    Ok(Value::String(msg))
}
