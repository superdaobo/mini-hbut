//! 非 Tauri 统一命令分发器的参数反序列化与错误归一化辅助模块。
//!
//! 为前端 `invokeNative(command, args)` 既有的 `camelCase` 与 `snake_case` 参数命名，
//! 以及部分命令的外层包装键（`req` / `payload` / `params` / `query`）提供双向兼容解析，
//! 避免前端为 HarmonyOS NEXT 重写业务调用载荷。

use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Value};

use super::DispatchError;
use crate::application::{ApplicationError, ApplicationErrorKind};

/// 将 `snake_case` 字段名转换为对应 `camelCase`（例如 `student_id` -> `studentId`）。
fn snake_to_camel(key: &str) -> Option<String> {
    if !key.contains('_') {
        return None;
    }
    let mut out = String::with_capacity(key.len());
    let mut upper_next = false;
    for ch in key.chars() {
        if ch == '_' {
            upper_next = true;
            continue;
        }
        if upper_next {
            out.extend(ch.to_uppercase());
            upper_next = false;
        } else {
            out.push(ch);
        }
    }
    if out.is_empty() || out == key {
        None
    } else {
        Some(out)
    }
}

fn is_effectively_empty(val: &Value) -> bool {
    match val {
        Value::Null => true,
        Value::String(s) => s.trim().is_empty(),
        _ => false,
    }
}

/// 消除同一 JSON 对象里同时传入 `snake_case` 与 `camelCase` 别名键（如 `{ studentId, student_id }`）
/// 导致的 `serde(alias = ...)` `duplicate field` 反序列化错误：保留 `snake_case` 主键并优先取非空值。
fn dedupe_dual_case_keys(value: Value) -> Value {
    match value {
        Value::Object(mut map) => {
            let keys: Vec<String> = map.keys().cloned().collect();
            for key in keys {
                if let Some(camel) = snake_to_camel(&key) {
                    if map.contains_key(&camel) && map.contains_key(&key) {
                        if let Some(camel_val) = map.remove(&camel) {
                            let should_replace = map.get(&key).is_some_and(is_effectively_empty)
                                && !is_effectively_empty(&camel_val);
                            if should_replace {
                                map.insert(key, camel_val);
                            }
                        }
                    }
                }
            }
            for (_, v) in map.iter_mut() {
                if v.is_object() || v.is_array() {
                    let owned = std::mem::replace(v, Value::Null);
                    *v = dedupe_dual_case_keys(owned);
                }
            }
            Value::Object(map)
        }
        Value::Array(items) => Value::Array(items.into_iter().map(dedupe_dual_case_keys).collect()),
        other => other,
    }
}

/// 归一化待解析的 JSON 参数对象：`null` 视为空对象 `{}`，并去重双命名别名键。
pub(super) fn normalize_object_args(args: Value) -> Value {
    match args {
        Value::Null => json!({}),
        other => dedupe_dual_case_keys(other),
    }
}

/// 兼容外层包装键（如 `{ req: {...} }` / `{ payload: {...} }`）与直接平铺两种传参形态。
///
/// 若 `args` 为对象且包含首个命中的非空对象包装键，则优先展开内部对象；否则直接返回原值。
pub(super) fn unwrap_object_arg(args: Value, wrapper_keys: &[&str]) -> Value {
    let normalized = normalize_object_args(args);
    if let Value::Object(mut map) = normalized {
        for key in wrapper_keys {
            if let Some(inner) = map.remove(*key) {
                if inner.is_object() {
                    return inner;
                }
                // 包装键存在但非对象时保留该键继续交由调用方或反序列化校验报错。
                map.insert((*key).to_string(), inner);
            }
        }
        Value::Object(map)
    } else {
        normalized
    }
}

/// 将 JSON 参数反序列化为强类型结构体，失败时返回结构化 `INVALID_PARAMS`。
pub(super) fn parse_args<T: DeserializeOwned>(
    args: Value,
    context: &str,
) -> Result<T, DispatchError> {
    let normalized = normalize_object_args(args);
    serde_json::from_value(normalized)
        .map_err(|err| DispatchError::InvalidParams(format!("{context}参数无效: {err}")))
}

/// 先尝试剥离可选外层包装键再反序列化为强类型结构体。
pub(super) fn parse_wrapped_args<T: DeserializeOwned>(
    args: Value,
    wrapper_keys: &[&str],
    context: &str,
) -> Result<T, DispatchError> {
    let unwrapped = unwrap_object_arg(args, wrapper_keys);
    parse_args(unwrapped, context)
}

/// 校验必填非空字符串（自动裁剪首尾空白）。
pub(super) fn require_non_empty<'a>(
    raw: &'a str,
    field_name: &str,
) -> Result<&'a str, DispatchError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(DispatchError::InvalidParams(format!(
            "{field_name} 不能为空"
        )));
    }
    Ok(trimmed)
}

/// 将业务层 `ApplicationError` 映射为分发器稳定错误码。
pub(super) fn map_app_error(err: ApplicationError) -> DispatchError {
    match err.kind {
        ApplicationErrorKind::Validation => DispatchError::InvalidParams(err.message),
        ApplicationErrorKind::Unauthorized
        | ApplicationErrorKind::Network
        | ApplicationErrorKind::Storage
        | ApplicationErrorKind::Internal => DispatchError::RuntimeError(err.message),
    }
}

/// 将返回值序列化为 `serde_json::Value`。
pub(super) fn to_json_value<T: Serialize>(value: T) -> Result<Value, DispatchError> {
    serde_json::to_value(value)
        .map_err(|err| DispatchError::RuntimeError(format!("序列化响应数据失败: {err}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Debug, Deserialize, PartialEq)]
    struct SampleArgs {
        #[serde(alias = "studentId")]
        student_id: String,
    }

    #[test]
    fn parse_args_dedupes_simultaneous_snake_and_camel_keys() {
        let both: SampleArgs = parse_args(
            json!({ "student_id": "2510231106", "studentId": "2510231106" }),
            "测试",
        )
        .expect("双命名同时传入不应报 duplicate field");
        assert_eq!(both.student_id, "2510231106");

        let fallback_camel: SampleArgs = parse_args(
            json!({ "student_id": "", "studentId": "2510231106" }),
            "测试",
        )
        .expect("主字段为空时应优先保留非空 camelCase 别名值");
        assert_eq!(fallback_camel.student_id, "2510231106");
    }
}
