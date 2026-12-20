//! 教师端一码通校园码只读模块（#1360）。
//!
//! ## 安全红线（硬约束）
//! - 仅允许 POST 调用登记在 [`readonly::TEACHER_CAMPUS_CODE_READONLY_PATHS`] 中的**三个只读接口**：
//!   1. `POST /server/user/info`：读取 `qrcodeStatus`、`hasVirCard`、`hasCard`、`positionName`
//!   2. `POST /server/virtualCard/config`：读取 `enableOffline`、`refreshSecond`
//!   3. `POST /server/virtualCard/getTicketInfo`：读取虚拟卡票据只读状态信息
//! - **绝对禁止**生成付款二维码或发起任何支付/消费/扣款类请求（由运行期白名单与单元测试契约双重兜底）。
//! - 错误消息与调试日志严禁包含令牌、Cookie、原始响应体或个人敏感凭证。

use chrono::{Duration as ChronoDuration, Utc};
use reqwest::StatusCode;
use serde_json::{json, Map, Value};

use super::readonly;
use crate::http_client::HbutClient;

/// 一码通服务域名（与教务主站独立，通过一码通 SSO 令牌鉴权）。
const ONE_CODE_BASE_URL: &str = "https://code.hbut.edu.cn";
/// 虚拟卡配置查询默认设备标识（与一码通 H5 保持一致）。
const DEFAULT_DEV_CODE: &str = "17724566707419069471";
/// 单接口请求尝试上限：首次 1 次 + 令牌刷新后最多重试 1 次，防止死循环。
const MAX_ATTEMPTS: usize = 2;

/// 票据只读摘要中禁止透传的敏感字段关键词（小写子串匹配，防止意外透传任何凭据或码值）。
const SENSITIVE_META_KEY_SUBSTRINGS: &[&str] = &[
    "token",
    "secret",
    "password",
    "passwd",
    "sign",
    "signature",
    "auth",
    "cookie",
    "barcode",
    "qrvalue",
    "codevalue",
    "ticketcode",
    "pay",
];

/// 一码通只读接口的内部错误分类（便于区分鉴权失败与可降级的业务空态）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum OneCodeApiError {
    /// 会话或令牌失效（映射为前端 `expired` 错误态）。
    AuthExpired(String),
    /// 无接口访问权限（映射为前端 `unauthorized` 错误态）。
    Unauthorized(String),
    /// 请求超时（映射为前端 `timeout` 错误态）。
    Timeout(String),
    /// 业务层拒绝（例如未开通虚拟卡时配置/票据接口返回 `success=false`，允许按需降级）。
    BusinessRejected(String),
    /// 上游暂不可用、非 JSON 或传输层错误。
    Upstream(String),
}

impl OneCodeApiError {
    pub(crate) fn is_auth_error(&self) -> bool {
        matches!(self, Self::AuthExpired(_) | Self::Unauthorized(_))
    }

    pub(crate) fn into_message(self) -> String {
        match self {
            Self::AuthExpired(msg)
            | Self::Unauthorized(msg)
            | Self::Timeout(msg)
            | Self::BusinessRejected(msg)
            | Self::Upstream(msg) => msg,
        }
    }
}

/// 单次 HTTP 响应的纯判定结果（不依赖网络，便于单元测试）。
#[derive(Debug, PartialEq)]
pub(crate) enum OneCodeVerdict {
    Success(Value),
    RefreshToken,
    Fail(OneCodeApiError),
}

