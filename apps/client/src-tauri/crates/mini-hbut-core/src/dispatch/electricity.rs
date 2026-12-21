//! 电费余额、用电趋势、一码通余额/流水与校园码域非 Tauri 分发处理。
//!
//! 100% 复用 `application::electricity::ElectricityReadService`、`modules::one_code`
//! 与 `HbutClient` 既有一码通接口，缓存路径显式绑定 `CoreContext::db_path()`。

use chrono::Local;
use serde::Deserialize;
use serde_json::{json, Value};

use super::params::{map_app_error, parse_args, to_json_value, unwrap_object_arg};
use super::{CoreDispatcher, DispatchError};
use crate::application::electricity::{persist_tokens_at, ElectricityReadService};
use crate::http_client::CampusCodeCommandError;
use crate::modules::one_code;
use crate::{attach_sync_time, db};

/// 电费与一码通域命令清单（与下方 `dispatch` 分支严格 1:1 对应）。
pub(super) const COMMANDS: &[&str] = &[
    "electricity_query_account",
    "refresh_electricity_token",
    "electricity_usage_stats",
    "hbut_one_code_token",
    "one_code_app_open_prepare",
    "fetch_transaction_history",
    "fetch_balance_trade_list",
    "fetch_trade_list_config",
    "campus_code_fetch_config",
    "campus_code_fetch_qrcode",
    "campus_code_fetch_order_status",
];

