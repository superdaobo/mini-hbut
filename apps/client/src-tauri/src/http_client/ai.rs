//! AI 会话仅在本次登录的内存中复用。切号后创建独立缓存，旧请求不能写入新账号。
//! 系统登录、课表等共用的客户端锁不参与这里的网络等待。
use super::HbutClient;
use crate::db;
use entry::{default_template, entry_token, load_template, with_token};
use exchange::{
    fetch_blade_auth, follow_redirect_for_entry, get_entry_url_via_hub, verify_cached_ai_auth,
};
use reqwest::{Client, Url};
use serde_json::Value;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

mod entry;
mod exchange;

type Auth = (String, String);
type Error = Box<dyn std::error::Error + Send + Sync>;
const HUB: &str = "https://hub.17wanxiao.com/bsacs/dklight.action?state=bjdk_hbgy_dk_echar";

#[derive(Default, Clone)]
pub(super) struct SessionCache(Arc<Mutex<Option<CachedSession>>>);

struct CachedSession {
    account: String,
    auth: Auth,
    checked: Instant,
}

fn open_url(redirect: &str, token: &str) -> Result<String, url::ParseError> {
    let mut url = Url::parse("https://code.hbut.edu.cn/server/third/open")?;
    url.query_pairs_mut()
        .append_pair("redirectUrl", redirect)
        .append_pair("accessToken", token);
    Ok(url.to_string())
}

async fn exchange_entry(client: &Client, template: &Url, entry: &str) -> Option<Auth> {
    let token = entry_token(entry)?;
    let preferred = with_token(template, &token);
    if let Some(auth) = exchange_url(client, &preferred).await {
        return Some((token, auth));
    }
    if preferred == entry {
        return None;
    }
    exchange_url(client, entry).await.map(|auth| (token, auth))
}

async fn exchange_url(client: &Client, url: &str) -> Option<String> {
    fetch_blade_auth(client, url)
        .await
        .ok()
        .filter(|auth| !auth.is_empty())
}

// Use the same checked redirect paths for the existing and refreshed campus sessions.
async fn exchange_campus_session(
    client: &Client,
    direct: &Client,
    template: &Url,
    token: &str,
    try_direct: bool,
) -> Result<Option<Auth>, Error> {
    if token.trim().is_empty() {
        return Ok(None);
    }
    if let Some(entry) = get_entry_url_via_hub(direct, token).await? {
        if let Some(result) = exchange_entry(client, template, &entry).await {
            return Ok(Some(result));
        }
    }
    for redirect in [HUB, template.as_str()] {
        let url = open_url(redirect, token)?;
        if let Some(entry) = follow_redirect_for_entry(direct, &url).await? {
            if let Some(result) = exchange_entry(client, template, &entry).await {
                return Ok(Some(result));
            }
        }
    }
    if try_direct {
        if let Some(auth) = exchange_url(client, &with_token(template, token)).await {
            return Ok(Some((token.into(), auth)));
        }
    }
    Ok(None)
}

impl HbutClient {
    fn ai_account(&self) -> Option<&str> {
        self.user_info
            .as_ref()
            .map(|user| user.student_id.trim())
            .filter(|id| !id.is_empty() && *id != "__latest__")
    }

    pub(crate) fn same_ai_session(&self, current: &Self) -> bool {
        self.ai_account().is_some()
            && self.ai_account() == current.ai_account()
            && Arc::ptr_eq(&self.ai_session.0, &current.ai_session.0)
    }

    pub async fn init_ai_session(&mut self) -> Result<Auth, Error> {
        self.init_ai_session_with_params()
            .await
            .map(|(auth, _)| auth)
    }

    pub(crate) async fn init_ai_session_with_params(
        &mut self,
    ) -> Result<(Auth, Option<Value>), Error> {
        let started = Instant::now();
        let account = self.ai_account().ok_or("请先登录当前账号")?.to_owned();
        let cache = self.ai_session.clone();
        let mut slot = cache.0.lock().await;
        if let Some(saved) = slot.as_mut().filter(|saved| saved.account == account) {
            if saved.checked >= started {
                return Ok((saved.auth.clone(), None));
            }
            if let Some(params) =
                verify_cached_ai_auth(&self.client, &saved.auth.0, &saved.auth.1).await
            {
                saved.checked = Instant::now();
                return Ok((saved.auth.clone(), Some(params)));
            }
        }
        *slot = None;
        let auth = self.start_ai_session(&account).await.map_err(|error| {
            // reqwest includes the complete request URL by default.
            match error.downcast::<reqwest::Error>() {
                Ok(error) => Box::new(error.without_url()) as Error,
                Err(error) => error,
            }
        })?;
        *slot = Some(CachedSession {
            account,
            auth: auth.clone(),
            checked: Instant::now(),
        });
        Ok((auth, None))
    }