/// 判断业务 JSON 是否提示令牌失效。
fn json_indicates_token_expired(json: &Value) -> bool {
    if json.get("success").and_then(Value::as_bool).unwrap_or(true) {
        return false;
    }
    let msg = json
        .get("message")
        .or_else(|| json.get("msg"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let lower = msg.to_ascii_lowercase();
    lower.contains("token")
        || lower.contains("auth")
        || lower.contains("unauthorized")
        || msg.contains("授权")
        || msg.contains("未登录")
        || msg.contains("过期")
}

/// 判断原始文本是否像统一身份认证或登录跳转页。
fn body_looks_like_login_page(body: &str) -> bool {
    let lower = body.to_ascii_lowercase();
    lower.contains("authserver/login")
        || lower.contains("pwdencryptsalt")
        || body.contains("统一身份认证")
}

/// 「HTTP 状态 + 正文」纯判定函数。
///
/// 判定优先级：
/// 1. 401/403：首次允许刷新令牌重试；耗尽后 401 归 `AuthExpired`，403 归 `Unauthorized`；
/// 2. 5xx / 429：归 `Upstream`；
/// 3. 其它 4xx：归 `BusinessRejected`；
/// 4. 2xx 空正文 / 非 JSON：若疑似登录页归 `AuthExpired`，否则归 `Upstream`；
/// 5. 2xx JSON：若提示令牌失效则按 `allow_retry` 决定重试或 `AuthExpired`；
///    若 `success == false` 则归 `BusinessRejected`；否则返回 `Success`。
pub(crate) fn classify_response(
    endpoint_label: &str,
    status: StatusCode,
    body: &str,
    allow_retry: bool,
) -> OneCodeVerdict {
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        if allow_retry {
            return OneCodeVerdict::RefreshToken;
        }
        return if status == StatusCode::FORBIDDEN {
            OneCodeVerdict::Fail(OneCodeApiError::Unauthorized(
                "没有访问当前接口的权限（HTTP 403）".to_string(),
            ))
        } else {
            OneCodeVerdict::Fail(OneCodeApiError::AuthExpired(
                "会话已过期，请重新登录".to_string(),
            ))
        };
    }

    if status.is_server_error() || status == StatusCode::TOO_MANY_REQUESTS {
        return OneCodeVerdict::Fail(OneCodeApiError::Upstream(format!(
            "一码通 {endpoint_label} 上游暂不可用（HTTP {}）",
            status.as_u16()
        )));
    }

    if status.is_client_error() {
        return OneCodeVerdict::Fail(OneCodeApiError::BusinessRejected(format!(
            "一码通 {endpoint_label} 请求被拒绝（HTTP {}）",
            status.as_u16()
        )));
    }

    let trimmed = body.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return OneCodeVerdict::Fail(OneCodeApiError::Upstream(format!(
            "一码通 {endpoint_label} 响应为空（HTTP {}）",
            status.as_u16()
        )));
    }

    let json = match serde_json::from_str::<Value>(trimmed) {
        Ok(value) => value,
        Err(_) => {
            if body_looks_like_login_page(trimmed) {
                return OneCodeVerdict::Fail(OneCodeApiError::AuthExpired(
                    "会话已过期，请重新登录".to_string(),
                ));
            }
            return OneCodeVerdict::Fail(OneCodeApiError::Upstream(format!(
                "一码通 {endpoint_label} 响应不是有效 JSON（HTTP {}）",
                status.as_u16()
            )));
        }
    };

    if json_indicates_token_expired(&json) {
        if allow_retry {
            return OneCodeVerdict::RefreshToken;
        }
        return OneCodeVerdict::Fail(OneCodeApiError::AuthExpired(
            "会话已过期，请重新登录".to_string(),
        ));
    }

    if !json.get("success").and_then(Value::as_bool).unwrap_or(true) {
        return OneCodeVerdict::Fail(OneCodeApiError::BusinessRejected(format!(
            "一码通 {endpoint_label} 业务返回未成功（HTTP {}）",
            status.as_u16()
        )));
    }

    OneCodeVerdict::Success(json)
}

/// 拆包上游响应的业务数据层（兼容 `resultData`、`data` 与直接平铺对象）。
pub(crate) fn unwrap_result_data(payload: &Value) -> Option<&Value> {
    if let Some(inner) = payload.get("resultData") {
        return (!inner.is_null()).then_some(inner);
    }
    if let Some(inner) = payload.get("data") {
        return (!inner.is_null()).then_some(inner);
    }
    (!payload.is_null()).then_some(payload)
}

