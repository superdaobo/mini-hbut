//! 教师端一码通纯解析与归一化（#1358）。
//!
//! 职责：
//! 1. **按钱包分项聚合余额**：教师主账户常为 `0.00`、真实余额在补助钱包；
//!    同时产出 `total`（总余额）与 `wallets[]`（各钱包分项，含补助钱包标识），
//!    全程用整数「分」累加避免浮点精度漂移。
//! 2. **无实体卡过滤**：读取 `/server/user/info` 的 `hasCard` / `hasVirCard`；
//!    `hasCard === false`（或缺失）时 `showPhysicalCard = false`、`showLossEntry = false`，
//!    彻底隐藏任何实体卡与挂失入口。
//! 3. **交易流水与类型字典归一化**：兼容消费流水（`tradeList`）与余额明细（`balanceTradeList`），
//!    正确处理余额明细 `in` 方向字段（`0` 支出 / `1` 收入）。
//! 4. **校园通知归一化**：提取标题、摘要、时间、已读状态与未读计数。
//! 5. **水电网费筛选**：`utilities/typeList` 明确区分水电未绑定状态，
//!    `openEntries` 仅开放已绑定的网费（`broadband`）入口，绝不放行未绑定水电。

use std::collections::{HashMap, HashSet};

use serde_json::{json, Value};

/// 单次一码通 POST JSON 响应的纯判定结果（不触网，便于单测）。
#[derive(Debug)]
pub(crate) enum OneCodeVerdict {
    /// 上游业务成功。
    Success(Value),
    /// 令牌失效（401/403 或业务 JSON 明确提示令牌无效），允许刷新后重试一次。
    RefreshToken,
    /// 已归类的明确错误。
    Fail(String),
}

