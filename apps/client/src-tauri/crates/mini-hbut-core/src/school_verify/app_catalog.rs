//! 应用中心公开目录拉取命令（Issue #1253）。
//!
//! 职责边界：
//! - 向钉死的 student-auth 服务（生产固定 `https://mini.hbut.site`，本地仅 debug 构建 +
//!   `HBUT_SCHOOL_VERIFY_ALLOW_LOCAL=1` + `HBUT_SCHOOL_VERIFY_BASE=http://127.0.0.1:<port>`）
//!   发起 `GET /school/apps/catalog`；
//! - 不跟随任何 HTTP 重定向（防 30x 跳转到非信任主机），超时 8 秒；
//! - 响应严格按白名单字段重构，绝不透传 `client_secret` / `token` 等未知字段；
//! - 任何网络失败、超时、非 2xx、畸形 JSON 或非 `{ok: true, apps: [...]}` 形状一律返回
//!   `{"ok": false, "reason": "...", "apps": []}`，绝不崩溃，也不把畸形响应误报为空目录。

use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};

use super::flow::{resolve_base, LOCAL_BASE_ENV};
use super::transport::allow_local_service;

/// student-auth 公开应用目录路径（与后端 PR #51 冻结契约一致）。
pub const APP_CATALOG_PATH: &str = "/school/apps/catalog";

/// 拉取目录的请求超时时间（秒）。
pub const APP_CATALOG_TIMEOUT: Duration = Duration::from_secs(8);
const APP_CATALOG_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);

const MAX_APP_ID_LEN: usize = 128;
const MAX_NAME_LEN: usize = 128;
const MAX_DESC_LEN: usize = 512;
const MAX_URL_LEN: usize = 2048;
const MAX_TOKEN_LEN: usize = 64;
const MAX_CLIENT_ID_LEN: usize = 128;
const MAX_ORIGINS_PER_APP: usize = 32;

/// 严格白名单化的单条应用目录项：结构上确保未知字段（如 `client_secret`/`token`）不可能透传。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
struct SanitizedCatalogApp {
    app_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    sdk_version: Option<u8>,
    name: String,
    description: String,
    icon_url: String,
    launch_url: String,
    allowed_origins: Vec<String>,
    login_mode: String,
    source: String,
    casdoor_client_id: String,
    updated_at: i64,
}

fn error_payload(reason: &str) -> Value {
    json!({
        "ok": false,
        "reason": reason,
        "apps": [],
    })
}

/// 清理展示文本：去掉首尾空白与控制字符，按字符数截断。
fn clean_text(raw: Option<&Value>, max_chars: usize) -> String {
    let Some(text) = raw.and_then(Value::as_str) else {
        return String::new();
    };
    text.trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(max_chars)
        .collect()
}

/// 清理简短 ASCII 枚举标识（如 `login_mode`、`source`）。
fn clean_ascii_identifier(raw: Option<&Value>, max_len: usize) -> String {
    let Some(text) = raw.and_then(Value::as_str) else {
        return String::new();
    };
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.len() > max_len {
        return String::new();
    }
    if trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
    {
        trimmed.to_string()
    } else {
        String::new()
    }
}

fn is_loopback_host(host: Option<&str>) -> bool {
    matches!(host, Some("127.0.0.1") | Some("localhost"))
}

/// 校验并解析受控 URL：拒绝非 http(s)、拒绝 userinfo；生产仅放行 `https://`，
/// 本地开发模式（`allow_local=true`）额外放行 `http://127.0.0.1` / `http://localhost`。
fn parse_safe_url(raw: &str, allow_local: bool) -> Option<url::Url> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_URL_LEN {
        return None;
    }
    let parsed = url::Url::parse(trimmed).ok()?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return None;
    }
    match parsed.scheme() {
        "https" => {
            parsed.host_str()?;
            Some(parsed)
        }
        "http" if allow_local && is_loopback_host(parsed.host_str()) => Some(parsed),
        _ => None,
    }
}

/// 校验并归一化纯 origin（不允许携带路径、查询串、片段或 userinfo）。
fn normalize_allowed_origin(raw: &str, allow_local: bool) -> Option<String> {
    let trimmed = raw.trim();
    let parsed = parse_safe_url(trimmed, allow_local)?;
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return None;
    }
    if !matches!(parsed.path(), "" | "/") {
        return None;
    }
    let origin = parsed.origin().ascii_serialization();
    if origin == "null" {
        return None;
    }
    Some(origin)
}

