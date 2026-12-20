//! 入口模板只决定固定服务的显示参数。账号材料只能来自本次会话。
use reqwest::Url;
use std::path::Path;

const DEFAULT_TEMPLATE: &str = "https://virtualhuman2h5.59wanmei.com/digitalPeople3/index.html?NCPNavBarAlpha=0&customerServiceConfId=122&response_type=code&identityTypeCode=null&flag=bjdk_hbgy_dk_echar&hidden=true&isBindEcard=true&customerCode=2002135&force_login=false&client_id=c20653ee0dd54a8faca19fb127680714";
const ENTRY_HOST: &str = "virtualhuman2h5.59wanmei.com";
const ENTRY_PATH: &str = "/digitalPeople3/index.html";

fn is_endpoint(url: &Url, host: &str, path: &str) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some(host)
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.path() == path
}

pub(super) fn is_hub_dklight(input: &str) -> bool {
    Url::parse(input)
        .is_ok_and(|url| is_endpoint(&url, "hub.17wanxiao.com", "/bsacs/dklight.action"))
}

pub(super) fn is_entry(input: &str) -> bool {
    Url::parse(input).is_ok_and(|url| is_endpoint(&url, ENTRY_HOST, ENTRY_PATH))
}

pub(super) fn entry_token(input: &str) -> Option<String> {
    if !is_entry(input) {
        return None;
    }
    token_parameter(input)
}

pub(super) fn token_parameter(input: &str) -> Option<String> {
    let url = Url::parse(input).ok()?;
    let mut tokens = url.query_pairs().filter(|(key, _)| key == "token");
    let token = tokens.next()?.1.trim().to_string();
    if token.is_empty() || tokens.next().is_some() {
        return None;
    }
    Some(token)
}

pub(super) fn with_token(template: &Url, token: &str) -> String {
    let mut url = template.clone();
    url.query_pairs_mut().append_pair("token", token);
    url.to_string()
}

pub(super) fn default_template() -> Option<Url> {
    Url::parse(DEFAULT_TEMPLATE).ok()
}

fn sanitize_template(raw: &str) -> Option<Url> {
    let url = Url::parse(raw.trim()).ok()?;
    if !is_endpoint(&url, ENTRY_HOST, ENTRY_PATH) {
        return None;
    }
    let defaults = default_template()?;
    let mut result = defaults.clone();
    result.set_query(None);
    // Never trust a credential or nested redirect from a downloaded or local template.
    // Limit overrides to display preferences. Tenant and OAuth parameters stay pinned.
    for (key, fallback) in defaults.query_pairs() {
        let value = match key.as_ref() {
            "NCPNavBarAlpha" => url
                .query_pairs()
                .find(|(k, v)| k == &key && matches!(v.as_ref(), "0" | "1")),
            "hidden" => url
                .query_pairs()
                .find(|(k, v)| k == &key && matches!(v.as_ref(), "true" | "false")),
            _ => None,
        };
        result
            .query_pairs_mut()
            .append_pair(&key, &value.map(|(_, v)| v).unwrap_or(fallback));
    }
    Some(result)
}

pub(super) fn load_template(start: &Path) -> Option<Url> {
    for dir in start.ancestors().take(7) {
        let path = dir.join("remote_config.json");
        if !path
            .metadata()
            .is_ok_and(|meta| meta.is_file() && meta.len() <= 1_048_576)
        {
            continue;
        }
        let Some(config) = std::fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        else {
            continue;
        };
        if let Some(template) = config
            .get("ai_entry_url_template")
            .and_then(|v| v.as_str())
            .and_then(sanitize_template)
        {
            return Some(template);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn template_never_replays_credentials_or_untrusted_destinations() {
        let endpoint = format!("https://{ENTRY_HOST}{ENTRY_PATH}");
        let raw = format!("{endpoint}?token=old&hidden=false&client_id=old&next=old#old");
        let template = sanitize_template(&raw).unwrap();
        assert!(template.as_str().contains("hidden=false"));
        assert!(!template.as_str().contains("old"));
        assert!(!template.as_str().contains("token="));
        let with = with_token(&template, "sample&value+1");
        assert_eq!(entry_token(&with).as_deref(), Some("sample&value+1"));
        assert!(entry_token(&format!("{with}&token=ambiguous")).is_none());
        for url in [
            format!("{endpoint}/other"),
            format!("http://{ENTRY_HOST}{ENTRY_PATH}"),
            format!("https://{ENTRY_HOST}.example.org{ENTRY_PATH}"),
            format!("https://user@{ENTRY_HOST}{ENTRY_PATH}"),
            format!("https://{ENTRY_HOST}:8888{ENTRY_PATH}"),
        ] {
            assert!(sanitize_template(&url).is_none());
            assert!(entry_token(&format!("{url}?token=old")).is_none());
        }
    }

    #[test]
    fn startup_ignores_old_capture_and_cache_files() {
        let dir = tempfile::tempdir().unwrap();
        for file in ["ai_entry_url_cache.json", "captured_requests.json"] {
            std::fs::write(
                dir.path().join(file),
                format!(r#"{{"entry_url":"{DEFAULT_TEMPLATE}&token=old"}}"#),
            )
            .unwrap();
        }
        std::fs::write(
            dir.path().join("remote_config.json"),
            format!(r#"{{"ai_entry_url_template":"{DEFAULT_TEMPLATE}&token=old"}}"#),
        )
        .unwrap();
        let template = load_template(dir.path()).unwrap();
        assert_eq!(template, default_template().unwrap());
    }
}
