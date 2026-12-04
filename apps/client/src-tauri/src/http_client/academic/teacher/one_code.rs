//! 教师端一码通 HTTP 客户端（#1358）。
//!
//! ## 硬性约束（来自 #1358 实测）
//! - **所有一码通接口一律 POST JSON**（绝不发 GET）；
//! - **严禁调用** `bllt/*`、`merchant/*`、`iotdevice/*` 及任何实体卡挂失/冻结写接口；
//! - 每次请求前强制通过 [`readonly::is_teacher_onecode_readonly_path`] 白名单校验（fail-closed）；
//! - 令牌失效时最多刷新并重试 1 次（总尝试上限 2 次，杜绝死循环）；
//! - `user/info` 是核心必选数据，通知/水电网费/字典接口若单点失败仅做局部降级，不拖垮整页。

use chrono::{Duration, Local};
use serde_json::{json, Value};

use super::one_code_parse::{
    classify_onecode_response, extract_trade_array, normalize_date_param, normalize_notice_list,
    normalize_trade_list, normalize_trade_types, normalize_user_and_wallets,
    normalize_utilities_type_list, sanitize_trade_type, OneCodeVerdict,
};
use super::readonly;
use crate::http_client::HbutClient;

/// 一码通服务基址。
const ONECODE_BASE_URL: &str = "https://code.hbut.edu.cn";
/// 单接口最大尝试次数：首次 + 令牌刷新后重试 1 次。
const MAX_ONECODE_ATTEMPTS: usize = 2;

/// 教师一码通流水查询参数。
#[derive(Debug, Clone, Default)]
pub(crate) struct TeacherOneCodeTradesQuery {
    /// 流水域：`"balance"`（余额明细 11/12/13）或 `"consume"`（消费流水 1/2/3）。
    pub domain: Option<String>,
    /// 起始日期（`YYYY-MM-DD`）。
    pub start_date: Option<String>,
    /// 截止日期（`YYYY-MM-DD`）。
    pub end_date: Option<String>,
    /// 交易类型逗号串（留空按域默认 `11,12,13` 或 `1,2,3`）。
    pub trade_type: Option<String>,
    /// 页码（默认 1）。
    pub page_no: Option<i32>,
    /// 每页条数（默认 50，上限 200）。
    pub page_size: Option<i32>,
}