/// 将布尔/数字/字符串形态的标志位严格解析为 `Option<bool>`（未知值返回 `None`，不伪造默认值）。
pub(crate) fn parse_bool_flag(value: Option<&Value>) -> Option<bool> {
    match value? {
        Value::Bool(flag) => Some(*flag),
        Value::Number(num) => match num.as_i64() {
            Some(1) => Some(true),
            Some(0) => Some(false),
            _ => None,
        },
        Value::String(text) => match text.trim().to_ascii_lowercase().as_str() {
            "true" | "1" | "yes" | "y" | "on" | "open" | "enabled" => Some(true),
            "false" | "0" | "no" | "n" | "off" | "closed" | "disabled" => Some(false),
            _ => None,
        },
        _ => None,
    }
}

/// 解析非空字符串（兼容数字转文本，用于 `qrcodeStatus` 等状态码）。
fn parse_status_text(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::String(text) => {
            let trimmed = text.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        }
        Value::Number(num) => Some(num.to_string()),
        Value::Bool(flag) => Some(if *flag { "true" } else { "false" }.to_string()),
        _ => None,
    }
}

/// 解析正整数刷新周期（秒），支持数字与数字字符串；非法或 <= 0 返回 `None`。
pub(crate) fn parse_refresh_second(value: Option<&Value>) -> Option<i64> {
    let parsed = match value? {
        Value::Number(num) => num.as_i64().or_else(|| num.as_f64().map(|f| f as i64)),
        Value::String(text) => text.trim().parse::<i64>().ok(),
        _ => None,
    }?;
    (parsed > 0).then_some(parsed)
}

/// 解析非负整数计数（如票据剩余次数）。
fn parse_non_negative_i64(value: Option<&Value>) -> Option<i64> {
    let parsed = match value? {
        Value::Number(num) => num.as_i64(),
        Value::String(text) => text.trim().parse::<i64>().ok(),
        _ => None,
    }?;
    (parsed >= 0).then_some(parsed)
}

/// 判断票据字段名是否敏感（跳过任何可能含令牌、签名或码值的键）。
fn is_sensitive_meta_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    SENSITIVE_META_KEY_SUBSTRINGS
        .iter()
        .any(|needle| lower.contains(needle))
}

/// 从 `qrcodeStatus` 推断校园码启用状态（无法识别时返回 `None`，保留原状态文本）。
fn infer_qrcode_enabled(raw: Option<&Value>) -> Option<bool> {
    if let Some(flag) = parse_bool_flag(raw) {
        return Some(flag);
    }
    let text = parse_status_text(raw)?;
    match text.to_ascii_lowercase().as_str() {
        "normal" | "active" | "valid" | "ok" | "可用" | "正常" | "已开通" | "已启用" => {
            Some(true)
        }
        "inactive" | "invalid" | "frozen" | "freeze" | "locked" | "stop" | "停用" | "冻结"
        | "未开通" | "挂失" => Some(false),
        _ => None,
    }
}

/// 票据只读摘要结构（避免复杂多元组，保证仅含安全展示字段）。
#[derive(Debug, Default)]
struct SafeTicketSummary {
    available: bool,
    status: Option<String>,
    ticket_type: Option<String>,
    expire_time: Option<String>,
    remaining_count: Option<i64>,
    meta: Map<String, Value>,
}

