//! Protocol adapter for the existing campus assistant. Keep redirects and response bodies
//! private to the current request; never log a full URL or the provider's raw response.
use super::entry::{default_template, entry_token, is_entry, is_hub_dklight, with_token};
use reqwest::{Client, Url};
use serde_json::Value;
use std::sync::LazyLock;

type Response<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

fn provider_entry(json: &Value) -> Option<String> {
    if let Some(url) = json
        .get("url")
        .and_then(Value::as_str)
        .filter(|s| is_entry(s))
    {
        return Some(url.to_owned());
    }
    let token = json
        .get("token")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())?;
    Some(with_token(&default_template()?, token))
}

pub(super) async fn get_entry_url_via_hub(
    client: &Client,
    access_token: &str,
) -> Response<Option<String>> {
    if access_token.trim().is_empty() {
        return Ok(None);
    }
    let open_url = super::open_url(super::HUB, access_token)?;
    let open_resp = client.get(&open_url).send().await?;
    let mut hub_url = open_resp
        .headers()
        .get("Location")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    if hub_url.is_empty() && is_hub_dklight(open_resp.url().as_str()) {
        hub_url = open_resp.url().as_str().to_string();
    }
    if hub_url.is_empty() || !is_hub_dklight(&hub_url) {
        return Ok(None);
    }
    let _ = client
        .get(&hub_url)
        .header(
            "Accept",
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        )
        .send()
        .await;
    let token = super::entry::token_parameter(&hub_url).unwrap_or_default();
    if token.is_empty() {
        return Ok(None);
    }
    let payload = serde_json::json!({
        "flag": "bjdk_hbgy_dk_echar",
        "state": "bjdk_hbgy_dk_echar",
        "token": token
    });
    let redirect_resp = client
        .post("https://hub.17wanxiao.com/bsacs/redirect.action")
        .header("Origin", "https://hub.17wanxiao.com")
        .header("Referer", "https://hub.17wanxiao.com/bsacs/dklight.action")
        .header("X-Requested-With", "XMLHttpRequest")
        .header("Accept", "application/json, text/javascript, */*; q=0.01")
        .header(
            "Content-Type",
            "application/x-www-form-urlencoded; charset=UTF-8",
        )
        .form(&[("userData", payload.to_string())])
        .send()
        .await?;
    let redirect_text = redirect_resp.text().await.unwrap_or_default();
    if redirect_text.contains("token已失效") || redirect_text.contains("Access timeout") {
        return Ok(None);
    }
    if let Ok(json) = serde_json::from_str::<serde_json::Value>(&redirect_text) {
        return Ok(provider_entry(&json));
    }
    Ok(None)
}