/// 按白名单字段归一化单条目录项；缺失必需字段或安全校验不通过时返回 `None` 丢弃。
fn sanitize_app_entry(raw: &Value, allow_local: bool) -> Option<SanitizedCatalogApp> {
    let obj = raw.as_object()?;
    let app_id = clean_ascii_identifier(obj.get("app_id"), MAX_APP_ID_LEN);
    let name = clean_text(obj.get("name"), MAX_NAME_LEN);
    let launch_raw = obj.get("launch_url").and_then(Value::as_str)?;
    if app_id.is_empty() || name.is_empty() {
        return None;
    }
    let launch_parsed = parse_safe_url(launch_raw, allow_local)?;
    let launch_origin = launch_parsed.origin().ascii_serialization();

    let raw_origins = obj.get("allowed_origins").and_then(Value::as_array)?;
    let mut allowed_origins: Vec<String> = Vec::new();
    for item in raw_origins.iter().take(MAX_ORIGINS_PER_APP) {
        let Some(origin_str) = item.as_str() else {
            continue;
        };
        if let Some(normalized) = normalize_allowed_origin(origin_str, allow_local) {
            if !allowed_origins.contains(&normalized) {
                allowed_origins.push(normalized);
            }
        }
    }
    if allowed_origins.is_empty() || !allowed_origins.contains(&launch_origin) {
        return None;
    }

    let icon_url = obj
        .get("icon_url")
        .and_then(Value::as_str)
        .and_then(|u| parse_safe_url(u, allow_local))
        .map(|u| u.to_string())
        .unwrap_or_default();

    let description = clean_text(obj.get("description"), MAX_DESC_LEN);
    let login_mode = clean_ascii_identifier(obj.get("login_mode"), MAX_TOKEN_LEN);
    let source = clean_ascii_identifier(obj.get("source"), MAX_TOKEN_LEN);
    let casdoor_client_id = clean_text(obj.get("casdoor_client_id"), MAX_CLIENT_ID_LEN);
    let updated_at = obj
        .get("updated_at")
        .and_then(Value::as_i64)
        .filter(|v| *v >= 0)
        .unwrap_or(0);

    Some(SanitizedCatalogApp {
        app_id,
        sdk_version: (obj.get("sdk_version").and_then(Value::as_u64) == Some(2)).then_some(2),
        name,
        description,
        icon_url,
        launch_url: launch_parsed.to_string(),
        allowed_origins,
        login_mode,
        source,
        casdoor_client_id,
        updated_at,
    })
}

/// 校验并清洗 `GET /school/apps/catalog` 的原始 HTTP 响应。
///
/// 纯函数：便于单元测试覆盖全部异常/安全分支而不依赖网络。
pub fn sanitize_catalog_response(status: u16, body_text: &str, allow_local: bool) -> Value {
    if !(200..300).contains(&status) {
        return error_payload("http_error");
    }
    let parsed: Value = match serde_json::from_str(body_text) {
        Ok(val) => val,
        Err(_) => return error_payload("invalid_json"),
    };
    let Some(obj) = parsed.as_object() else {
        return error_payload("bad_response");
    };
    if obj.get("ok").and_then(Value::as_bool) != Some(true) {
        return error_payload("bad_response");
    }
    let Some(raw_apps) = obj.get("apps").and_then(Value::as_array) else {
        return error_payload("bad_response");
    };

    let sanitized: Vec<SanitizedCatalogApp> = raw_apps
        .iter()
        .filter_map(|item| sanitize_app_entry(item, allow_local))
        .collect();

    json!({
        "ok": true,
        "apps": sanitized,
    })
}

/// 拼装目录拉取 URL（复用 `school_verify::flow::resolve_base`）。
pub fn resolve_catalog_url(allow_local: bool, local_base: Option<&str>) -> String {
    let base = resolve_base(allow_local, local_base);
    format!("{}{}", base.trim_end_matches('/'), APP_CATALOG_PATH)
}

