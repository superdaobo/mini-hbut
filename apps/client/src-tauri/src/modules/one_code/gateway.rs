//! Transport for one authenticated smart-meter lookup. No URLs, tickets,
//! account identifiers or room identifiers go into errors or diagnostics.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use chrono::Local;
use serde_json::{json, Value};

use super::{urlencoding_lite, CODE_BASE};
use crate::application::electricity::{ElectricityReadService, MeterScope, MeterTransport};

use super::LIGHTAPP_REDIRECT;
const SWAE_BASE: &str = "https://code.hbut.edu.cn/smartWaterAndElectricityService";

// A normal lookup uses login, getbindroom and one index call. Optional
// compatibility lookups share a hard request budget, including retries.
const MAX_CALLS: usize = 24;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);

pub(super) trait Gateway {
    async fn post(&self, method: &str, fields: Value) -> Option<Value>;
}

pub(super) struct Swae<'a> {
    service: &'a ElectricityReadService,
    scope: &'a MeterScope,
    client: reqwest::Client,
    referer: String,
    calls: AtomicUsize,
}

enum OpenError {
    Rejected,
    Unavailable,
}

impl From<reqwest::Error> for OpenError {
    fn from(error: reqwest::Error) -> Self {
        if error
            .status()
            .is_some_and(|s| matches!(s.as_u16(), 401 | 403))
        {
            Self::Rejected
        } else {
            Self::Unavailable
        }
    }
}

async fn start_session(transport: &MeterTransport) -> Result<String, OpenError> {
    let encoded = urlencoding_lite(LIGHTAPP_REDIRECT);
    let open_url = format!(
        "{CODE_BASE}/server/third/open?redirectUrl={encoded}&accessToken={}",
        urlencoding_lite(&transport.token)
    );
    let resp = transport
        .client
        .get(open_url)
        .header("Accept", "text/html,application/json,*/*")
        .header("Referer", format!("{CODE_BASE}/"))
        .timeout(REQUEST_TIMEOUT)
        .send()
        .await?
        .error_for_status()?;
    let referer = resp.url().to_string();
    let body = resp.text().await?;
    if body.contains("\"success\":false") {
        return Err(OpenError::Rejected);
    }
    let params = extract_params_from_url(&referer)
        .or_else(|| extract_params_from_html(&body))
        .filter(|p| !p.is_empty())
        .ok_or(OpenError::Unavailable)?;
    transport
        .client
        .post(format!("{SWAE_BASE}/loginCheck"))
        .header("Content-Type", "application/x-www-form-urlencoded")
        .header("Origin", CODE_BASE)
        .header("Referer", &referer)
        .body(format!("data={}", urlencoding_lite(&params)))
        .timeout(REQUEST_TIMEOUT)
        .send()
        .await?
        .error_for_status()?;
    Ok(referer)
}

impl<'a> Swae<'a> {
    pub async fn open(service: &'a ElectricityReadService, scope: &'a MeterScope) -> Option<Self> {
        let mut transport = service.transport(scope, None).await.ok()?;
        let referer = match start_session(&transport).await {
            Ok(url) => url,
            Err(OpenError::Rejected) => {
                transport = service
                    .transport(scope, Some(&transport.token))
                    .await
                    .ok()?;
                start_session(&transport).await.ok()?
            }
            Err(OpenError::Unavailable) => return None,
        };
        let connection = Self {
            service,
            scope,
            client: transport.client,
            referer,
            calls: AtomicUsize::new(0),
        };
        // Older deployments use only the loginCheck cookie and an empty login response.
        let _ = connection
            .post("login", json!({"outid": scope.owner}))
            .await;
        Some(connection)
    }

