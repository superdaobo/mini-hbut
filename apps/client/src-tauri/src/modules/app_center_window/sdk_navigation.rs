//! 普通应用仅能浏览本条目登记的来源；身份服务只开放授权页及其专用资源。
use serde_json::Value;
use url::Url;

use crate::modules::mini_app_container::{
    AUTH_ISSUER_ORIGIN, PLAYGROUND_APP_ID, PLAYGROUND_ORIGIN,
};

pub(super) struct Policy {
    origins: Vec<String>,
}

/// 一个窗口只消费一次目录点击。每次登录都要重新核验授权页，并单独匹配回执。
#[derive(Default)]
pub(super) struct LoginFlow {
    issuer_checked: bool,
    used_click: bool,
    pending: Option<(String, String)>,
}

impl LoginFlow {
    pub(super) fn check_issuer(&mut self, policy: &Policy, raw: &str) -> bool {
        self.issuer_checked = self.pending.is_none() && policy.issuer(raw);
        self.issuer_checked
    }

    pub(super) fn begin(&mut self, window_id: &str, request: String) -> Option<(String, bool)> {
        if !std::mem::take(&mut self.issuer_checked) || self.pending.is_some() {
            return None;
        }
        let from_click = !self.used_click;
        self.used_click = true;
        let ticket = if from_click {
            window_id.to_owned()
        } else {
            format!("{:032x}", rand::random::<u128>())
        };
        self.pending = Some((ticket.clone(), request));
        Some((ticket, from_click))
    }

    pub(super) fn request(&self, ticket: &str) -> Option<&str> {
        self.pending
            .as_ref()
            .filter(|(active, _)| active == ticket)
            .map(|(_, request)| request.as_str())
    }

    pub(super) fn complete(&mut self, ticket: &str) -> bool {
        self.pending
            .take_if(|(active, _)| active == ticket)
            .is_some()
    }
}