/// 提取 `getTicketInfo` 的安全只读摘要（不透传任何敏感令牌或付款码字段）。
fn extract_safe_ticket_summary(ticket_payload: Option<&Value>) -> SafeTicketSummary {
    let Some(raw) = ticket_payload.and_then(unwrap_result_data) else {
        return SafeTicketSummary::default();
    };
    let Some(obj) = raw.as_object() else {
        let fallback_text = parse_status_text(Some(raw));
        let available = fallback_text.is_some();
        return SafeTicketSummary {
            available,
            status: fallback_text,
            ..SafeTicketSummary::default()
        };
    };
    if obj.is_empty() {
        return SafeTicketSummary::default();
    }

    let status = [
        "statusDesc",
        "statusName",
        "ticketStatus",
        "status",
        "state",
    ]
    .iter()
    .find_map(|key| parse_status_text(obj.get(*key)));
    let ticket_type = [
        "ticketTypeName",
        "ticketType",
        "typeName",
        "cardType",
        "name",
        "title",
    ]
    .iter()
    .find_map(|key| parse_status_text(obj.get(*key)));
    let expire_time = [
        "expireTime",
        "validUntil",
        "validTime",
        "endTime",
        "expireAt",
    ]
    .iter()
    .find_map(|key| parse_status_text(obj.get(*key)));
    let remaining_count = ["remainingCount", "remainCount", "leftCount", "count"]
        .iter()
        .find_map(|key| parse_non_negative_i64(obj.get(*key)));

    let mut meta = Map::new();
    for (key, value) in obj {
        if is_sensitive_meta_key(key) {
            continue;
        }
        match value {
            Value::String(s) if !s.trim().is_empty() => {
                meta.insert(key.clone(), Value::String(s.trim().to_string()));
            }
            Value::Number(_) | Value::Bool(_) => {
                meta.insert(key.clone(), value.clone());
            }
            _ => {}
        }
    }

    let available = status.is_some()
        || ticket_type.is_some()
        || expire_time.is_some()
        || remaining_count.is_some()
        || !meta.is_empty();

    SafeTicketSummary {
        available,
        status,
        ticket_type,
        expire_time,
        remaining_count,
        meta,
    }
}

/// 将三个只读接口的原始响应归一为稳定的前端契约 JSON。
fn normalize_campus_code_snapshot(
    user_info_payload: &Value,
    config_payload: Option<&Value>,
    ticket_payload: Option<&Value>,
    warnings: Vec<String>,
) -> Value {
    let user_data = unwrap_result_data(user_info_payload);
    let config_data = config_payload.and_then(unwrap_result_data);

    let qrcode_status_raw = user_data.and_then(|d| d.get("qrcodeStatus"));
    let qrcode_status = parse_status_text(qrcode_status_raw);
    let qrcode_enabled = infer_qrcode_enabled(qrcode_status_raw);
    let has_vir_card = parse_bool_flag(user_data.and_then(|d| d.get("hasVirCard")));
    let has_card = parse_bool_flag(user_data.and_then(|d| d.get("hasCard")));
    let position_name = user_data
        .and_then(|d| d.get("positionName").or_else(|| d.get("position")))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let enable_offline = parse_bool_flag(config_data.and_then(|d| {
        d.get("enableOffline")
            .or_else(|| d.get("enableOffLine"))
            .or_else(|| d.get("offlineEnable"))
    }));
    let refresh_second = parse_refresh_second(config_data.and_then(|d| {
        d.get("refreshSecond")
            .or_else(|| d.get("refreshSeconds"))
            .or_else(|| d.get("refreshTime"))
    }));

    let ticket = extract_safe_ticket_summary(ticket_payload);

    json!({
        "readOnly": true,
        "qrcodeStatus": qrcode_status,
        "qrcodeEnabled": qrcode_enabled,
        "hasVirCard": has_vir_card,
        "hasCard": has_card,
        "positionName": position_name,
        "enableOffline": enable_offline,
        "refreshSecond": refresh_second,
        "ticketAvailable": ticket.available,
        "ticketStatus": ticket.status,
        "ticketType": ticket.ticket_type,
        "expireTime": ticket.expire_time,
        "remainingCount": ticket.remaining_count,
        "ticketMeta": ticket.meta,
        "partialWarnings": warnings,
    })
}

/// 读取当前客户端内仍在有效期内的缓存一码通令牌。
fn cached_token_if_fresh(client: &HbutClient) -> Option<String> {
    let (token, _refresh, expires_at) = client.get_electricity_session();
    let token = token?.trim().to_string();
    if token.is_empty() {
        return None;
    }
    let exp = expires_at?;
    if exp > Utc::now() + ChronoDuration::seconds(20) {
        Some(token)
    } else {
        None
    }
}