pub(super) async fn fetch_blade_auth(client: &Client, entry_url: &str) -> Response<String> {
    let url = "https://virtualhuman2h5.59wanmei.com/apis/blade-auth/oauth/token";
    if !is_entry(entry_url) {
        return Err("AI 服务入口不匹配".into());
    }
    let referer_url: Url = entry_url.parse()?;
    let mut params: Vec<(String, String)> = referer_url
        .query_pairs()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
    params.push(("grant_type".to_string(), "wmxy".to_string()));
    params.push(("scope".to_string(), "all".to_string()));

    let _ = client
        .get(entry_url)
        .header("Origin", "https://virtualhuman2h5.59wanmei.com")
        .header(
            "Accept",
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        )
        .send()
        .await;

    let resp = client
        .post(url)
        .header("Origin", "https://virtualhuman2h5.59wanmei.com")
        .header("Referer", entry_url)
        .header("Accept", "application/json, text/plain, */*")
        .header("authorization", "Basic d214eTp3bXh5X3NlY3JldA==")
        .header("tenant-id", "000000")
        .header("role-id", "1664528453134516226")
        .header("X-Requested-With", "XMLHttpRequest")
        .header(
            "Content-Type",
            "application/x-www-form-urlencoded;charset=UTF-8",
        )
        .form(&params)
        .send()
        .await?;

    let text = resp.text().await.unwrap_or_default();
    let json: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
    let access_token = json
        .get("access_token")
        .or_else(|| json.get("accessToken"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if access_token.is_empty() {
        return Ok(String::new());
    }

    let token_type = json
        .get("token_type")
        .or_else(|| json.get("tokenType"))
        .and_then(|v| v.as_str())
        .unwrap_or("bearer");

    Ok(format!("{} {}", token_type, access_token))
}

pub(super) async fn verify_cached_ai_auth(
    client: &Client,
    token: &str,
    blade_auth: &str,
) -> Option<Value> {
    if token.trim().is_empty() || blade_auth.trim().is_empty() {
        return None;
    }
    let referer = with_token(&default_template()?, token);
    let response = client
        .post("https://virtualhuman2h5.59wanmei.com/apis/virtualhuman/serverApi/config/initParam")
        .header("blade-auth", blade_auth)
        .header("Referer", referer)
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        )
        .send()
        .await;
    let Ok(resp) = response else {
        return None;
    };
    if !resp.status().is_success() {
        return None;
    }
    let text = resp.text().await.unwrap_or_default();
    if text.contains("用户不存在") || text.contains("token已失效") {
        return None;
    }
    verified_parameters(&text)
}

fn verified_parameters(text: &str) -> Option<Value> {
    let value: Value = serde_json::from_str(text).ok()?;
    let object = value.as_object()?;
    if object.is_empty() || object.get("success").and_then(Value::as_bool) == Some(false) {
        return None;
    }
    if let Some(code) = object.get("code").or_else(|| object.get("ret")) {
        let code = code.as_i64().or_else(|| code.as_str()?.parse().ok())?;
        if !matches!(code, 0 | 200) {
            return None;
        }
    }
    Some(value)
}

pub(super) async fn follow_redirect_for_entry(
    client: &Client,
    start_url: &str,
) -> Response<Option<String>> {
    let mut current_url = start_url.to_string();
    for _ in 0..10 {
        let resp = client
            .get(&current_url)
            .header(
                "Accept",
                "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            )
            .send()
            .await?;
        if entry_token(resp.url().as_str()).is_some() {
            return Ok(Some(resp.url().to_string()));
        }
        if resp.status().is_redirection() {
            if let Some(location) = resp.headers().get("Location").and_then(|v| v.to_str().ok()) {
                let next = resp.url().join(location)?;
                if is_entry(next.as_str()) {
                    return Ok(Some(next.to_string()));
                }
                if next.scheme() != "https"
                    || !next.username().is_empty()
                    || next.password().is_some()
                    || next.port().is_some()
                    || !next.host_str().is_some_and(|h| {
                        h.ends_with(".hbut.edu.cn")
                            || h == "hbut.edu.cn"
                            || h == "hub.17wanxiao.com"
                    })
                {
                    return Ok(None);
                }
                current_url = next.to_string();
                continue;
            }
        }

        let body = resp.text().await.unwrap_or_default();
        if body.contains("/bsacs/redirect.action") {
            let token = regex::Regex::new(r#""token"\s*:\s*"([^"]+)""#)
                .ok()
                .and_then(|re| re.captures(&body))
                .and_then(|cap| cap.get(1))
                .map(|m| m.as_str().to_string())
                .unwrap_or_default();
            let flag = regex::Regex::new(r#""flag"\s*:\s*"([^"]+)""#)
                .ok()
                .and_then(|re| re.captures(&body))
                .and_then(|cap| cap.get(1))
                .map(|m| m.as_str().to_string())
                .unwrap_or_else(|| "bjdk_hbgy_dk_echar".to_string());
            let state = regex::Regex::new(r#""state"\s*:\s*"([^"]+)""#)
                .ok()
                .and_then(|re| re.captures(&body))
                .and_then(|cap| cap.get(1))
                .map(|m| m.as_str().to_string())
                .unwrap_or_else(|| flag.clone());
            if !token.is_empty() {
                let payload = serde_json::json!({
                    "flag": flag,
                    "state": state,
                    "token": token
                });
                let redirect_resp = client
                    .post("https://hub.17wanxiao.com/bsacs/redirect.action")
                    .header(
                        "Content-Type",
                        "application/x-www-form-urlencoded; charset=UTF-8",
                    )
                    .header("X-Requested-With", "XMLHttpRequest")
                    .header("Accept", "application/json, text/javascript, */*; q=0.01")
                    .form(&[("userData", payload.to_string())])
                    .send()
                    .await?;
                let redirect_text = redirect_resp.text().await.unwrap_or_default();
                if let Ok(json) = serde_json::from_str::<serde_json::Value>(&redirect_text) {
                    if let Some(url) = provider_entry(&json) {
                        return Ok(Some(url));
                    }
                }
            }
        }
        static EMBEDDED_ENTRY: LazyLock<Result<regex::Regex, regex::Error>> = LazyLock::new(|| {
            regex::Regex::new(
                r#"https://virtualhuman2h5\.59wanmei\.com/digitalPeople3/index\.html\?[^"'\s<>]*"#,
            )
        });
        let pattern = EMBEDDED_ENTRY
            .as_ref()
            .map_err(|_| "无法解析助手入口格式")?;
        if let Some(found) = pattern.find(&body).filter(|m| is_entry(m.as_str())) {
            return Ok(Some(found.as_str().to_owned()));
        }
        break;
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invalid_responses_do_not_validate_the_session() {
        for value in [
            "not json",
            "[]",
            "{}",
            r#"{"success":false}"#,
            r#"{"code":401}"#,
            r#"{"ret":"401"}"#,
        ] {
            assert!(verified_parameters(value).is_none());
        }
        assert!(verified_parameters(r#"{"code":"200","data":{}}"#).is_some());
    }

    #[test]
    fn provider_urls_must_match_the_configured_destination() {
        assert!(
            provider_entry(&serde_json::json!({"url":"https://example.org/landing"})).is_none()
        );
        let url = provider_entry(&serde_json::json!({"token":"fixture+1"})).unwrap();
        assert_eq!(entry_token(&url).as_deref(), Some("fixture+1"));
    }
}
