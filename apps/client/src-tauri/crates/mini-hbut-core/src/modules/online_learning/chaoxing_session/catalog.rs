//! backclazzdata 同时用于验证会话和拉课。传递这一次的响应，避免重复访问同一接口。

use std::time::Duration;

use serde_json::Value;

use super::{err_box, DynError, HbutClient};

#[derive(Debug, PartialEq)]
pub(crate) enum CatalogPage {
    Rows(Vec<Value>),
    Html(String),
}

fn negative(value: Option<&Value>) -> bool {
    match value {
        Some(Value::Bool(false)) => true,
        Some(Value::Number(n)) => n.as_i64().is_some_and(|n| n <= 0),
        Some(Value::String(s)) => matches!(s.trim(), "0" | "-1") || s.eq_ignore_ascii_case("false"),
        _ => false,
    }
}

// None 表示明确需要补票。异常页面不能当作空课表，也不能把限流或解析异常当成重新登录的依据。
fn decode(body: String) -> Result<Option<CatalogPage>, DynError> {
    let text = body.trim_start_matches('\u{feff}').trim_start();
    if text.starts_with('<') {
        if text.contains("passport2.chaoxing.com/login") || text.contains("id=\"loginForm\"") {
            return Ok(None);
        }
        if text.contains("courseid=") && text.contains("clazzid=") {
            return Ok(Some(CatalogPage::Html(body)));
        }
    }
    let malformed = || err_box("学习通课程列表格式异常，请稍后重试");
    let mut data: Value = serde_json::from_str(text).map_err(|_| malformed())?;
    if negative(data.get("result")) || negative(data.get("status")) {
        return Ok(None);
    }
    for path in [
        "/channelList",
        "/data/channelList",
        "/courseList",
        "/data/courseList",
        "/result",
    ] {
        if let Some(Value::Array(rows)) = data.pointer_mut(path) {
            return Ok(Some(CatalogPage::Rows(std::mem::take(rows))));
        }
    }
    Err(malformed())
}

pub(crate) async fn read_catalog(client: &HbutClient) -> Result<Option<CatalogPage>, DynError> {
    let unavailable = |_| err_box("学习通课程接口暂时不可用，请稍后重试");
    let resp = client
        .client
        .get("https://mooc1-api.chaoxing.com/mycourse/backclazzdata?view=json&rss=1")
        .header("Accept", "application/json, text/plain, */*")
        .header("Referer", "https://i.chaoxing.com/base")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(unavailable)?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED || resp.url().path().contains("/login") {
        return Ok(None);
    }
    let body = resp
        .error_for_status()
        .map_err(unavailable)?
        .text()
        .await
        .map_err(unavailable)?;
    decode(body)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn transfers_actual_rows_and_keeps_supported_shapes() {
        for page in [
            json!({"result": 1, "channelList": [{"id": 7}]}),
            json!({"status": true, "data": {"channelList": [{"id": 7}]}}),
            json!({"data": {"courseList": [{"id": 7}]}}),
            json!({"courseList": [{"id": 7}]}),
            json!({"result": [{"id": 7}]}),
        ] {
            assert_eq!(
                decode(page.to_string()).unwrap(),
                Some(CatalogPage::Rows(vec![json!({"id": 7})]))
            );
        }
        assert_eq!(
            decode(r#"{"result": 1, "channelList":[]}"#.into()).unwrap(),
            Some(CatalogPage::Rows(Vec::new()))
        );
        let page = r#"<a href="/course?courseid=4&clazzid=7">语文</a>"#;
        assert_eq!(
            decode(page.into()).unwrap(),
            Some(CatalogPage::Html(page.into()))
        );
    }

    #[test]
    fn separates_expiry_from_unusable_responses() {
        for body in [
            r#"{"result":0,"channelList":[]}"#,
            r#"{"status":"false"}"#,
            r#"<form id="loginForm">"#,
        ] {
            assert_eq!(decode(body.into()).unwrap(), None);
        }
        for body in [
            "",
            "<html>稍后重试</html>",
            "{}",
            r#"{"status":true}"#,
            r#"{"channelList":{}}"#,
        ] {
            assert!(decode(body.into()).is_err());
        }
    }
}