/// 判定一码通 HTTP 响应状态与正文（不回显敏感令牌或完整响应体）。
pub(crate) fn classify_onecode_response(
    label: &str,
    status: u16,
    body: &str,
    allow_retry: bool,
) -> OneCodeVerdict {
    if status == 401 || status == 403 {
        return if allow_retry {
            OneCodeVerdict::RefreshToken
        } else {
            OneCodeVerdict::Fail(format!("一码通{label}授权失效（HTTP {status}）"))
        };
    }
    if !(200..300).contains(&status) {
        return OneCodeVerdict::Fail(format!("一码通{label}服务状态异常（HTTP {status}）"));
    }

    let trimmed = body.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return if allow_retry {
            OneCodeVerdict::RefreshToken
        } else {
            OneCodeVerdict::Fail(format!("一码通{label}返回空响应"))
        };
    }
    if trimmed.starts_with('<') {
        return OneCodeVerdict::Fail(format!("一码通{label}返回异常页面"));
    }

    let json = match serde_json::from_str::<Value>(trimmed) {
        Ok(value) => value,
        Err(_) => return OneCodeVerdict::Fail(format!("一码通{label}响应解析失败")),
    };

    if json.get("success").and_then(Value::as_bool) == Some(false) {
        let msg = json
            .get("message")
            .or_else(|| json.get("msg"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        let lower = msg.to_ascii_lowercase();
        let auth_expired = lower.contains("token")
            || lower.contains("unauthorized")
            || lower.contains("authentication")
            || msg.contains("授权")
            || msg.contains("未登录")
            || msg.contains("过期");
        if auth_expired {
            return if allow_retry {
                OneCodeVerdict::RefreshToken
            } else {
                OneCodeVerdict::Fail("会话已过期，请重新登录".to_string())
            };
        }
        let reason = if msg.is_empty() {
            format!("一码通{label}请求失败")
        } else {
            format!("一码通{label}请求失败：{msg}")
        };
        return OneCodeVerdict::Fail(reason);
    }

    OneCodeVerdict::Success(json)
}

/// 提取一码通标准外层包裹里的 `resultData` / `data`。
pub(crate) fn extract_result_data(payload: &Value) -> &Value {
    payload
        .get("resultData")
        .filter(|v| !v.is_null())
        .or_else(|| payload.get("data").filter(|v| !v.is_null()))
        .unwrap_or(payload)
}

/// 读取字符串字段（支持多别名，忽略空白）。
fn first_str(obj: &Value, keys: &[&str]) -> String {
    for key in keys {
        if let Some(val) = obj.get(*key) {
            let text = match val {
                Value::String(s) => s.trim().to_string(),
                Value::Number(n) => n.to_string(),
                _ => String::new(),
            };
            if !text.is_empty() {
                return text;
            }
        }
    }
    String::new()
}

/// 读取布尔标记（支持 bool / 0|1 / "true"|"false"|"1"|"0"|"Y"|"N"）。
fn first_bool(obj: &Value, keys: &[&str]) -> Option<bool> {
    for key in keys {
        let Some(val) = obj.get(*key) else {
            continue;
        };
        if let Some(parsed) = parse_bool_value(val) {
            return Some(parsed);
        }
    }
    None
}

fn parse_bool_value(val: &Value) -> Option<bool> {
    match val {
        Value::Bool(b) => Some(*b),
        Value::Number(n) => n.as_i64().map(|v| v != 0),
        Value::String(s) => match s.trim().to_ascii_lowercase().as_str() {
            "true" | "1" | "yes" | "y" | "bound" | "enabled" | "open" | "on" => Some(true),
            "false" | "0" | "no" | "n" | "unbound" | "disabled" | "closed" | "off" => Some(false),
            _ => None,
        },
        _ => None,
    }
}

/// 把元（数字或金额字符串）转为整数「分」，避免浮点加法误差。
pub(crate) fn parse_yuan_to_cents(value: &Value) -> Option<i64> {
    match value {
        Value::Number(n) => n
            .as_f64()
            .filter(|v| v.is_finite())
            .map(|v| (v * 100.0).round() as i64),
        Value::String(raw) => {
            let cleaned: String = raw
                .trim()
                .replace(['¥', '￥', '元', ',', ' '], "")
                .trim()
                .to_string();
            if cleaned.is_empty() {
                return None;
            }
            cleaned
                .parse::<f64>()
                .ok()
                .filter(|v| v.is_finite())
                .map(|v| (v * 100.0).round() as i64)
        }
        _ => None,
    }
}

/// 整数「分」格式化为两位小数金额串（如 `32050` → `"320.50"`）。
pub(crate) fn format_cents(cents: i64) -> String {
    let abs = cents.unsigned_abs();
    if cents < 0 {
        format!("-{}.{:02}", abs / 100, abs % 100)
    } else {
        format!("{}.{:02}", abs / 100, abs % 100)
    }
}

fn cents_to_yuan(cents: i64) -> f64 {
    (cents as f64) / 100.0
}

fn first_cents(obj: &Value, keys: &[&str]) -> Option<i64> {
    for key in keys {
        if let Some(val) = obj.get(*key) {
            if let Some(cents) = parse_yuan_to_cents(val) {
                return Some(cents);
            }
        }
    }
    None
}

#[derive(Debug, Clone)]
struct ParsedWallet {
    code: String,
    name: String,
    cents: i64,
    is_primary: bool,
    is_subsidy: bool,
}

fn looks_like_subsidy_wallet(code: &str, name: &str, explicit: Option<bool>) -> bool {
    if let Some(flag) = explicit {
        return flag;
    }
    let name_lower = name.to_ascii_lowercase();
    if name.contains("补助")
        || name.contains("补贴")
        || name.contains("餐补")
        || name.contains("津贴")
        || name_lower.contains("subsidy")
        || name_lower.contains("allowance")
        || name_lower.contains("grant")
    {
        return true;
    }
    let code_lower = code.trim().to_ascii_lowercase();
    if matches!(code_lower.as_str(), "sub" | "subsidy" | "grant" | "13") {
        return true;
    }
    // 编码 2 / 02 且名称未明确标为「主账户」时按补助钱包归类
    matches!(code_lower.as_str(), "2" | "02") && !name.contains("主")
}

fn looks_like_primary_wallet(
    code: &str,
    name: &str,
    explicit: Option<bool>,
    is_subsidy: bool,
) -> bool {
    if is_subsidy {
        return false;
    }
    if let Some(flag) = explicit {
        return flag;
    }
    let name_lower = name.to_ascii_lowercase();
    if name.contains("主")
        || name.contains("现金")
        || name.contains("基本")
        || name_lower.contains("main")
        || name_lower.contains("primary")
    {
        return true;
    }
    matches!(
        code.trim().to_ascii_lowercase().as_str(),
        "1" | "01" | "main"
    )
}

/// 从 `accTypes` 提取编码→名称映射（供钱包名称补齐）。
fn collect_acc_type_names(container: &Value, map: &mut HashMap<String, String>) {
    let Some(list) = container
        .get("accTypes")
        .or_else(|| container.get("accTypeList"))
        .and_then(Value::as_array)
    else {
        return;
    };
    for item in list {
        let code = first_str(item, &["accType", "type", "code", "id", "accCode"]);
        let name = first_str(
            item,
            &[
                "accName",
                "accTypeName",
                "name",
                "walletName",
                "typeName",
                "label",
            ],
        );
        if !code.is_empty() && !name.is_empty() {
            map.entry(code).or_insert(name);
        }
    }
}

/// 从候选数组字段解析带余额的钱包分项。
fn collect_wallets_from_arrays(
    container: &Value,
    name_map: &HashMap<String, String>,
    out: &mut Vec<ParsedWallet>,
    seen_keys: &mut HashSet<String>,
) {
    const ARRAY_KEYS: &[&str] = &[
        "accTypes",
        "wallets",
        "walletList",
        "accountList",
        "accList",
        "balanceList",
        "accounts",
    ];
    const BALANCE_KEYS: &[&str] = &[
        "balance",
        "amt",
        "amount",
        "money",
        "accountBalance",
        "cardBalance",
        "surplus",
        "leftBalance",
        "value",
    ];

    for array_key in ARRAY_KEYS {
        let Some(items) = container.get(*array_key).and_then(Value::as_array) else {
            continue;
        };
        for (idx, item) in items.iter().enumerate() {
            let Some(cents) = first_cents(item, BALANCE_KEYS) else {
                continue;
            };
            let code = first_str(
                item,
                &[
                    "accType",
                    "type",
                    "code",
                    "id",
                    "accCode",
                    "walletCode",
                    "accNum",
                ],
            );
            let mut name = first_str(
                item,
                &[
                    "accName",
                    "accTypeName",
                    "walletName",
                    "name",
                    "typeName",
                    "label",
                ],
            );
            if name.is_empty() && !code.is_empty() {
                if let Some(mapped) = name_map.get(&code) {
                    name = mapped.clone();
                }
            }
            let explicit_subsidy = first_bool(item, &["isSubsidy", "isSub", "subsidyFlag"]);
            let explicit_primary = first_bool(item, &["isPrimary", "isMain", "mainFlag"]);
            let is_subsidy = looks_like_subsidy_wallet(&code, &name, explicit_subsidy);
            let is_primary = looks_like_primary_wallet(&code, &name, explicit_primary, is_subsidy);
            if name.is_empty() {
                name = if is_subsidy {
                    "补助钱包".to_string()
                } else if is_primary {
                    "主账户".to_string()
                } else {
                    format!("钱包 {}", idx + 1)
                };
            }
            let dedupe_key = if !code.is_empty() {
                format!("code:{}", code.to_ascii_lowercase())
            } else {
                format!("name:{}", name.to_ascii_lowercase())
            };
            if !seen_keys.insert(dedupe_key) {
                continue;
            }
            out.push(ParsedWallet {
                code: if code.is_empty() {
                    format!("wallet_{}", idx + 1)
                } else {
                    code
                },
                name,
                cents,
                is_primary,
                is_subsidy,
            });
        }
    }
}

/// 归一化 `POST /server/user/info` 与（可选）`tradeListConfig`：
/// 返回 `(profile_json, balance_json)`。
///
/// 硬约束：
/// - `hasCard === false`（或缺失）时强制 `showPhysicalCard = false`、`showLossEntry = false`；
/// - 余额按钱包分项聚合，避免教师主账户为 `0.00` 时漏掉补助钱包余额；
/// - 若完全无余额数据，`available = false` 且 `total = null`（不伪造 0）。
pub(crate) fn normalize_user_and_wallets(
    user_info_payload: &Value,
    trade_config_payload: Option<&Value>,
) -> (Value, Value) {
    let data = extract_result_data(user_info_payload);
    let config_data = trade_config_payload.map(extract_result_data);

    let has_card = first_bool(data, &["hasCard", "hasPhysicalCard", "cardFlag"]).unwrap_or(false);
    let has_vir_card =
        first_bool(data, &["hasVirCard", "hasVirtualCard", "virCardFlag"]).unwrap_or(false);

    // #1358 硬红线：无实体卡时禁止展示任何实体卡/挂失入口
    let profile = json!({
        "userName": first_str(data, &["userName", "name", "xm"]),
        "idSerial": first_str(data, &["idSerial", "outid", "userNo", "sno", "empNo"]),
        "deptName": first_str(data, &["deptName", "departName", "department", "orgName"]),
        "identityName": first_str(data, &["identityName", "roleName", "userTypeName", "userType"]),
        "hasCard": has_card,
        "hasVirCard": has_vir_card,
        "showPhysicalCard": has_card,
        "showLossEntry": has_card,
    });

    // 收集 accTypes 名称字典（同时兼顾 user/info 与 tradeListConfig）
    let mut name_map: HashMap<String, String> = HashMap::new();
    collect_acc_type_names(data, &mut name_map);
    if let Some(cfg) = config_data {
        collect_acc_type_names(cfg, &mut name_map);
    }

    let mut wallets: Vec<ParsedWallet> = Vec::new();
    let mut seen_keys: HashSet<String> = HashSet::new();

    collect_wallets_from_arrays(data, &name_map, &mut wallets, &mut seen_keys);
    if wallets.is_empty() {
        if let Some(cfg) = config_data {
            collect_wallets_from_arrays(cfg, &name_map, &mut wallets, &mut seen_keys);
        }
    }

    let top_main = first_cents(
        data,
        &[
            "balance",
            "mainBalance",
            "cardBalance",
            "cashBalance",
            "accBalance",
        ],
    );
    let top_subsidy = first_cents(
        data,
        &[
            "subsidyBalance",
            "subBalance",
            "grantBalance",
            "allowanceBalance",
            "mealSubsidy",
        ],
    );
    let top_elec = first_cents(
        data,
        &[
            "elecBalance",
            "eWalletBalance",
            "tmpBalance",
            "transitionBalance",
        ],
    );

    if wallets.is_empty() {
        if let Some(main_cents) = top_main {
            let main_name = name_map
                .get("1")
                .or_else(|| name_map.get("01"))
                .cloned()
                .unwrap_or_else(|| "主账户".to_string());
            wallets.push(ParsedWallet {
                code: "main".to_string(),
                name: main_name,
                cents: main_cents,
                is_primary: true,
                is_subsidy: false,
            });
        }
        if let Some(sub_cents) = top_subsidy {
            let sub_name = name_map
                .get("2")
                .or_else(|| name_map.get("02"))
                .cloned()
                .unwrap_or_else(|| "补助钱包".to_string());
            wallets.push(ParsedWallet {
                code: "subsidy".to_string(),
                name: sub_name,
                cents: sub_cents,
                is_primary: false,
                is_subsidy: true,
            });
        }
        if let Some(elec_cents) = top_elec {
            wallets.push(ParsedWallet {
                code: "elec".to_string(),
                name: "电子钱包".to_string(),
                cents: elec_cents,
                is_primary: false,
                is_subsidy: false,
            });
        }
    } else if let Some(sub_cents) = top_subsidy {
        // 数组里只有主账户、但顶层还有独立补助余额时补齐补助钱包（不重复叠加）
        let has_subsidy = wallets.iter().any(|w| w.is_subsidy);
        if !has_subsidy {
            let sub_name = name_map
                .get("2")
                .or_else(|| name_map.get("02"))
                .cloned()
                .unwrap_or_else(|| "补助钱包".to_string());
            wallets.push(ParsedWallet {
                code: "subsidy".to_string(),
                name: sub_name,
                cents: sub_cents,
                is_primary: false,
                is_subsidy: true,
            });
        }
    }

    // 确保最多有一个主钱包被标记：若未标出主钱包，优先标第一个非补助钱包
    if !wallets.iter().any(|w| w.is_primary) {
        if let Some(first_non_sub) = wallets.iter_mut().find(|w| !w.is_subsidy) {
            first_non_sub.is_primary = true;
        }
    }

    let balance = if wallets.is_empty() {
        json!({
            "available": false,
            "total": Value::Null,
            "totalText": "—",
            "mainBalance": Value::Null,
            "mainBalanceText": "—",
            "subsidyBalance": Value::Null,
            "subsidyBalanceText": "—",
            "hasSubsidyWallet": false,
            "wallets": [],
        })
    } else {
        let total_cents: i64 = wallets.iter().map(|w| w.cents).sum();
        let main_cents_opt: Option<i64> = wallets
            .iter()
            .filter(|w| w.is_primary)
            .map(|w| w.cents)
            .reduce(|acc, v| acc + v);
        let has_subsidy_wallet = wallets.iter().any(|w| w.is_subsidy);
        let subsidy_cents: i64 = wallets
            .iter()
            .filter(|w| w.is_subsidy)
            .map(|w| w.cents)
            .sum();

        let wallet_items: Vec<Value> = wallets
            .iter()
            .map(|w| {
                json!({
                    "code": w.code,
                    "name": w.name,
                    "balance": cents_to_yuan(w.cents),
                    "balanceText": format_cents(w.cents),
                    "isPrimary": w.is_primary,
                    "isSubsidy": w.is_subsidy,
                })
            })
            .collect();

        json!({
            "available": true,
            "total": cents_to_yuan(total_cents),
            "totalText": format_cents(total_cents),
            "mainBalance": main_cents_opt.map(cents_to_yuan),
            "mainBalanceText": main_cents_opt.map(format_cents).unwrap_or_else(|| "—".to_string()),
            "subsidyBalance": if has_subsidy_wallet { json!(cents_to_yuan(subsidy_cents)) } else { Value::Null },
            "subsidyBalanceText": if has_subsidy_wallet { format_cents(subsidy_cents) } else { "—".to_string() },
            "hasSubsidyWallet": has_subsidy_wallet,
            "wallets": wallet_items,
        })
    };

    (profile, balance)
}

/// 归一化 `POST /server/user/tradeListConfig` 的交易类型选项。
pub(crate) fn normalize_trade_types(payload: &Value) -> Vec<Value> {
    let data = extract_result_data(payload);
    let raw = data
        .get("tradeTypes")
        .and_then(Value::as_array)
        .or_else(|| data.as_array())
        .or_else(|| data.get("list").and_then(Value::as_array))
        .or_else(|| data.get("rows").and_then(Value::as_array));

    let Some(items) = raw else {
        return Vec::new();
    };

    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in items {
        let value = first_str(item, &["tradeType", "type", "code", "value", "key"]);
        if value.is_empty() || value.contains(',') {
            // 上游常把「全部」编码为 `11,12,13` / `1,2,3`，前端有独立「全部」筛选 chip
            continue;
        }
        if !seen.insert(value.clone()) {
            continue;
        }
        let label = first_str(
            item,
            &[
                "tradeTypeName",
                "typeName",
                "name",
                "label",
                "desc",
                "title",
            ],
        );
        out.push(json!({
            "value": value,
            "label": if label.is_empty() { value.clone() } else { label },
        }));
    }
    out
}

/// 清洗 `tradeType` 入参：只允许 ASCII 数字和逗号，杜绝任意字符进入上游请求体。
pub(crate) fn sanitize_trade_type(raw: Option<&str>, is_balance: bool) -> String {
    let default_val = if is_balance { "11,12,13" } else { "1,2,3" };
    let Some(input) = raw else {
        return default_val.to_string();
    };
    let cleaned: String = input
        .chars()
        .filter(|c| c.is_ascii_digit() || *c == ',')
        .collect();
    let trimmed = cleaned.trim_matches(',');
    if trimmed.is_empty() {
        default_val.to_string()
    } else {
        trimmed.to_string()
    }
}

/// 校验并归一化 `YYYY-MM-DD` 日期入参；非法日期返回 `None`。
pub(crate) fn normalize_date_param(raw: Option<&str>) -> Option<String> {
    let text = raw?.trim();
    let bytes = text.as_bytes();
    if !text.is_ascii() || bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    let year: u32 = text[0..4].parse().ok()?;
    let month: u32 = text[5..7].parse().ok()?;
    let day: u32 = text[8..10].parse().ok()?;
    if !(2000..=2100).contains(&year) || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    Some(text.to_string())
}

/// 从流水响应提取记录数组（兼容纯数组与 `{count, list}` 包裹）。
pub(crate) fn extract_trade_array(payload: &Value) -> Vec<&Value> {
    let data = extract_result_data(payload);
    let candidate = data
        .get("list")
        .and_then(Value::as_array)
        .or_else(|| data.get("rows").and_then(Value::as_array))
        .or_else(|| data.get("records").and_then(Value::as_array))
        .or_else(|| data.as_array())
        .or_else(|| payload.get("list").and_then(Value::as_array))
        .or_else(|| payload.get("rows").and_then(Value::as_array));

    candidate
        .map(|arr| arr.iter().collect())
        .unwrap_or_default()
}

/// 归一化本人交易流水（兼容 `balanceTradeList` 与 `tradeList`）。
pub(crate) fn normalize_trade_list(
    payload: &Value,
    domain: &str,
    start_date: &str,
    end_date: &str,
    trade_type: &str,
    page_no: i32,
    page_size: i32,
) -> Value {
    let raw_items = extract_trade_array(payload);

    let mut income_cents: i64 = 0;
    let mut expense_cents: i64 = 0;
    let mut items: Vec<Value> = Vec::with_capacity(raw_items.len());

    for (idx, item) in raw_items.iter().enumerate() {
        let date = first_str(
            item,
            &[
                "date",
                "txDate",
                "tradeTime",
                "time",
                "createTime",
                "tradeDate",
                "orderTime",
            ],
        );
        let raw_amt_cents = first_cents(
            item,
            &[
                "amt",
                "amount",
                "money",
                "fee",
                "tradeAmount",
                "transAmount",
            ],
        );
        let merchant_name = first_str(
            item,
            &["merchantName", "merchant", "merchant_name", "shopName"],
        );
        let summary = first_str(
            item,
            &["summary", "tradeName", "remark", "title", "description"],
        );
        if date.is_empty()
            && raw_amt_cents.is_none()
            && merchant_name.is_empty()
            && summary.is_empty()
        {
            continue;
        }

        // balanceTradeList 实测 amt 恒为正数、方向由 `in`（0=支出, 1=收入）决定
        let explicit_in = first_bool(item, &["in", "direction"]);
        let signed_cents = match raw_amt_cents {
            Some(cents) => {
                if let Some(is_in) = explicit_in {
                    let abs = cents.abs();
                    if is_in {
                        abs
                    } else {
                        -abs
                    }
                } else {
                    cents
                }
            }
            None => 0,
        };
        let is_income = signed_cents >= 0;
        if signed_cents > 0 {
            income_cents += signed_cents;
        } else if signed_cents < 0 {
            expense_cents += signed_cents.abs();
        }
        let amount_text = if raw_amt_cents.is_some() {
            if signed_cents > 0 {
                format!("+{}", format_cents(signed_cents))
            } else {
                format_cents(signed_cents)
            }
        } else {
            "—".to_string()
        };

        let balance_after = first_cents(
            item,
            &[
                "balance",
                "afterBalance",
                "leftBalance",
                "cardBalance",
                "surplus",
            ],
        )
        .map(format_cents);

        let wallet_name = first_str(item, &["accName", "walletName", "accTypeName"]);
        let item_trade_type = first_str(item, &["tradeType", "tradeTypeCode", "type", "typeCode"]);
        let item_id = first_str(item, &["id", "tradeId", "orderNo", "serialNo"]);
        let stable_id = if item_id.is_empty() {
            format!("{date}|{amount_text}|{merchant_name}|{summary}|{idx}")
        } else {
            item_id
        };

        items.push(json!({
            "id": stable_id,
            "date": date,
            "amount": cents_to_yuan(signed_cents),
            "amountText": amount_text,
            "isIncome": is_income,
            "merchantName": merchant_name,
            "summary": summary,
            "balanceAfter": balance_after,
            "tradeType": item_trade_type,
            "walletName": wallet_name,
            "domain": domain,
        }));
    }

    let data = extract_result_data(payload);
    let total = data
        .get("count")
        .or_else(|| data.get("total"))
        .and_then(Value::as_u64)
        .unwrap_or(items.len() as u64);

    json!({
        "domain": domain,
        "startDate": start_date,
        "endDate": end_date,
        "tradeType": trade_type,
        "pageNo": page_no,
        "pageSize": page_size,
        "total": total,
        "summary": {
            "income": cents_to_yuan(income_cents),
            "incomeText": format_cents(income_cents),
            "expense": cents_to_yuan(expense_cents),
            "expenseText": format_cents(expense_cents),
        },
        "items": items,
    })
}

/// 归一化 `POST /server/home/noticeList`：输出通知列表与未读计数。
pub(crate) fn normalize_notice_list(payload: &Value) -> Value {
    let data = extract_result_data(payload);
    let raw_list = data
        .get("list")
        .and_then(Value::as_array)
        .or_else(|| data.get("rows").and_then(Value::as_array))
        .or_else(|| data.get("records").and_then(Value::as_array))
        .or_else(|| data.get("notices").and_then(Value::as_array))
        .or_else(|| data.as_array())
        .or_else(|| payload.get("list").and_then(Value::as_array));

    let mut items: Vec<Value> = Vec::new();
    let mut counted_unread: u64 = 0;

    if let Some(list) = raw_list {
        for (idx, item) in list.iter().enumerate() {
            let title = first_str(item, &["title", "noticeTitle", "subject", "name"]);
            let content = first_str(item, &["content", "noticeContent", "body", "detail"]);
            let summary = first_str(item, &["summary", "digest", "desc", "brief"]);
            if title.is_empty() && content.is_empty() && summary.is_empty() {
                continue;
            }
            let publish_time = first_str(
                item,
                &[
                    "publishTime",
                    "createTime",
                    "releaseDate",
                    "sendTime",
                    "date",
                    "time",
                ],
            );
            let id = first_str(item, &["id", "noticeId", "msgId", "uuid"]);
            let stable_id = if id.is_empty() {
                format!("notice|{publish_time}|{title}|{idx}")
            } else {
                id
            };

            // 已读判定：优先读显式已读标志；缺失默认已读（不凭空制造未读角标）
            let is_read = first_bool(
                item,
                &["isRead", "hasRead", "readStatus", "readFlag", "read"],
            )
            .unwrap_or(true);
            if !is_read {
                counted_unread += 1;
            }

            let effective_summary = if !summary.is_empty() {
                summary
            } else {
                content.chars().take(120).collect()
            };

            items.push(json!({
                "id": stable_id,
                "title": title,
                "summary": effective_summary,
                "content": if content.is_empty() { effective_summary.clone() } else { content },
                "publishTime": publish_time,
                "isRead": is_read,
            }));
        }
    }

    let explicit_unread = data
        .get("unreadCount")
        .or_else(|| data.get("unReadCount"))
        .or_else(|| data.get("notReadCount"))
        .or_else(|| payload.get("unreadCount"))
        .and_then(Value::as_u64);

    let unread_count = match explicit_unread {
        Some(explicit) => explicit.max(counted_unread),
        None => counted_unread,
    };

    json!({
        "items": items,
        "unreadCount": unread_count,
    })
}

/// 水电网费分类。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum UtilityKind {
    Broadband,
    Electric,
    Water,
    Other,
}

