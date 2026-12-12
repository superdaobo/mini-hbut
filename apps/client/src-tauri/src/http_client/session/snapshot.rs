//! 会话文件仅用于本机恢复与后台检查。公开的 Cookie DTO 不包含本地归属信息。

use super::*;

// 本地后台任务用它校验快照归属。摘要只用于区分账号，不是授权凭据。
fn snapshot_account_hash(scope: &str) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(scope.trim().as_bytes()))
}

fn snapshot_matches_account(json: &serde_json::Value, scope: &str) -> bool {
    !scope.trim().is_empty()
        && json.get("accountHash").and_then(|v| v.as_str())
            == Some(snapshot_account_hash(scope).as_str())
}

impl HbutClient {
    pub(super) fn cookie_snapshot_path() -> Option<PathBuf> {
        Self::app_data_dir().map(|dir| dir.join("hbut_cookie_snapshot.json"))
    }

    fn legacy_cookie_snapshot_path() -> Option<PathBuf> {
        std::env::current_dir()
            .ok()
            .map(|dir| dir.join("hbut_cookie_snapshot.json"))
    }

    /// 将 Cookie 快照写入本地文件（tmp+rename 原子写，避免写一半被读取，见 #550）
    pub fn save_cookie_snapshot_to_file(&self) {
        self.write_cookie_snapshot(None);
    }

    pub(crate) fn save_account_snapshot(&self, scope: &str) {
        self.write_cookie_snapshot(Some(scope));
    }

    fn account_snapshot(&self, scope: Option<&str>) -> serde_json::Value {
        let mut payload = self.get_cookie_snapshot();
        // 只有本次确认的账号与客户端会话一致时才可用于后台任务。
        let verified = self.user_info.as_ref().map(|u| u.student_id.trim());
        if let Some(sid) = scope
            .map(str::trim)
            .filter(|s| self.is_logged_in && !s.is_empty() && Some(*s) == verified)
        {
            payload["accountHash"] = snapshot_account_hash(sid).into();
        }
        payload
    }

    fn write_cookie_snapshot(&self, scope: Option<&str>) {
        use std::io::Write;
        let Some(path) = Self::cookie_snapshot_path() else {
            return;
        };
        let Some(parent) = path.parent() else { return };
        let Ok(mut temp) = tempfile::NamedTempFile::new_in(parent) else {
            return;
        };
        if serde_json::to_writer(&mut temp, &self.account_snapshot(scope)).is_ok()
            && temp.flush().is_ok()
        {
            let _ = temp.persist(&path);
        }
    }

    pub fn load_cookie_snapshot_from_file(&mut self) {
        self.load_snapshot_for(None);
    }

    pub(super) fn load_snapshot_for(&mut self, scope: Option<&str>) {
        let primary = Self::cookie_snapshot_path();
        let legacy = Self::legacy_cookie_snapshot_path();
        let path = primary
            .as_ref()
            .filter(|p| p.exists())
            .cloned()
            .or_else(|| legacy.as_ref().filter(|p| p.exists()).cloned());
        let path = match path {
            Some(p) => p,
            None => return,
        };
        let text = match std::fs::read_to_string(&path) {
            Ok(t) => t,
            Err(_) => return,
        };
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) {
            self.restore_snapshot_payload(&json, scope);
        }
    }

    fn restore_snapshot_payload(&mut self, json: &serde_json::Value, scope: Option<&str>) {
        // 指定账号时不能回退到归属不明的历史文件。匿名的旧版迁移路径保持兼容。
        if scope.is_some_and(|s| !snapshot_matches_account(json, s)) {
            return;
        }
        // 新格式：按 session_cookie_domains 的 key 存
        for (key, origin, domain_attr) in Self::session_cookie_domains() {
            let raw = json.get(*key).and_then(|v| v.as_str()).unwrap_or("").trim();
            if raw.is_empty() {
                continue;
            }
            if let Ok(url) = Url::parse(origin) {
                for (name, value) in parse_cookie_pairs(raw) {
                    self.cookie_jar.add_cookie_str(
                        &format!("{}={}; Domain={}; Path=/", name, value, domain_attr),
                        &url,
                    );
                }
                if domain_attr.contains("chaoxing") {
                    self.prefer_chaoxing_jwxt = true;
                }
            }
        }
        // 旧格式兜底
        let code = json
            .get("code")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let auth = json
            .get("auth")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let jwxt = json
            .get("jwxt")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let cx = json
            .get("chaoxing_jwxt")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let _ = self.restore_cookie_snapshot_extended(code, auth, jwxt, cx);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_restore_for_known_account_ignores_other_or_legacy_snapshots() {
        let mut client = HbutClient::new_unhydrated();
        let origin = "https://jwxt.hbut.edu.cn";
        let mut sample = serde_json::json!({"jwxt": "fixture=ok"});
        client.restore_snapshot_payload(&sample, Some("fixture-a"));
        assert!(client.cookie_header_for_origin(origin).is_empty());
        sample["accountHash"] = snapshot_account_hash("fixture-b").into();
        client.restore_snapshot_payload(&sample, Some("fixture-a"));
        assert!(client.cookie_header_for_origin(origin).is_empty());
        client.restore_snapshot_payload(&sample, Some("fixture-b"));
        assert_eq!(client.cookie_header_for_origin(origin), "fixture=ok");
    }

    #[test]
    fn only_explicit_matching_session_can_produce_a_scoped_snapshot() {
        let mut client = HbutClient::new_unhydrated();
        let scope = "fixture-a";
        client.user_info = Some(UserInfo {
            student_id: scope.to_owned(),
            ..Default::default()
        });
        client.is_logged_in = false;
        assert!(!snapshot_matches_account(
            &client.account_snapshot(Some(scope)),
            scope
        ));
        client.is_logged_in = true;
        let bound = client.account_snapshot(Some(scope));
        assert_eq!(
            bound["accountHash"],
            "06ada57c26aa5cf429e9f2c0a99e3e4a42daecd45fc4c955d7c1399ab4227ae8"
        );
        assert!(snapshot_matches_account(&bound, " fixture-a "));
        assert!(!snapshot_matches_account(&bound, "fixture-b"));
        assert!(!snapshot_matches_account(&bound, ""));
        assert!(client.account_snapshot(None).get("accountHash").is_none());
        assert!(client
            .account_snapshot(Some("fixture-b"))
            .get("accountHash")
            .is_none());
        assert!(client.get_cookie_snapshot().get("accountHash").is_none());
    }
}