/// 从 `get_one_code_token()` 返回体中提取访问令牌。
fn extract_token_from_one_code_json(payload: &Value) -> Option<String> {
    let data = payload.get("resultData").unwrap_or(payload);
    data.get("accessToken")
        .or_else(|| data.get("token"))
        .or_else(|| data.get("access_token"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

/// 获取可用的一码通访问令牌（优先 `ensure_electricity_token`，失败再用 `get_one_code_token` 兜底）。
async fn acquire_onecode_token(client: &mut HbutClient) -> Result<String, String> {
    match client.ensure_electricity_token().await {
        Ok(token) if !token.trim().is_empty() => Ok(token),
        Ok(_) => Err("未能获取一码通访问令牌".to_string()),
        Err(primary_err) => {
            if let Ok(one_code) = client.get_one_code_token().await {
                if let Some(token) = extract_token_from_one_code_json(&one_code) {
                    return Ok(token);
                }
            }
            Err(format!("一码通授权失败：{primary_err}"))
        }
    }
}

/// 令牌失效时刷新一次（先尝试 `get_one_code_token`，再退回 `ensure_electricity_token`）。
async fn refresh_onecode_token(client: &mut HbutClient) -> Result<String, String> {
    if let Ok(one_code) = client.get_one_code_token().await {
        if let Some(token) = extract_token_from_one_code_json(&one_code) {
            return Ok(token);
        }
    }
    client
        .ensure_electricity_token()
        .await
        .map_err(|e| format!("一码通刷新授权失败：{e}"))
}

/// 统一的一码通只读 **POST JSON** 请求出口（绝不发 GET，且强制白名单校验）。
async fn post_onecode_json(
    client: &mut HbutClient,
    token: &mut String,
    path: &str,
    label: &str,
    payload: &Value,
) -> Result<Value, String> {
    if !readonly::is_teacher_onecode_readonly_path(path) {
        return Err(format!(
            "教师一码通路径未登记或命中禁区，已拒绝调用：{path}"
        ));
    }

    let url = format!("{ONECODE_BASE_URL}{path}");
    for attempt in 0..MAX_ONECODE_ATTEMPTS {
        let resp = client
            .http_client()
            .post(&url)
            .header("Authorization", token.as_str())
            .header("token", token.as_str())
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .header("Origin", ONECODE_BASE_URL)
            .header("Referer", format!("{ONECODE_BASE_URL}/"))
            .json(payload)
            .send()
            .await
            .map_err(|_| format!("一码通{label}请求发送失败"))?;

        let status = resp.status().as_u16();
        let body = resp
            .text()
            .await
            .map_err(|_| format!("一码通{label}响应读取失败"))?;

        match classify_onecode_response(label, status, &body, attempt == 0) {
            OneCodeVerdict::Success(json) => return Ok(json),
            OneCodeVerdict::Fail(err) => return Err(err),
            OneCodeVerdict::RefreshToken => {
                crate::hbut_debug!("[TeacherOneCode] {label} 令牌失效，刷新后重试一次");
                *token = refresh_onecode_token(client).await?;
            }
        }
    }

    Err(format!("一码通{label}授权失效"))
}

/// 拉取教师一码通总览：用户信息 + 钱包聚合余额 + 交易类型字典 + 校园通知 + 水电网费绑定。
pub(crate) async fn fetch_one_code_overview_with(client: &mut HbutClient) -> Result<Value, String> {
    let mut token = acquire_onecode_token(client).await?;

    // 1) 核心：POST /server/user/info（必选，失败直接报错）
    let user_info_raw = post_onecode_json(
        client,
        &mut token,
        readonly::PATH_ONECODE_USER_INFO,
        "用户信息",
        &json!({}),
    )
    .await?;

    let mut section_errors = serde_json::Map::new();

    // 2) 余额域与消费域交易类型配置（同时可补齐 accTypes 钱包字典）
    let balance_config_res = post_onecode_json(
        client,
        &mut token,
        readonly::PATH_ONECODE_TRADE_LIST_CONFIG,
        "余额类型配置",
        &json!({ "balance": true }),
    )
    .await;
    let consume_config_res = post_onecode_json(
        client,
        &mut token,
        readonly::PATH_ONECODE_TRADE_LIST_CONFIG,
        "消费类型配置",
        &json!({ "balance": false }),
    )
    .await;

    let balance_config_opt = match &balance_config_res {
        Ok(v) => Some(v),
        Err(err) => {
            section_errors.insert("tradeConfig".to_string(), json!(err));
            None
        }
    };
    let balance_types = balance_config_opt
        .map(normalize_trade_types)
        .unwrap_or_default();
    let consume_types = consume_config_res
        .as_ref()
        .ok()
        .map(normalize_trade_types)
        .unwrap_or_default();

    let (profile, balance) = normalize_user_and_wallets(&user_info_raw, balance_config_opt);

    // 3) 校园通知：POST /server/home/noticeList（局部失败降级为空列表）
    let notices = match post_onecode_json(
        client,
        &mut token,
        readonly::PATH_ONECODE_NOTICE_LIST,
        "校园通知",
        &json!({ "pageNo": 1, "pageSize": 20 }),
    )
    .await
    {
        Ok(raw) => normalize_notice_list(&raw),
        Err(err) => {
            section_errors.insert("notices".to_string(), json!(err));
            json!({ "items": [], "unreadCount": 0 })
        }
    };

    // 4) 水电网费类型：POST /server/utilities/typeList（仅开放已绑定网费）
    let utilities = match post_onecode_json(
        client,
        &mut token,
        readonly::PATH_ONECODE_UTILITIES_TYPE_LIST,
        "缴费类型",
        &json!({}),
    )
    .await
    {
        Ok(raw) => normalize_utilities_type_list(&raw),
        Err(err) => {
            section_errors.insert("utilities".to_string(), json!(err));
            json!({
                "broadbandAvailable": false,
                "broadband": Value::Null,
                "waterElectricBound": false,
                "waterElectricStatus": "unbound",
                "openEntries": [],
                "rawTypes": [],
            })
        }
    };

    crate::hbut_debug!(
        "[TeacherOneCode] overview ok wallets={} hasCard={} broadband={}",
        balance["wallets"].as_array().map(Vec::len).unwrap_or(0),
        profile["hasCard"].as_bool().unwrap_or(false),
        utilities["broadbandAvailable"].as_bool().unwrap_or(false),
    );

    Ok(json!({
        "profile": profile,
        "balance": balance,
        "tradeConfig": {
            "balanceTypes": balance_types,
            "consumeTypes": consume_types,
        },
        "notices": notices,
        "utilities": utilities,
        "sectionErrors": Value::Object(section_errors),
    }))
}

/// 拉取教师本人交易流水（`POST /server/user/balanceTradeList` 或 `POST /server/user/tradeList`）。
pub(crate) async fn fetch_one_code_trades_with(
    client: &mut HbutClient,
    query: TeacherOneCodeTradesQuery,
) -> Result<Value, String> {
    let mut token = acquire_onecode_token(client).await?;

    let is_balance = !matches!(
        query.domain.as_deref().map(str::trim),
        Some("consume" | "trade")
    );
    let domain = if is_balance { "balance" } else { "consume" };
    let path = if is_balance {
        readonly::PATH_ONECODE_BALANCE_TRADE_LIST
    } else {
        readonly::PATH_ONECODE_TRADE_LIST
    };
    let label = if is_balance {
        "余额明细"
    } else {
        "消费流水"
    };

    let today = Local::now().date_naive();
    let default_start = (today - Duration::days(90)).format("%Y-%m-%d").to_string();
    let default_end = today.format("%Y-%m-%d").to_string();

    let start_date = normalize_date_param(query.start_date.as_deref()).unwrap_or(default_start);
    let end_date = normalize_date_param(query.end_date.as_deref()).unwrap_or(default_end);
    let trade_type = sanitize_trade_type(query.trade_type.as_deref(), is_balance);
    let page_no = query.page_no.unwrap_or(1).max(0);
    let page_size = query.page_size.unwrap_or(50).clamp(1, 200);

    let payload = json!({
        "pageSize": page_size,
        "tradeType": trade_type,
        "fromDate": start_date,
        "toDate": end_date,
        "pageNo": page_no,
    });

    let mut raw = post_onecode_json(client, &mut token, path, label, &payload).await?;

    // 兼容上游部分接口 `pageNo=0` 才返回首屏数据的行为（与 electricity/query.rs 对齐）
    if extract_trade_array(&raw).is_empty() && page_no > 0 {
        let retry_payload = json!({
            "pageSize": page_size,
            "tradeType": trade_type,
            "fromDate": start_date,
            "toDate": end_date,
            "pageNo": 0,
        });
        if let Ok(fallback_raw) =
            post_onecode_json(client, &mut token, path, label, &retry_payload).await
        {
            if !extract_trade_array(&fallback_raw).is_empty() {
                raw = fallback_raw;
            }
        }
    }

    Ok(normalize_trade_list(
        &raw,
        domain,
        &start_date,
        &end_date,
        &trade_type,
        page_no,
        page_size,
    ))
}