    async fn start_ai_session(&mut self, account: &str) -> Result<Auth, Error> {
        if self.electricity_token.is_none() {
            if let Ok(Some(session)) = db::get_user_session_async(crate::DB_FILENAME, account).await
            {
                if !session.one_code_token.trim().is_empty() {
                    let expires_at =
                        chrono::DateTime::parse_from_rfc3339(&session.token_expires_at)
                            .ok()
                            .map(|dt| dt.with_timezone(&chrono::Utc));
                    let refresh =
                        (!session.refresh_token.trim().is_empty()).then_some(session.refresh_token);
                    self.set_electricity_session(session.one_code_token, refresh, expires_at);
                }
            }
        }
        let template = tokio::task::spawn_blocking(|| {
            std::env::current_dir()
                .ok()
                .and_then(|dir| load_template(&dir))
        })
        .await
        .ok()
        .flatten()
        .or_else(default_template)
        .ok_or("无法解析助手入口配置")?;
        let jump_url = "https://code.hbut.edu.cn/server/auth/host/open?host=28&org=2";
        let direct_client = Client::builder()
            .cookie_store(true)
            .cookie_provider(Arc::clone(&self.cookie_jar))
            .redirect(reqwest::redirect::Policy::none())
            .danger_accept_invalid_certs(Self::insecure_tls_allowed())
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
            .timeout(Duration::from_secs(30))
            .build()?;
        let existing = self
            .electricity_token
            .clone()
            .filter(|token| !token.trim().is_empty());
        if let Some(token) = &existing {
            if let Some(auth) = exchange_url(&self.client, &with_token(&template, token)).await {
                return Ok((token.clone(), auth));
            }
        }
        if let Some(entry) = follow_redirect_for_entry(&direct_client, jump_url).await? {
            if let Some(result) = exchange_entry(&self.client, &template, &entry).await {
                return Ok(result);
            }
        }

        // 2) 通过已有电费/一码通 token 走 third/open
        //
        // #1334 BUG-1：原实现用 `GET /server/auth/getLoginUser`（实测**恒 404**）反查 accessToken，
        // 两处分支都拿不到值，纯属无效请求。
        // 关键事实：`electricity_token` 就是 code 服务 `POST /server/auth/getToken` 签发的 accessToken，
        // 与 AI 需要的 `third/open?accessToken=` 是同一个令牌 —— 直接复用即可，无需再探测。
        let mut access_token = self.electricity_token.clone().unwrap_or_default();

        // 备用：尝试 One Code getToken（尽量不触发频繁登录）
        if access_token.is_empty() {
            if let Ok(one_code) = self.get_one_code_token().await {
                access_token = one_code
                    .get("resultData")
                    .and_then(|v| v.get("accessToken"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
            }
        }

        if access_token.is_empty() {
            access_token = self.ensure_electricity_token().await.unwrap_or_default();
        }

        if access_token.is_empty() {
            return Err("获取 AI 会话 accessToken 失败".into());
        }
        if let Some(result) = exchange_campus_session(
            &self.client,
            &direct_client,
            &template,
            &access_token,
            existing.as_ref() != Some(&access_token),
        )
        .await?
        {
            return Ok(result);
        }

        if let Ok(bundle) = self.get_electricity_token().await {
            if let Some(result) = exchange_campus_session(
                &self.client,
                &direct_client,
                &template,
                &bundle.access_token,
                true,
            )
            .await?
            {
                return Ok(result);
            }
        }
        Err("未能从重定向地址中获取令牌".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::http_client::IdentityRole;

    fn activate(client: &mut HbutClient, id: &str) {
        client
            .activate_saved_account_session(id, "", "", "", "", "", IdentityRole::Student, &[])
            .unwrap();
    }

    #[tokio::test]
    async fn anonymous_sessions_do_not_consult_a_previous_login() {
        let mut client = HbutClient::for_test();
        assert!(client.init_ai_session().await.is_err());
        activate(&mut client, "__latest__");
        assert!(client.init_ai_session().await.is_err());
    }

    #[tokio::test]
    async fn delayed_responses_cannot_repopulate_another_login() {
        let mut client = HbutClient::for_test();
        activate(&mut client, "fixture-a");
        let old = client.clone();
        assert!(old.same_ai_session(&client));
        activate(&mut client, "fixture-b");
        assert!(!old.same_ai_session(&client));
        *old.ai_session.0.lock().await = Some(CachedSession {
            account: "fixture-a".into(),
            auth: ("x".into(), "y".into()),
            checked: Instant::now(),
        });
        assert!(client.ai_session.0.lock().await.is_none());
        activate(&mut client, "fixture-a");
        assert!(!old.same_ai_session(&client));
        assert!(client.ai_session.0.lock().await.is_none());
    }
}
