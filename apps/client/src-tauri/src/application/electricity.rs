//! Shared account reads for the local bridge and native client.
//! A session is tied to one login, even if a user signs back into the same account.

use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use reqwest::{cookie::Jar, Client};
use serde_json::Value;

use super::{ApplicationContext, ApplicationError, ApplicationErrorKind};
use crate::{attach_sync_time, db, http_client::HbutClient};

const CACHE: &str = "electricity_cache";

pub(crate) struct ElectricityReadService {
    context: ApplicationContext,
}

pub(crate) struct MeterScope {
    pub(crate) owner: String,
    cookies: Arc<Jar>,
    selections: Arc<crate::http_client::MeterSelections>,
    revision: Option<u64>,
}

// Keep only the HTTP handle and the short-lived token needed by this operation.
pub(crate) struct MeterTransport {
    pub(crate) client: Client,
    pub(crate) token: String,
}

fn changed() -> ApplicationError {
    ApplicationError::unauthorized("当前账号已切换，请重新加载电费")
}

impl MeterScope {
    pub(crate) fn begin_trend(&mut self, selected_by_user: bool) {
        self.revision = Some(if selected_by_user {
            self.selections
                .revision
                .fetch_add(1, Ordering::AcqRel)
                .wrapping_add(1)
        } else {
            self.selections.revision.load(Ordering::Acquire)
        });
    }

    pub(crate) async fn binding_guard(&self) -> tokio::sync::MutexGuard<'_, ()> {
        self.selections.binding.lock().await
    }

    fn verify(&self, active: &HbutClient) -> Result<(), ApplicationError> {
        if self
            .revision
            .is_some_and(|revision| revision != self.selections.revision.load(Ordering::Acquire))
        {
            return Err(ApplicationError::validation("宿舍选择已更改"));
        }
        if active.active_account_id() != Some(self.owner.as_str())
            || !Arc::ptr_eq(&self.cookies, &active.cookie_jar)
        {
            return Err(changed());
        }
        Ok(())
    }
}

impl MeterTransport {
    fn cached(active: &HbutClient, rejected: Option<&str>) -> Option<Self> {
        let token = active.get_cached_electricity_token_fast()?;
        if Some(token.as_str()) == rejected {
            return None;
        }
        Some(Self {
            client: active.client.clone(),
            token,
        })
    }
}

impl ElectricityReadService {
    pub(crate) fn new(context: ApplicationContext) -> Self {
        Self { context }
    }

    pub(crate) async fn scope(
        &self,
        requested: Option<&str>,
    ) -> Result<MeterScope, ApplicationError> {
        let handle = self.context.client_handle();
        let active = handle.read().await;
        let owner = active
            .active_account_id()
            .ok_or_else(|| ApplicationError::unauthorized("请先登录"))?;
        if requested
            .map(str::trim)
            .is_some_and(|sid| !sid.is_empty() && sid != owner)
        {
            return Err(changed());
        }
        Ok(MeterScope {
            owner: owner.to_owned(),
            cookies: active.cookie_jar.clone(),
            selections: active.meter_selections.clone(),
            revision: None,
        })
    }

    pub(crate) async fn check(&self, scope: &MeterScope) -> Result<(), ApplicationError> {
        let handle = self.context.client_handle();
        let active = handle.read().await;
        scope.verify(&active)
    }

    pub(crate) async fn transport(
        &self,
        scope: &MeterScope,
        rejected: Option<&str>,
    ) -> Result<MeterTransport, ApplicationError> {
        let handle = self.context.client_handle();
        {
            let active = handle.read().await;
            scope.verify(&active)?;
            if let Some(ready) = MeterTransport::cached(&active, rejected) {
                return Ok(ready);
            }
        }
        // Only token recovery mutates the shared client. A simultaneous balance
        // or trend request may already have refreshed it while we were queued.
        let mut active = handle.write().await;
        scope.verify(&active)?;
        if let Some(ready) = MeterTransport::cached(&active, rejected) {
            return Ok(ready);
        }
        if rejected.is_some() && active.get_electricity_session().0.as_deref() == rejected {
            active.invalidate_cached_electricity_token();
        }
        let token = active
            .ensure_electricity_token()
            .await
            .map_err(|_| ApplicationError::network("暂时无法连接一码通"))?;
        scope.verify(&active)?;
        persist_tokens_at(self.context.db_path(), &active);
        Ok(MeterTransport {
            client: active.client.clone(),
            token,
        })
    }