fn classify_utility_kind(code: &str, name: &str) -> UtilityKind {
    let code_lower = code.trim().to_ascii_lowercase();
    let name_lower = name.trim().to_ascii_lowercase();
    if code_lower.contains("broadband")
        || code_lower.contains("network")
        || code_lower == "net"
        || code_lower.contains("wifi")
        || name.contains("网费")
        || name.contains("宽带")
        || name.contains("教育网")
        || name_lower.contains("broadband")
    {
        return UtilityKind::Broadband;
    }
    if code_lower.contains("electric")
        || code_lower.contains("elec")
        || code_lower.contains("power")
        || name.contains("电费")
        || name.contains("用电")
        || name.contains("电表")
    {
        return UtilityKind::Electric;
    }
    if code_lower.contains("water")
        || name.contains("水费")
        || name.contains("用水")
        || name.contains("水表")
    {
        return UtilityKind::Water;
    }
    UtilityKind::Other
}

/// 判定单个缴费类型是否已绑定/可用（`None` 表示上游未提供绑定字段，仅靠是否出现在列表中判断）。
fn resolve_utility_binding_flag(item: &Value) -> Option<bool> {
    if let Some(flag) = first_bool(
        item,
        &[
            "isBind",
            "bound",
            "hasBind",
            "isBound",
            "bindFlag",
            "bindStatus",
            "enabled",
            "available",
            "usable",
            "status",
        ],
    ) {
        return Some(flag);
    }
    for key in ["bindCount", "accountCount"] {
        if let Some(count) = item.get(key).and_then(Value::as_i64) {
            return Some(count > 0);
        }
    }
    None
}