#[derive(Debug, Deserialize)]
struct ElectricityQueryAccountArgs {
    #[serde(default)]
    payload: Value,
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct ElectricityUsageStatsArgs {
    #[serde(default, alias = "roomPath")]
    room_path: Option<Vec<String>>,
    #[serde(default, alias = "roomVerify")]
    room_verify: Option<String>,
    #[serde(default, alias = "roomVerifyAlt")]
    room_verify_alt: Option<String>,
    #[serde(default, alias = "roomLabel")]
    room_label: Option<String>,
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
    #[serde(default, alias = "updateBinding")]
    update_binding: Option<bool>,
    #[serde(default, alias = "localSnapshot")]
    local_snapshot: Option<bool>,
}

#[derive(Debug, Deserialize, Default)]
struct OneCodeAppOpenArgs {
    #[serde(default, alias = "appCode")]
    app_code: Option<String>,
    #[serde(default, alias = "appName")]
    app_name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TransactionHistoryArgs {
    #[serde(alias = "startDate")]
    start_date: String,
    #[serde(alias = "endDate")]
    end_date: String,
    #[serde(alias = "pageNo")]
    page_no: i32,
    #[serde(alias = "pageSize")]
    page_size: i32,
}

#[derive(Debug, Deserialize)]
struct BalanceTradeListArgs {
    #[serde(alias = "startDate")]
    start_date: String,
    #[serde(alias = "endDate")]
    end_date: String,
    #[serde(alias = "pageNo")]
    page_no: i32,
    #[serde(alias = "pageSize")]
    page_size: i32,
    #[serde(default, alias = "tradeType")]
    trade_type: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct TradeListConfigArgs {
    #[serde(default)]
    balance: bool,
}

/// 分发电费与一码通域命令；未命中返回 `None`。
pub(super) async fn dispatch(
    dispatcher: &CoreDispatcher,
    command: &str,
    args: Value,
) -> Option<Result<Value, DispatchError>> {
    match command {
        "electricity_query_account" => {
            Some(handle_electricity_query_account(dispatcher, args).await)
        }
        "refresh_electricity_token" => Some(handle_refresh_electricity_token(dispatcher).await),
        "electricity_usage_stats" => Some(handle_electricity_usage_stats(dispatcher, args).await),
        "hbut_one_code_token" => Some(handle_one_code_token(dispatcher).await),
        "one_code_app_open_prepare" => {
            Some(handle_one_code_app_open_prepare(dispatcher, args).await)
        }
        "fetch_transaction_history" => {
            Some(handle_fetch_transaction_history(dispatcher, args).await)
        }
        "fetch_balance_trade_list" => Some(handle_fetch_balance_trade_list(dispatcher, args).await),
        "fetch_trade_list_config" => Some(handle_fetch_trade_list_config(dispatcher, args).await),
        "campus_code_fetch_config" => Some(handle_campus_code_config(dispatcher, args).await),
        "campus_code_fetch_qrcode" => Some(handle_campus_code_qrcode(dispatcher, args).await),
        "campus_code_fetch_order_status" => {
            Some(handle_campus_code_order_status(dispatcher, args).await)
        }
        _ => None,
    }
}

async fn handle_electricity_query_account(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: ElectricityQueryAccountArgs = parse_args(args, "查询电费账户")?;
    ElectricityReadService::new(dispatcher.app_context())
        .account(parsed.payload, parsed.student_id.as_deref())
        .await
        .map_err(map_app_error)
}

async fn handle_refresh_electricity_token(
    dispatcher: &CoreDispatcher,
) -> Result<Value, DispatchError> {
    let mut client = dispatcher.client().write().await;
    client
        .ensure_electricity_token()
        .await
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    persist_tokens_at(dispatcher.context().db_path(), &client);
    Ok(Value::Bool(true))
}

async fn handle_electricity_usage_stats(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: ElectricityUsageStatsArgs = parse_args(args, "查询电费用电趋势")?;
    one_code::electricity_usage_stats_at(
        dispatcher.client_handle(),
        dispatcher.context().db_path(),
        parsed.room_path,
        parsed.room_verify,
        parsed.room_verify_alt,
        parsed.room_label,
        parsed.student_id,
        parsed.update_binding,
        parsed.local_snapshot,
    )
    .await
    .map_err(DispatchError::RuntimeError)
}

async fn handle_one_code_token(dispatcher: &CoreDispatcher) -> Result<Value, DispatchError> {
    let handle = dispatcher.client_handle();
    let res = one_code::hbut_one_code_token_with_client(&handle)
        .await
        .map_err(DispatchError::RuntimeError)?;
    to_json_value(res)
}

async fn handle_one_code_app_open_prepare(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: OneCodeAppOpenArgs = parse_args(args, "准备一码通应用链接")?;
    let handle = dispatcher.client_handle();
    let res =
        one_code::one_code_app_open_prepare_with_client(&handle, parsed.app_code, parsed.app_name)
            .await
            .map_err(DispatchError::RuntimeError)?;
    to_json_value(res)
}

async fn handle_fetch_transaction_history(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: TransactionHistoryArgs = parse_args(args, "查询消费流水")?;
    let db_path = dispatcher.context().db_path();
    let mut client = dispatcher.client().write().await;
    let uid = client.user_info.as_ref().map(|u| u.student_id.clone());
    let cache_key = uid.as_ref().map(|u| {
        format!(
            "{u}:{}:{}:{}:{}",
            parsed.start_date, parsed.end_date, parsed.page_no, parsed.page_size
        )
    });

    match client
        .fetch_transaction_history(
            &parsed.start_date,
            &parsed.end_date,
            parsed.page_no,
            parsed.page_size,
        )
        .await
    {
        Ok(data) => {
            let sync_time = Local::now().to_rfc3339();
            let payload = attach_sync_time(data, &sync_time, false);
            if let Some(key) = cache_key.as_ref() {
                let _ = db::save_cache(db_path, "transaction_cache", key, &payload);
            }
            persist_tokens_at(db_path, &client);
            Ok(payload)
        }
        Err(err) => {
            if let Some(key) = cache_key.as_ref() {
                if let Ok(Some((cached, sync_time))) =
                    db::get_cache(db_path, "transaction_cache", key)
                {
                    return Ok(attach_sync_time(cached, &sync_time, true));
                }
            }
            Err(DispatchError::RuntimeError(err.to_string()))
        }
    }
}

async fn handle_fetch_balance_trade_list(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: BalanceTradeListArgs = parse_args(args, "查询余额明细")?;
    let trade_type = parsed.trade_type.unwrap_or_else(|| "11,12,13".to_string());
    let db_path = dispatcher.context().db_path();
    let mut client = dispatcher.client().write().await;
    let uid = client.user_info.as_ref().map(|u| u.student_id.clone());
    let cache_key = uid.as_ref().map(|u| {
        format!(
            "{u}:balance:{}:{}:{}:{}:{trade_type}",
            parsed.start_date, parsed.end_date, parsed.page_no, parsed.page_size
        )
    });

    match client
        .fetch_balance_trade_list(
            &parsed.start_date,
            &parsed.end_date,
            parsed.page_no,
            parsed.page_size,
            &trade_type,
        )
        .await
    {
        Ok(data) => {
            let sync_time = Local::now().to_rfc3339();
            let payload = attach_sync_time(data, &sync_time, false);
            if let Some(key) = cache_key.as_ref() {
                let _ = db::save_cache(db_path, "transaction_cache", key, &payload);
            }
            persist_tokens_at(db_path, &client);
            Ok(payload)
        }
        Err(err) => {
            if let Some(key) = cache_key.as_ref() {
                if let Ok(Some((cached, sync_time))) =
                    db::get_cache(db_path, "transaction_cache", key)
                {
                    return Ok(attach_sync_time(cached, &sync_time, true));
                }
            }
            Err(DispatchError::RuntimeError(err.to_string()))
        }
    }
}

async fn handle_fetch_trade_list_config(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let parsed: TradeListConfigArgs = parse_args(args, "查询交易类型字典")?;
    let mut client = dispatcher.client().write().await;
    let data = client
        .query_trade_list_config(parsed.balance)
        .await
        .map_err(|err| DispatchError::RuntimeError(err.to_string()))?;
    persist_tokens_at(dispatcher.context().db_path(), &client);
    Ok(data)
}

fn map_campus_code_err(err: CampusCodeCommandError) -> DispatchError {
    let payload = json!({
        "kind": err.kind,
        "message": err.message,
    });
    DispatchError::RuntimeError(payload.to_string())
}

async fn handle_campus_code_config(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let payload = unwrap_object_arg(args, &["payload", "req"]);
    let mut client = dispatcher.client().write().await;
    let res = client
        .query_campus_code_config(payload)
        .await
        .map_err(|err| map_campus_code_err(CampusCodeCommandError::from(err)))?;
    persist_tokens_at(dispatcher.context().db_path(), &client);
    Ok(res)
}

async fn handle_campus_code_qrcode(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let payload = unwrap_object_arg(args, &["payload", "req"]);
    let mut client = dispatcher.client().write().await;
    let res = client
        .query_campus_code_qrcode(payload)
        .await
        .map_err(|err| map_campus_code_err(CampusCodeCommandError::from(err)))?;
    persist_tokens_at(dispatcher.context().db_path(), &client);
    Ok(res)
}

async fn handle_campus_code_order_status(
    dispatcher: &CoreDispatcher,
    args: Value,
) -> Result<Value, DispatchError> {
    let payload = unwrap_object_arg(args, &["payload", "req"]);
    let mut client = dispatcher.client().write().await;
    let res = client
        .query_campus_code_order_status(payload)
        .await
        .map_err(|err| map_campus_code_err(CampusCodeCommandError::from(err)))?;
    persist_tokens_at(dispatcher.context().db_path(), &client);
    Ok(res)
}