/// 从 `get_one_code_token` 响应提取访问令牌。
fn extract_one_code_token(one_code: &Value) -> Option<String> {
    let data = one_code.get("resultData").unwrap_or(one_code);
    data.get("accessToken")
        .or_else(|| data.get("token"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// 获取可用的一码通访问令牌（短期缓存 → `ensure_electricity_token` → `get_one_code_token` 兜底）。
async fn acquire_one_code_token(
    client: &mut HbutClient,
    prefer_cached: bool,
) -> Result<String, OneCodeApiError> {
    if prefer_cached {
        if let Some(cached) = cached_token_if_fresh(client) {
            return Ok(cached);
        }
    }
    if let Ok(token) = client.ensure_electricity_token().await {
        let trimmed = token.trim().to_string();
        if !trimmed.is_empty() {
            return Ok(trimmed);
        }
    }
    if let Ok(one_code) = client.get_one_code_token().await {
        if let Some(token) = extract_one_code_token(&one_code) {
            return Ok(token);
        }
    }
    Err(OneCodeApiError::AuthExpired(
        "会话已过期，请重新登录".to_string(),
    ))
}

/// 发送受只读白名单保护的一码通 POST 查询（fail-closed）。
async fn post_readonly_one_code(
    client: &mut HbutClient,
    path: &str,
    endpoint_label: &str,
    payload: &Value,
) -> Result<Value, OneCodeApiError> {
    if !readonly::is_teacher_campus_code_readonly_path(path) {
        return Err(OneCodeApiError::Unauthorized(format!(
            "教师一码通只读路径未登记，已拒绝调用: {path}"
        )));
    }

    let url = format!("{ONE_CODE_BASE_URL}{path}");
    let mut token = acquire_one_code_token(client, true).await?;

    for attempt in 0..MAX_ATTEMPTS {
        let response = match client
            .http_client()
            .post(&url)
            .header("Authorization", token.as_str())
            .header("token", token.as_str())
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .header("Origin", ONE_CODE_BASE_URL)
            .header("Referer", format!("{ONE_CODE_BASE_URL}/"))
            .json(payload)
            .send()
            .await
        {
            Ok(resp) => resp,
            Err(err) => {
                if err.is_timeout() {
                    return Err(OneCodeApiError::Timeout(
                        "一码通请求超时，请检查网络后重试".to_string(),
                    ));
                }
                return Err(OneCodeApiError::Upstream(format!(
                    "一码通 {endpoint_label} 请求发送失败"
                )));
            }
        };

        let status = response.status();
        let body = match response.text().await {
            Ok(text) => text,
            Err(_) => {
                return Err(OneCodeApiError::Upstream(format!(
                    "一码通 {endpoint_label} 响应读取失败"
                )));
            }
        };

        match classify_response(endpoint_label, status, &body, attempt == 0) {
            OneCodeVerdict::Success(json) => return Ok(json),
            OneCodeVerdict::Fail(err) => return Err(err),
            OneCodeVerdict::RefreshToken => {
                crate::hbut_debug!(
                    "[TeacherCampusCode] {} 令牌失效，刷新后重试",
                    endpoint_label
                );
                token = acquire_one_code_token(client, false).await?;
            }
        }
    }

    Err(OneCodeApiError::AuthExpired(
        "会话已过期，请重新登录".to_string(),
    ))
}

/// 拉取教师端一码通校园码只读快照（依次调用三个只读接口并归一化结果）。
pub(crate) async fn fetch_campus_code_with(client: &mut HbutClient) -> Result<Value, String> {
    // 1. 用户基础与虚拟卡状态（核心只读接口，失败直接上抛）
    let user_info = post_readonly_one_code(
        client,
        readonly::PATH_CAMPUS_CODE_USER_INFO,
        "user/info",
        &json!({}),
    )
    .await
    .map_err(OneCodeApiError::into_message)?;

    let mut warnings: Vec<String> = Vec::new();

    // 2. 虚拟卡配置（含 enableOffline / refreshSecond）；非鉴权失败时优雅降级
    let config_payload = match post_readonly_one_code(
        client,
        readonly::PATH_CAMPUS_CODE_CONFIG,
        "virtualCard/config",
        &json!({ "devCode": DEFAULT_DEV_CODE }),
    )
    .await
    {
        Ok(value) => Some(value),
        Err(err) if err.is_auth_error() => return Err(err.into_message()),
        Err(err) => {
            warnings.push(err.into_message());
            None
        }
    };

    // 3. 虚拟卡票据只读状态信息；未开通虚拟卡或无票据时优雅降级，不阻断页面展示
    let ticket_payload = match post_readonly_one_code(
        client,
        readonly::PATH_CAMPUS_CODE_TICKET_INFO,
        "virtualCard/getTicketInfo",
        &json!({}),
    )
    .await
    {
        Ok(value) => Some(value),
        Err(err) if err.is_auth_error() => return Err(err.into_message()),
        Err(err) => {
            warnings.push(err.into_message());
            None
        }
    };

    let normalized = normalize_campus_code_snapshot(
        &user_info,
        config_payload.as_ref(),
        ticket_payload.as_ref(),
        warnings,
    );
    crate::hbut_debug!(
        "[TeacherCampusCode] hasVirCard={:?} hasCard={:?} refreshSecond={:?} ticketAvailable={:?}",
        normalized.get("hasVirCard"),
        normalized.get("hasCard"),
        normalized.get("refreshSecond"),
        normalized.get("ticketAvailable"),
    );
    Ok(normalized)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 源码级安全红线契约：本文件（含生产代码与注释）严禁出现任何付款码/支付类接口路径。
    #[test]
    fn source_contains_zero_forbidden_payment_endpoints() {
        let source_lower = include_str!("campus_code.rs").to_ascii_lowercase();
        let forbidden: &[&str] = &[
            concat!("qrcode", "online"),
            concat!("qrcode", "offline"),
            concat!("qrcode", "ticket"),
            concat!("scan", "pay"),
            concat!("pay", "money"),
        ];
        for &needle in forbidden {
            assert!(
                !source_lower.contains(needle),
                "安全红线违规：teacher/campus_code.rs 不得出现资金或付款码路径 `{needle}`"
            );
        }
    }

    #[test]
    fn only_three_readonly_endpoints_are_allowed() {
        assert_eq!(readonly::TEACHER_CAMPUS_CODE_READONLY_PATHS.len(), 3);
        assert!(readonly::is_teacher_campus_code_readonly_path(
            "/server/user/info"
        ));
        assert!(readonly::is_teacher_campus_code_readonly_path(
            "/server/virtualCard/config"
        ));
        assert!(readonly::is_teacher_campus_code_readonly_path(
            "/server/virtualCard/getTicketInfo"
        ));
        assert!(!readonly::is_teacher_campus_code_readonly_path(
            "/server/user/save"
        ));
        assert!(!readonly::is_teacher_campus_code_readonly_path(
            "/server/virtualCard/orderStatus"
        ));
    }

    #[test]
    fn normalize_full_teacher_snapshot_without_physical_card() {
        let user_info = json!({
            "success": true,
            "resultData": {
                "qrcodeStatus": "1",
                "hasVirCard": true,
                "hasCard": false,
                "positionName": "教职工"
            }
        });
        let config = json!({
            "success": true,
            "resultData": {
                "enableOffline": true,
                "refreshSecond": 60
            }
        });
        let ticket = json!({
            "success": true,
            "resultData": {
                "statusDesc": "有效",
                "ticketTypeName": "校园通行票据",
                "expireTime": "2026-12-31 23:59:59",
                "remainingCount": 1,
                "accessToken": "should-be-stripped",
                "payCode": "should-be-stripped"
            }
        });

        let snapshot =
            normalize_campus_code_snapshot(&user_info, Some(&config), Some(&ticket), Vec::new());

        assert_eq!(snapshot["readOnly"], Value::Bool(true));
        assert_eq!(snapshot["qrcodeStatus"], json!("1"));
        assert_eq!(snapshot["qrcodeEnabled"], json!(true));
        assert_eq!(snapshot["hasVirCard"], json!(true));
        assert_eq!(snapshot["hasCard"], json!(false));
        assert_eq!(snapshot["positionName"], json!("教职工"));
        assert_eq!(snapshot["enableOffline"], json!(true));
        assert_eq!(snapshot["refreshSecond"], json!(60));
        assert_eq!(snapshot["ticketAvailable"], json!(true));
        assert_eq!(snapshot["ticketStatus"], json!("有效"));
        assert_eq!(snapshot["ticketType"], json!("校园通行票据"));
        assert_eq!(snapshot["expireTime"], json!("2026-12-31 23:59:59"));
        assert_eq!(snapshot["remainingCount"], json!(1));
        let meta = snapshot["ticketMeta"]
            .as_object()
            .expect("ticketMeta 应为对象");
        assert!(!meta.contains_key("accessToken"));
        assert!(!meta.contains_key("payCode"));
    }

    #[test]
    fn normalize_unactivated_virtual_card_and_partial_degradation() {
        let user_info = json!({
            "success": true,
            "resultData": {
                "qrcodeStatus": "0",
                "hasVirCard": 0,
                "hasCard": "false",
                "positionName": "教师"
            }
        });

        let snapshot = normalize_campus_code_snapshot(
            &user_info,
            None,
            None,
            vec!["一码通 virtualCard/getTicketInfo 业务返回未成功（HTTP 200）".to_string()],
        );

        assert_eq!(snapshot["hasVirCard"], json!(false));
        assert_eq!(snapshot["hasCard"], json!(false));
        assert_eq!(snapshot["qrcodeEnabled"], json!(false));
        assert_eq!(snapshot["enableOffline"], Value::Null);
        assert_eq!(snapshot["refreshSecond"], Value::Null);
        assert_eq!(snapshot["ticketAvailable"], json!(false));
        assert_eq!(
            snapshot["partialWarnings"].as_array().map(Vec::len),
            Some(1)
        );
    }

    #[test]
    fn classify_response_handles_auth_retry_and_final_errors() {
        // 首次 401 允许刷新重试
        assert_eq!(
            classify_response("user/info", StatusCode::UNAUTHORIZED, "", true),
            OneCodeVerdict::RefreshToken
        );
        // 重试耗尽 401 归为会话过期
        assert!(matches!(
            classify_response("user/info", StatusCode::UNAUTHORIZED, "", false),
            OneCodeVerdict::Fail(OneCodeApiError::AuthExpired(_))
        ));
        // 重试耗尽 403 归为无权限
        assert!(matches!(
            classify_response("user/info", StatusCode::FORBIDDEN, "", false),
            OneCodeVerdict::Fail(OneCodeApiError::Unauthorized(_))
        ));
        // 2xx 业务令牌过期支持首次刷新
        assert_eq!(
            classify_response(
                "virtualCard/config",
                StatusCode::OK,
                r#"{"success":false,"message":"token已过期"}"#,
                true
            ),
            OneCodeVerdict::RefreshToken
        );
        // 非鉴权业务拒绝归 BusinessRejected（允许次级接口降级）
        assert!(matches!(
            classify_response(
                "virtualCard/getTicketInfo",
                StatusCode::OK,
                r#"{"success":false,"message":"未开通虚拟卡"}"#,
                true
            ),
            OneCodeVerdict::Fail(OneCodeApiError::BusinessRejected(_))
        ));
        // 5xx 归上游不可用
        assert!(matches!(
            classify_response("user/info", StatusCode::BAD_GATEWAY, "bad gateway", true),
            OneCodeVerdict::Fail(OneCodeApiError::Upstream(_))
        ));
    }

    #[test]
    fn parse_helpers_handle_edge_values_safely() {
        assert_eq!(parse_bool_flag(Some(&json!(true))), Some(true));
        assert_eq!(parse_bool_flag(Some(&json!(0))), Some(false));
        assert_eq!(parse_bool_flag(Some(&json!("1"))), Some(true));
        assert_eq!(parse_bool_flag(Some(&json!("unknown"))), None);
        assert_eq!(parse_refresh_second(Some(&json!(60))), Some(60));
        assert_eq!(parse_refresh_second(Some(&json!("90"))), Some(90));
        assert_eq!(parse_refresh_second(Some(&json!(0))), None);
        assert_eq!(parse_refresh_second(Some(&json!(-5))), None);
    }
}