/// 归一化 `POST /server/utilities/typeList`：
///
/// #1358 硬约束：
/// - 教师水电通常未绑定，必须给出明确状态（`waterElectricBound = false`）；
/// - `openEntries` **仅开放已绑定的网费（`broadband`）入口**，绝不向教师开放水电入口。
pub(crate) fn normalize_utilities_type_list(payload: &Value) -> Value {
    let data = extract_result_data(payload);
    let raw_list = data
        .get("typeList")
        .and_then(Value::as_array)
        .or_else(|| data.get("list").and_then(Value::as_array))
        .or_else(|| data.get("rows").and_then(Value::as_array))
        .or_else(|| data.as_array())
        .or_else(|| payload.get("list").and_then(Value::as_array));

    let mut broadband_entry: Option<Value> = None;
    let mut water_electric_bound = false;
    let mut raw_types: Vec<Value> = Vec::new();

    if let Some(list) = raw_list {
        for item in list {
            let code = first_str(
                item,
                &[
                    "utilityType",
                    "type",
                    "code",
                    "appCode",
                    "serviceCode",
                    "key",
                    "id",
                ],
            );
            let name = first_str(item, &["name", "utilityName", "typeName", "title", "label"]);
            if code.is_empty() && name.is_empty() {
                continue;
            }
            let kind = classify_utility_kind(&code, &name);
            let bind_flag = resolve_utility_binding_flag(item);

            let kind_str = match kind {
                UtilityKind::Broadband => "broadband",
                UtilityKind::Electric => "electric",
                UtilityKind::Water => "water",
                UtilityKind::Other => "other",
            };

            raw_types.push(json!({
                "code": code,
                "name": name,
                "kind": kind_str,
                "bound": bind_flag,
            }));

            match kind {
                UtilityKind::Broadband => {
                    // 出现在 typeList 且未被显式标记为未绑定/禁用 → 开放网费入口
                    if bind_flag != Some(false) && broadband_entry.is_none() {
                        broadband_entry = Some(json!({
                            "code": "broadband",
                            "name": if name.is_empty() { "教育网网费".to_string() } else { name },
                        }));
                    }
                }
                UtilityKind::Electric | UtilityKind::Water => {
                    if bind_flag == Some(true) {
                        water_electric_bound = true;
                    }
                }
                UtilityKind::Other => {}
            }
        }
    }

    let broadband_available = broadband_entry.is_some();
    let open_entries: Vec<Value> = broadband_entry.clone().into_iter().collect();

    json!({
        "broadbandAvailable": broadband_available,
        "broadband": broadband_entry,
        "waterElectricBound": water_electric_bound,
        "waterElectricStatus": if water_electric_bound { "bound" } else { "unbound" },
        "openEntries": open_entries,
        "rawTypes": raw_types,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::http_client::academic::teacher::readonly;
    use serde_json::json;

    // ── 1. 钱包聚合解析 ──────────────────────────────────────────────

    #[test]
    fn aggregates_zero_main_and_subsidy_wallet_from_acc_types() {
        let user_info = json!({
            "success": true,
            "resultData": {
                "userName": "测试教师",
                "idSerial": "20200001",
                "deptName": "计算机学院",
                "hasCard": false,
                "hasVirCard": true,
                "balance": "0.00",
                "accTypes": [
                    { "accType": "1", "accName": "主账户", "balance": "0.00" },
                    { "accType": "2", "accName": "补助钱包", "balance": "328.45" }
                ]
            }
        });

        let (profile, balance) = normalize_user_and_wallets(&user_info, None);
        assert_eq!(profile["hasCard"], false);
        assert_eq!(profile["hasVirCard"], true);
        assert_eq!(profile["showPhysicalCard"], false);
        assert_eq!(profile["showLossEntry"], false);

        assert_eq!(balance["available"], true);
        assert_eq!(balance["totalText"], "328.45");
        assert_eq!(balance["mainBalanceText"], "0.00");
        assert_eq!(balance["subsidyBalanceText"], "328.45");
        assert_eq!(balance["hasSubsidyWallet"], true);
        let wallets = balance["wallets"].as_array().expect("应有钱包列表");
        assert_eq!(wallets.len(), 2);
        assert_eq!(wallets[0]["isPrimary"], true);
        assert_eq!(wallets[1]["isSubsidy"], true);
    }

    #[test]
    fn aggregates_multiple_wallets_without_floating_point_drift() {
        let user_info = json!({
            "success": true,
            "resultData": {
                "hasCard": false,
                "hasVirCard": true,
                "wallets": [
                    { "code": "01", "name": "主钱包", "balance": "0.10" },
                    { "code": "02", "name": "教工餐补", "balance": "0.20" },
                    { "code": "03", "name": "电子过渡钱包", "balance": "15.70" }
                ]
            }
        });

        let (_, balance) = normalize_user_and_wallets(&user_info, None);
        assert_eq!(balance["totalText"], "16.00");
        assert_eq!(balance["mainBalanceText"], "0.10");
        assert_eq!(balance["subsidyBalanceText"], "0.20");
    }

    #[test]
    fn enriches_wallets_from_trade_list_config_acc_types() {
        let user_info = json!({
            "success": true,
            "resultData": {
                "userName": "脱敏教师",
                "hasCard": false,
                "hasVirCard": true,
                "balance": "0.00"
            }
        });
        let trade_config = json!({
            "success": true,
            "resultData": {
                "accTypes": [
                    { "accType": "1", "accName": "主账户", "balance": "0.00" },
                    { "accType": "2", "accName": "补助钱包", "balance": "210.00" }
                ],
                "tradeTypes": [
                    { "name": "全部", "type": "11,12,13" },
                    { "name": "消费", "type": "11" },
                    { "name": "补助", "type": "13" }
                ]
            }
        });

        let (_, balance) = normalize_user_and_wallets(&user_info, Some(&trade_config));
        assert_eq!(balance["totalText"], "210.00");
        assert_eq!(balance["subsidyBalanceText"], "210.00");

        let types = normalize_trade_types(&trade_config);
        assert_eq!(types.len(), 2);
        assert_eq!(types[0]["value"], "11");
        assert_eq!(types[1]["value"], "13");
    }

    #[test]
    fn falls_back_to_top_level_balance_and_subsidy_balance() {
        let user_info = json!({
            "success": true,
            "resultData": {
                "hasCard": false,
                "hasVirCard": true,
                "balance": "0.00",
                "subsidyBalance": "156.80"
            }
        });

        let (_, balance) = normalize_user_and_wallets(&user_info, None);
        assert_eq!(balance["available"], true);
        assert_eq!(balance["totalText"], "156.80");
        assert_eq!(balance["mainBalanceText"], "0.00");
        assert_eq!(balance["subsidyBalanceText"], "156.80");
        assert_eq!(balance["wallets"].as_array().map(Vec::len), Some(2));
    }

    // ── 2. 无实体卡过滤（隐藏实体卡/挂失入口）────────────────────────

    #[test]
    fn hides_physical_card_and_loss_entry_when_has_card_false_or_missing() {
        let no_card = json!({
            "success": true,
            "resultData": { "hasCard": false, "hasVirCard": true, "balance": "0.00" }
        });
        let (profile, _) = normalize_user_and_wallets(&no_card, None);
        assert_eq!(profile["hasCard"], false);
        assert_eq!(profile["showPhysicalCard"], false);
        assert_eq!(profile["showLossEntry"], false);

        // 缺失 hasCard 字段时同样 fail-closed 隐藏挂失入口
        let missing = json!({ "success": true, "resultData": { "hasVirCard": true } });
        let (profile_missing, _) = normalize_user_and_wallets(&missing, None);
        assert_eq!(profile_missing["hasCard"], false);
        assert_eq!(profile_missing["showLossEntry"], false);
    }

    #[test]
    fn exposes_physical_card_flag_only_when_has_card_is_true() {
        let with_card = json!({
            "success": true,
            "resultData": { "hasCard": true, "hasVirCard": true, "balance": "50.00" }
        });
        let (profile, _) = normalize_user_and_wallets(&with_card, None);
        assert_eq!(profile["hasCard"], true);
        assert_eq!(profile["showPhysicalCard"], true);
        assert_eq!(profile["showLossEntry"], true);
    }

    // ── 3. 仅网费筛选（水电未绑定明确说明，不开放水电入口）──────────

    #[test]
    fn utilities_opens_only_bound_broadband_and_marks_water_electric_unbound() {
        let payload = json!({
            "success": true,
            "resultData": [
                { "utilityType": "electric", "name": "缴电费", "isBind": false },
                { "utilityType": "water", "name": "缴水费", "bindStatus": 0 },
                { "utilityType": "broadband", "name": "缴纳教育网网费", "isBind": true }
            ]
        });

        let out = normalize_utilities_type_list(&payload);
        assert_eq!(out["broadbandAvailable"], true);
        assert_eq!(out["waterElectricBound"], false);
        assert_eq!(out["waterElectricStatus"], "unbound");

        let open = out["openEntries"].as_array().expect("应有开放入口数组");
        assert_eq!(open.len(), 1);
        assert_eq!(open[0]["code"], "broadband");
        assert_eq!(open[0]["name"], "缴纳教育网网费");
    }

    #[test]
    fn utilities_handles_broadband_only_response_without_bind_flag() {
        let payload = json!({
            "success": true,
            "resultData": [
                { "type": "broadband", "name": "教育网网费" }
            ]
        });

        let out = normalize_utilities_type_list(&payload);
        assert_eq!(out["broadbandAvailable"], true);
        assert_eq!(out["waterElectricBound"], false);
        assert_eq!(out["openEntries"].as_array().map(Vec::len), Some(1));
    }

    #[test]
    fn utilities_never_opens_electric_even_if_broadband_missing() {
        let payload = json!({
            "success": true,
            "resultData": [
                { "type": "electric", "name": "缴电费", "isBind": false },
                { "type": "broadband", "name": "教育网网费", "isBind": false }
            ]
        });

        let out = normalize_utilities_type_list(&payload);
        assert_eq!(out["broadbandAvailable"], false);
        assert!(out["broadband"].is_null());
        assert_eq!(out["openEntries"].as_array().map(Vec::len), Some(0));
    }

    // ── 4. 交易流水与通知解析 ────────────────────────────────────────

    #[test]
    fn normalizes_balance_trade_list_with_direction_and_totals() {
        let payload = json!({
            "success": true,
            "resultData": {
                "count": 2,
                "list": [
                    {
                        "id": "t1",
                        "txDate": "2026-11-28 12:10:00",
                        "amt": "15.50",
                        "in": 0,
                        "merchantName": "教工食堂",
                        "balance": "312.95",
                        "accName": "补助钱包"
                    },
                    {
                        "id": "t2",
                        "txDate": "2026-11-01 08:00:00",
                        "amt": "300.00",
                        "in": 1,
                        "summary": "教工餐补发放",
                        "balance": "328.45",
                        "accName": "补助钱包"
                    }
                ]
            }
        });

        let out = normalize_trade_list(
            &payload,
            "balance",
            "2026-11-01",
            "2026-12-01",
            "11,12,13",
            1,
            50,
        );
        assert_eq!(out["total"], 2);
        assert_eq!(out["summary"]["incomeText"], "300.00");
        assert_eq!(out["summary"]["expenseText"], "15.50");
        let items = out["items"].as_array().expect("应有流水条目");
        assert_eq!(items[0]["amountText"], "-15.50");
        assert_eq!(items[0]["isIncome"], false);
        assert_eq!(items[1]["amountText"], "+300.00");
        assert_eq!(items[1]["isIncome"], true);
    }

    #[test]
    fn normalizes_notices_and_counts_unread_badge() {
        let payload = json!({
            "success": true,
            "resultData": {
                "list": [
                    { "id": "n1", "title": "系统维护通知", "content": "今晚维护", "publishTime": "2026-12-01", "isRead": false },
                    { "id": "n2", "title": "餐补发放说明", "content": "已到账", "publishTime": "2026-11-20", "readStatus": 1 }
                ]
            }
        });

        let out = normalize_notice_list(&payload);
        assert_eq!(out["unreadCount"], 1);
        assert_eq!(out["items"].as_array().map(Vec::len), Some(2));
    }

    // ── 5. 空态 / 错误态 / 安全白名单 ────────────────────────────────

    #[test]
    fn empty_payloads_produce_honest_unavailable_states() {
        let (_, balance) =
            normalize_user_and_wallets(&json!({ "success": true, "resultData": {} }), None);
        assert_eq!(balance["available"], false);
        assert!(balance["total"].is_null());
        assert_eq!(balance["totalText"], "—");

        let trades = normalize_trade_list(
            &json!({ "success": true, "resultData": [] }),
            "consume",
            "2026-11-01",
            "2026-12-01",
            "1,2,3",
            1,
            50,
        );
        assert_eq!(trades["items"].as_array().map(Vec::len), Some(0));
        assert_eq!(trades["summary"]["expenseText"], "0.00");

        let notices = normalize_notice_list(&json!({ "success": true, "resultData": [] }));
        assert_eq!(notices["unreadCount"], 0);
        assert_eq!(notices["items"].as_array().map(Vec::len), Some(0));

        let utils = normalize_utilities_type_list(&json!({ "success": true, "resultData": [] }));
        assert_eq!(utils["broadbandAvailable"], false);
        assert_eq!(utils["waterElectricBound"], false);
    }

    #[test]
    fn classify_response_handles_auth_empty_html_and_business_errors() {
        assert!(matches!(
            classify_onecode_response("用户信息", 401, "", true),
            OneCodeVerdict::RefreshToken
        ));
        assert!(matches!(
            classify_onecode_response("用户信息", 401, "", false),
            OneCodeVerdict::Fail(msg) if msg.contains("401")
        ));
        assert!(matches!(
            classify_onecode_response("用户信息", 200, "", false),
            OneCodeVerdict::Fail(msg) if msg.contains("空响应")
        ));
        assert!(matches!(
            classify_onecode_response("用户信息", 200, "<html>error</html>", true),
            OneCodeVerdict::Fail(msg) if msg.contains("异常页面")
        ));
        assert!(matches!(
            classify_onecode_response(
                "流水",
                200,
                r#"{"success":false,"message":"token expired"}"#,
                true
            ),
            OneCodeVerdict::RefreshToken
        ));
        assert!(matches!(
            classify_onecode_response(
                "流水",
                200,
                r#"{"success":false,"message":"系统繁忙"}"#,
                true
            ),
            OneCodeVerdict::Fail(msg) if msg.contains("系统繁忙")
        ));
    }

    #[test]
    fn sanitize_trade_type_and_dates_reject_invalid_inputs() {
        assert_eq!(sanitize_trade_type(Some("11;DROP TABLE"), true), "11");
        assert_eq!(sanitize_trade_type(Some("abc"), true), "11,12,13");
        assert_eq!(sanitize_trade_type(None, false), "1,2,3");
        assert_eq!(
            normalize_date_param(Some("2026-12-04")).as_deref(),
            Some("2026-12-04")
        );
        assert_eq!(normalize_date_param(Some("2026-13-01")), None);
        assert_eq!(normalize_date_param(Some("bad-date")), None);
    }

    #[test]
    fn onecode_allowlist_blocks_forbidden_domains_and_write_paths() {
        for allowed in readonly::TEACHER_ONECODE_READONLY_PATHS {
            assert!(
                readonly::is_teacher_onecode_readonly_path(allowed),
                "应放行已登记路径: {allowed}"
            );
        }
        for blocked in [
            "/server/bllt/list",
            "/server/merchant/list",
            "/server/iotdevice/status",
            "/server/card/reportLoss",
            "/server/card/freeze",
            "/server/user/updateInfo",
            "/server/unknown/endpoint",
            "",
        ] {
            assert!(
                !readonly::is_teacher_onecode_readonly_path(blocked),
                "必须拒绝禁区/写型路径: {blocked}"
            );
        }
    }
}