/// 构造无重定向、8 秒超时的目录专用 HTTP 客户端。
fn build_catalog_client() -> Result<reqwest::Client, reqwest::Error> {
    reqwest::Client::builder()
        .timeout(APP_CATALOG_TIMEOUT)
        .connect_timeout(APP_CATALOG_CONNECT_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
}

/// 从 student-auth 拉取已审核上架的应用中心目录。
///
/// 永远返回 `Ok(Value)`：成功为 `{"ok": true, "apps": [...]}`，任何失败为
/// `{"ok": false, "reason": "...", "apps": []}`，绝不向前端抛未处理错误。
pub async fn app_center_fetch_catalog() -> Result<serde_json::Value, String> {
    let allow_local = allow_local_service();
    let local_base = std::env::var(LOCAL_BASE_ENV).ok();
    let url = resolve_catalog_url(allow_local, local_base.as_deref());

    let client = match build_catalog_client() {
        Ok(c) => c,
        Err(_) => return Ok(error_payload("client_init_failed")),
    };

    let resp = match client.get(&url).send().await {
        Ok(r) => r,
        Err(err) => {
            let reason = if err.is_timeout() {
                "timeout"
            } else {
                "network_error"
            };
            log::warn!("app_center_fetch_catalog request failed: reason={reason}");
            return Ok(error_payload(reason));
        }
    };

    let status = resp.status().as_u16();
    let text = match resp.text().await {
        Ok(t) => t,
        Err(_) => return Ok(error_payload("invalid_response")),
    };

    let payload = sanitize_catalog_response(status, &text, allow_local);
    let ok = payload.get("ok").and_then(Value::as_bool).unwrap_or(false);
    let count = payload
        .get("apps")
        .and_then(Value::as_array)
        .map(Vec::len)
        .unwrap_or(0);
    log::info!("app_center_fetch_catalog status={status} ok={ok} count={count}");
    Ok(payload)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    const SECRET_MARKER: &str = "SUPER_SECRET_SHOULD_NEVER_LEAK_9999";

    #[test]
    fn sdk_marker_only_accepts_registered_numeric_v2() {
        for version in [json!(2), json!("2"), json!(true), json!(3), Value::Null] {
            let body = json!({"ok":true,"apps":[{
                "name":"Demo","app_id":"demo","source":"manual","sdk_version":version,
                "launch_url":"https://demo.invalid/start","allowed_origins":["https://demo.invalid"]
            }]});
            let result = sanitize_catalog_response(200, &body.to_string(), false);
            let entry = &result["apps"][0];
            assert_eq!(entry["app_id"], "demo");
            assert_eq!(entry.get("sdk_version").is_some(), version == 2);
        }
    }

    #[test]
    fn whitelists_fields_and_strips_secrets() {
        let body = json!({
            "ok": true,
            "server_secret": SECRET_MARKER,
            "apps": [
                {
                    "app_id": "forum",
                    "name": "校园论坛",
                    "description": "工大学生社区",
                    "icon_url": "https://forum.hbut.site/icon.png",
                    "launch_url": "https://forum.hbut.site/home",
                    "allowed_origins": ["https://forum.hbut.site", "https://forum.hbut.site/"],
                    "login_mode": "casdoor_oidc",
                    "source": "casdoor",
                    "casdoor_client_id": "abc123",
                    "updated_at": 1760000000,
                    "client_secret": SECRET_MARKER,
                    "token": SECRET_MARKER,
                    "access_token": SECRET_MARKER,
                    "extra_unknown": "drop-me"
                }
            ]
        })
        .to_string();

        let out = sanitize_catalog_response(200, &body, false);
        assert_eq!(out["ok"], json!(true));
        let apps = out["apps"].as_array().unwrap();
        assert_eq!(apps.len(), 1);
        let app = apps[0].as_object().unwrap();

        let mut keys: Vec<&str> = app.keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            vec![
                "allowed_origins",
                "app_id",
                "casdoor_client_id",
                "description",
                "icon_url",
                "launch_url",
                "login_mode",
                "name",
                "source",
                "updated_at",
            ]
        );
        assert_eq!(app["app_id"], json!("forum"));
        assert_eq!(app["name"], json!("校园论坛"));
        assert_eq!(app["allowed_origins"], json!(["https://forum.hbut.site"]));
        assert_eq!(app["casdoor_client_id"], json!("abc123"));
        assert_eq!(app["updated_at"], json!(1760000000));

        let serialized = out.to_string();
        assert!(
            !serialized.contains(SECRET_MARKER),
            "响应中绝不能泄露任何敏感或未知字段"
        );
        assert!(!serialized.contains("client_secret"));
        assert!(!serialized.contains("extra_unknown"));
    }

    #[test]
    fn malformed_and_non_2xx_responses_return_error_not_empty() {
        for (status, body) in [
            (500, r#"{"ok":true,"apps":[]}"#),
            (302, r#"{"ok":true,"apps":[]}"#),
            (404, "not found"),
            (200, "not json at all"),
            (200, "[]"),
            (200, "null"),
            (200, r#"{"ok":false,"apps":[]}"#),
            (200, r#"{"apps":[]}"#),
            (200, r#"{"ok":true,"apps":"not-array"}"#),
            (200, r#"{"ok":true}"#),
        ] {
            let out = sanitize_catalog_response(status, body, false);
            assert_eq!(
                out["ok"],
                json!(false),
                "status={status} body={body} 必须判为 error"
            );
            assert!(out["reason"].as_str().is_some_and(|r| !r.is_empty()));
            assert_eq!(out["apps"], json!([]));
        }
    }

    #[test]
    fn valid_empty_catalog_returns_ok_true_with_empty_apps() {
        let out = sanitize_catalog_response(200, r#"{"ok":true,"apps":[]}"#, false);
        assert_eq!(out, json!({"ok": true, "apps": []}));
    }

    #[test]
    fn rejects_unsafe_or_incomplete_entries() {
        let body = json!({
            "ok": true,
            "apps": [
                // 合法条目
                {
                    "app_id": "ok_app",
                    "name": "合法应用",
                    "launch_url": "https://app.hbut.site/start",
                    "allowed_origins": ["https://app.hbut.site"],
                    "icon_url": "javascript:alert(1)"
                },
                // 缺 app_id
                {
                    "name": "缺ID",
                    "launch_url": "https://a.hbut.site",
                    "allowed_origins": ["https://a.hbut.site"]
                },
                // 生产禁 http://
                {
                    "app_id": "http_app",
                    "name": "明文HTTP",
                    "launch_url": "http://forum.hbut.site",
                    "allowed_origins": ["http://forum.hbut.site"]
                },
                // 禁 userinfo
                {
                    "app_id": "userinfo_app",
                    "name": "带凭据",
                    "launch_url": "https://user:pass@forum.hbut.site",
                    "allowed_origins": ["https://forum.hbut.site"]
                },
                // 禁 javascript:
                {
                    "app_id": "xss_app",
                    "name": "脚本链接",
                    "launch_url": "javascript:alert(1)",
                    "allowed_origins": ["https://forum.hbut.site"]
                },
                // allowed_origins 为空
                {
                    "app_id": "no_origin",
                    "name": "无白名单",
                    "launch_url": "https://forum.hbut.site",
                    "allowed_origins": []
                },
                // launch_url origin 不在 allowed_origins 内
                {
                    "app_id": "mismatch_origin",
                    "name": "越权域",
                    "launch_url": "https://evil.example.com",
                    "allowed_origins": ["https://forum.hbut.site"]
                }
            ]
        })
        .to_string();

        let out = sanitize_catalog_response(200, &body, false);
        assert_eq!(out["ok"], json!(true));
        let apps = out["apps"].as_array().unwrap();
        assert_eq!(apps.len(), 1);
        assert_eq!(apps[0]["app_id"], json!("ok_app"));
        // 非法 icon_url 被安全清空，不影响合法条目本身
        assert_eq!(apps[0]["icon_url"], json!(""));
    }

    #[test]
    fn resolve_catalog_url_pins_production_and_supports_local_loopback() {
        assert_eq!(
            resolve_catalog_url(false, Some("http://127.0.0.1:8080")),
            "https://mini.hbut.site/school/apps/catalog"
        );
        assert_eq!(
            resolve_catalog_url(true, Some("http://127.0.0.1:8080")),
            "http://127.0.0.1:8080/school/apps/catalog"
        );
        assert_eq!(
            resolve_catalog_url(true, Some("https://evil.example")),
            "https://mini.hbut.site/school/apps/catalog"
        );
    }

    #[test]
    fn allow_local_permits_loopback_http_but_still_blocks_remote_http() {
        let body = json!({
            "ok": true,
            "apps": [
                {
                    "app_id": "local_demo",
                    "name": "本地测试应用",
                    "launch_url": "http://127.0.0.1:3000/app",
                    "allowed_origins": ["http://127.0.0.1:3000"]
                },
                {
                    "app_id": "remote_http",
                    "name": "远端明文",
                    "launch_url": "http://evil.example/app",
                    "allowed_origins": ["http://evil.example"]
                }
            ]
        })
        .to_string();

        let out = sanitize_catalog_response(200, &body, true);
        let apps = out["apps"].as_array().unwrap();
        assert_eq!(apps.len(), 1);
        assert_eq!(apps[0]["app_id"], json!("local_demo"));
    }
}