    pub(crate) async fn account(
        &self,
        payload: Value,
        requested: Option<&str>,
    ) -> Result<Value, ApplicationError> {
        let scope = self.scope(requested).await?;
        self.account_for(&scope, &payload).await
    }

    pub(crate) async fn account_for(
        &self,
        scope: &MeterScope,
        payload: &Value,
    ) -> Result<Value, ApplicationError> {
        if !payload.is_object() {
            return Err(ApplicationError::validation("房间参数无效"));
        }
        let result = self.fetch(scope, payload).await;
        self.finish(scope, payload, result).await
    }

    async fn fetch(&self, scope: &MeterScope, payload: &Value) -> Result<Value, ApplicationError> {
        let transport = self.transport(scope, None).await?;
        let mut result =
            HbutClient::read_electricity_account(&transport.client, &transport.token, payload)
                .await;
        if rejected_token(&result) {
            let retry = self.transport(scope, Some(&transport.token)).await?;
            result =
                HbutClient::read_electricity_account(&retry.client, &retry.token, payload).await;
        }
        result.map_err(|_| ApplicationError::network("暂时无法获取电费余额"))
    }

    async fn finish(
        &self,
        scope: &MeterScope,
        payload: &Value,
        result: Result<Value, ApplicationError>,
    ) -> Result<Value, ApplicationError> {
        let key = format!("{}:acct:{}", scope.owner, payload);
        let handle = self.context.client_handle();
        let active = handle.read().await;
        scope.verify(&active)?;
        let path = self.context.db_path();
        match result {
            Ok(data) => {
                let data = attach_sync_time(data, &chrono::Local::now().to_rfc3339(), false);
                if cacheable_reading(&data) {
                    let _ = db::save_cache(path, CACHE, &key, &data);
                }
                Ok(data)
            }
            Err(error) if error.kind == ApplicationErrorKind::Network => {
                if let Ok(Some((data, time))) = db::get_cache(path, CACHE, &key) {
                    if cacheable_reading(&data) {
                        return Ok(attach_sync_time(data, &time, true));
                    }
                }
                Err(error)
            }
            Err(error) => Err(error),
        }
    }
}

fn rejected_token(result: &Result<Value, reqwest::Error>) -> bool {
    match result {
        Err(error) => error
            .status()
            .is_some_and(|status| matches!(status.as_u16(), 401 | 403)),
        Ok(data) => {
            let msg = data["message"]
                .as_str()
                .unwrap_or_default()
                .to_ascii_lowercase();
            data["success"] == false
                && (msg.contains("token") || msg.contains("授权") || msg.contains("authentication"))
        }
    }
}

fn cacheable_reading(data: &Value) -> bool {
    data["success"] == true
        && data["resultData"]["templateList"]
            .as_array()
            .is_some_and(|items| {
                items.iter().any(|item| {
                    matches!(item["code"].as_str(), Some("balance" | "quantity"))
                        && item["value"]
                            .as_f64()
                            .or_else(|| item["value"].as_str()?.trim().parse().ok())
                            .is_some_and(f64::is_finite)
                })
            })
}

pub(crate) fn persist_tokens_at(path: &Path, client: &HbutClient) {
    let student_id = match client.user_info.as_ref() {
        Some(info) => info.student_id.clone(),
        None => return,
    };
    let (token_opt, refresh_opt, expires_opt) = client.get_electricity_session();
    let token = match token_opt {
        Some(t) if !t.trim().is_empty() => t,
        _ => return,
    };
    let refresh_token = refresh_opt.unwrap_or_default();
    let expires_at = expires_opt.map(|dt| dt.to_rfc3339()).unwrap_or_default();
    let _ = db::save_electricity_tokens(path, &student_id, &token, &refresh_token, &expires_at);
}

#[cfg(test)]
mod tests;