fn https(raw: &str) -> Option<Url> {
    if !raw.starts_with("https://")
        || raw.contains('\\')
        || raw.chars().any(|c| c.is_control() || c.is_whitespace())
        || raw[8..].split(['/', '?', '#']).next()?.contains('@')
    {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    // 不接受多重斜杠、编码主机名等在系统 URL 解析器之间可能解释不同的写法。
    let authority = raw[8..].split(['/', '?', '#']).next()?;
    let canonical = url.origin().ascii_serialization();
    let expected = canonical.strip_prefix("https://")?;
    (url.username().is_empty()
        && url.password().is_none()
        && (authority == expected || authority.strip_suffix(":443") == Some(expected)))
    .then_some(url)
}

impl Policy {
    // 只接受宿主刚拉取的目录。缓存或调用方的白名单不能扩大权限。
    pub(super) fn reviewed(catalog: &Value, id: &str, launch: &Url) -> Option<Self> {
        if catalog["ok"] != true || id == PLAYGROUND_APP_ID || id == "builtin-hbut-playground" {
            return None;
        }
        let mut entries = catalog["apps"]
            .as_array()?
            .iter()
            .filter(|e| e["app_id"] == id);
        let app = entries.next()?;
        if entries.next().is_some()
            || app["sdk_version"].as_u64() != Some(2)
            || !matches!(app["source"].as_str(), Some("manual" | "casdoor"))
            || app["login_mode"] == "builtin"
            || app["launch_url"] != launch.as_str()
        {
            return None;
        }
        let mut origins = Vec::new();
        for item in app["allowed_origins"].as_array()? {
            let raw = item.as_str()?;
            if https(raw)?.origin().ascii_serialization() != raw || raw == PLAYGROUND_ORIGIN {
                return None;
            }
            if raw != AUTH_ISSUER_ORIGIN {
                origins.push(raw.to_owned());
            }
        }
        let policy = Self { origins };
        policy.app_url(launch).then_some(policy)
    }

    fn app_url(&self, url: &Url) -> bool {
        self.origins.contains(&url.origin().ascii_serialization())
    }

    // WKNavigationDelegate 只负责页面导航，脚本和网络子资源另用内容规则约束。
    #[cfg(any(target_os = "ios", test))]
    pub(super) fn content_rules(&self) -> String {
        use serde_json::json;
        let mut rules = vec![json!({"trigger":{"url-filter":".*"},"action":{"type":"block"}})];
        let mut allow = |pattern: String| {
            rules.push(json!({
                "trigger": {"url-filter": pattern, "url-filter-is-case-sensitive": true},
                "action": {"type":"ignore-previous-rules"}
            }));
        };
        let escape = |origin: &str| {
            origin
                .replace('.', "\\.")
                .replace('[', "\\[")
                .replace(']', "\\]")
        };
        for origin in &self.origins {
            allow(format!("^{}/", escape(origin)));
        }
        for path in [
            "/authorize[?]",
            "/oidc/bridge/status/",
            "/oidc/bridge/assets/",
        ] {
            allow(format!("^{}{path}", escape(AUTH_ISSUER_ORIGIN)));
        }
        allow("^minihbut://school-login[?]".to_owned());
        Value::Array(rules).to_string()
    }

    pub(super) fn issuer(&self, raw: &str) -> bool {
        let Some(url) = https(raw) else {
            return false;
        };
        if url.origin().ascii_serialization() != AUTH_ISSUER_ORIGIN
            || url.path() != "/authorize"
            || url.fragment().is_some()
        {
            return false;
        }
        let mut redirects = url.query_pairs().filter(|(key, _)| key == "redirect_uri");
        let Some((_, callback)) = redirects.next() else {
            return false;
        };
        redirects.next().is_none() && https(&callback).is_some_and(|u| self.app_url(&u))
    }

    pub(super) fn allows(&self, raw: &str, resource: bool) -> bool {
        let Some(url) = https(raw) else {
            return false;
        };
        if self.app_url(&url) || self.issuer(raw) {
            return true;
        }
        resource
            && url.origin().ascii_serialization() == AUTH_ISSUER_ORIGIN
            && (url.path().starts_with("/oidc/bridge/assets/")
                || url.path().starts_with("/oidc/bridge/status/"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn entry() -> Value {
        json!({"app_id":"demo","sdk_version":2,"source":"manual",
            "launch_url":"https://demo.invalid/game","allowed_origins":["https://demo.invalid"]})
    }

    fn policy(apps: Value) -> Option<Policy> {
        Policy::reviewed(
            &json!({"ok":true,"apps":apps}),
            "demo",
            &Url::parse("https://demo.invalid/game").unwrap(),
        )
    }

    #[test]
    fn repeat_login_requires_fresh_issuer_and_manual_decision() {
        let p = policy(json!([entry()])).unwrap();
        let issuer =
            format!("{AUTH_ISSUER_ORIGIN}/authorize?redirect_uri=https%3A%2F%2Fdemo.invalid%2Fcb");
        let mut flow = LoginFlow::default();
        assert!(flow.begin("window", "fake".into()).is_none());
        assert!(flow.check_issuer(&p, &issuer));
        let (first, click) = flow.begin("window", "initial".into()).unwrap();
        assert!(click);
        assert_eq!(first, "window");
        assert!(!flow.check_issuer(&p, &issuer));
        assert!(flow.begin("window", "overlap".into()).is_none());
        assert!(flow.complete(&first));

        for next in ["relogin", "expired", "incremental"] {
            assert!(!flow.check_issuer(&p, "https://demo.invalid/authorize"));
            assert!(flow.begin("window", next.into()).is_none());
            assert!(flow.check_issuer(&p, &issuer));
            let (ticket, click) = flow.begin("window", next.into()).unwrap();
            assert!(!click);
            assert_eq!(ticket.len(), 32);
            assert_eq!(flow.request(&first), None);
            assert!(!flow.complete(&first));
            assert_eq!(flow.request(&ticket), Some(next));
            assert!(flow.complete(&ticket));
            assert!(!flow.complete(&ticket));
        }
    }

    #[test]
    fn requires_unique_reviewed_registration() {
        assert!(policy(json!([])).is_none());
        assert!(policy(json!([entry(), entry()])).is_none());
        for (key, value) in [
            ("sdk_version", json!("2")),
            ("sdk_version", json!(null)),
            ("launch_url", json!("https://demo.invalid/other")),
            ("source", json!("builtin")),
            ("allowed_origins", json!([PLAYGROUND_ORIGIN])),
        ] {
            let mut changed = entry();
            changed[key] = value;
            assert!(policy(json!([changed])).is_none());
        }
    }

    #[test]
    fn content_filters_start_closed_and_match_whole_origins() {
        let p = policy(json!([entry()])).unwrap();
        let rules: Value = serde_json::from_str(&p.content_rules()).unwrap();
        assert_eq!(rules[0]["action"]["type"], "block");
        assert_eq!(
            rules[1]["trigger"]["url-filter"],
            r"^https://demo\.invalid/"
        );
        assert_eq!(rules[1]["action"]["type"], "ignore-previous-rules");
    }

    #[test]
    fn restricts_top_level_and_issuer_callback() {
        let p = policy(json!([entry()])).unwrap();
        let issuer =
            format!("{AUTH_ISSUER_ORIGIN}/authorize?redirect_uri=https%3A%2F%2Fdemo.invalid%2Fcb");
        assert!(p.issuer(&issuer));
        assert!(p.allows("https://demo.invalid/cb", false));
        assert!(!p.issuer(&format!("{issuer}&redirect_uri=https://demo.invalid")));
        assert!(!p.issuer(&issuer.replace("demo.invalid", "evil.invalid")));
        let poll = format!("{AUTH_ISSUER_ORIGIN}/oidc/bridge/status/id");
        assert!(p.allows(&poll, true));
        assert!(!p.allows(&poll, false));
        for blocked in [
            "http://demo.invalid",
            "https://demo.invalid.evil",
            "https://demo.invalid:8443",
            "https:////demo.invalid/",
            "https://%64emo.invalid/",
            "https://user@demo.invalid/",
            "minihbut://school-login",
            PLAYGROUND_ORIGIN,
            AUTH_ISSUER_ORIGIN,
        ] {
            assert!(!p.allows(blocked, false));
        }
    }
}