    async fn send(&self, body: String) -> Option<Value> {
        if self.calls.fetch_add(1, Ordering::Relaxed) >= MAX_CALLS {
            return None;
        }
        self.service.check(self.scope).await.ok()?;
        let response = self.client.post(format!("{SWAE_BASE}/SWAEServlet"))
            .header("Content-Type", "application/x-www-form-urlencoded")
            .header("Origin", CODE_BASE)
            .header("Referer", &self.referer)
            .header("X-Requested-With", "XMLHttpRequest")
            .header("User-Agent", "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148")
            .body(body)
            .timeout(REQUEST_TIMEOUT)
            .send().await.ok()?.error_for_status().ok()?;
        response.json::<Value>().await.ok()
    }
}

fn customer_codes(method: &str) -> &'static [&'static str] {
    // Never replay a write if the reply was lost or contained no body.
    if method == "setbindroom" {
        &["2"]
    } else {
        &["2", "1"]
    }
}

impl Gateway for Swae<'_> {
    async fn post(&self, method: &str, mut fields: Value) -> Option<Value> {
        fields["cmd"] = json!(method);
        fields["account"] = json!(self.scope.owner);
        fields["timestamp"] = json!(Local::now().format("%Y%m%d%H%M%S%3f").to_string());
        if method == "setbindroom" {
            fields["outid"] = json!(self.scope.owner);
        }
        let param = urlencoding_lite(&fields.to_string());
        for &code in customer_codes(method) {
            let body = format!(
                "param={param}&customercode={code}&method={}&command=undefined",
                urlencoding_lite(method)
            );
            let Some(reply) = self.send(body).await else {
                continue;
            };
            if method == "setbindroom"
                || code == "1"
                || parse_swae_body(&reply).is_some()
                || reply["ret"] == 0
                || reply["ret"] == "0"
                || reply["success"] == true
            {
                return Some(reply);
            }
        }
        None
    }
}

pub(super) fn parse_swae_body(v: &Value) -> Option<Value> {
    // body 可能是 JSON 字符串、对象，或数据直接在根上
    if let Some(body_val) = v.get("body") {
        if let Some(s) = body_val.as_str() {
            let s = s.trim();
            if !(s.is_empty() || s == "null") {
                if let Ok(parsed) = serde_json::from_str::<Value>(s) {
                    return Some(parsed);
                }
                return Some(json!({ "raw": s }));
            }
        } else if body_val.is_object() || body_val.is_array() {
            return Some(body_val.clone());
        }
    }
    if v.get("modlist").is_some()
        || v.get("weekuselist").is_some()
        || v.get("monthuselist").is_some()
        || v.get("dayuselist").is_some()
    {
        return Some(v.clone());
    }
    if let Some(data) = v.get("data") {
        if data.is_object() || data.is_array() {
            return Some(data.clone());
        }
        if let Some(s) = data.as_str() {
            if let Ok(parsed) = serde_json::from_str::<Value>(s) {
                return Some(parsed);
            }
        }
    }
    None
}

fn extract_params_from_url(url: &str) -> Option<String> {
    let u = reqwest::Url::parse(url).ok()?;
    u.query_pairs()
        .find(|(k, _)| k == "params")
        .map(|(_, v)| v.to_string())
}

fn extract_params_from_html(html: &str) -> Option<String> {
    // params=... 或 "params":"..."
    if let Some(i) = html.find("params=") {
        let rest = &html[i + 7..];
        let end = rest
            .find(|c: char| c == '&' || c == '"' || c == '\'' || c.is_whitespace())
            .unwrap_or(rest.len());
        if end > 2000 {
            return None;
        }
        let p = rest[..end].to_string();
        if !p.is_empty() {
            return Some(p);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_write_replies_must_not_trigger_another_customer_code() {
        assert_eq!(customer_codes("setbindroom"), ["2"]);
        assert_eq!(customer_codes("getbindroom"), ["2", "1"]);
    }

    #[test]
    fn avoid_splitting_multibyte_text_on_unterminated_parameters() {
        assert!(extract_params_from_html(&format!("params={}", "测".repeat(702))).is_none());
        assert_eq!(
            extract_params_from_html("params=abc&k=2").as_deref(),
            Some("abc")
        );
    }
}
