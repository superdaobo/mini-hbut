//! 学号核验钉死 origin 的纯 HTTP 传输层与环境辅助（#1482：零 Tauri 依赖）。

use std::time::Duration;

use serde_json::Value;

use crate::identity::errors::IdentityError;
use crate::identity::v2_service_client::{BoxFuture, TransportError, V2Transport};

use super::flow::{ALLOW_LOCAL_ENV, REQUEST_TIMEOUT};

/// 钉死 origin 的 reqwest 传输：带超时、**不跟随重定向**（防止被 307/308 带着 cookie 转去别的主机）。
pub struct SchoolVerifyTransport {
    base: String,
    http: reqwest::Client,
}

impl SchoolVerifyTransport {
    pub fn new(base: &str) -> Result<Self, String> {
        // 同一可信服务的详情、挑战和本人请求共用连接。客户端不持有 Cookie 或认证头。
        static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
        let base = base.trim_end_matches('/').to_string();
        if let Some(http) = CLIENT.get() {
            return Ok(Self {
                base,
                http: http.clone(),
            });
        }
        let http = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .connect_timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| e.to_string())?;
        let http = CLIENT.get_or_init(|| http).clone();
        Ok(Self { base, http })
    }
}

impl V2Transport for SchoolVerifyTransport {
    fn post_json<'a>(
        &'a self,
        path: &'a str,
        body: Value,
    ) -> BoxFuture<'a, Result<(u16, Value), TransportError>> {
        Box::pin(async move {
            let resp = self
                .http
                .post(format!("{}{}", self.base, path))
                .json(&body)
                .send()
                .await
                .map_err(|e| TransportError::Network(e.without_url().to_string()))?;
            let status = resp.status().as_u16();
            let text = resp
                .text()
                .await
                .map_err(|e| TransportError::Decode(e.without_url().to_string()))?;
            // 非 JSON（例如入口 502 页面）按「无字段」处理，由流程层映射成稳定原因码
            Ok((status, serde_json::from_str(&text).unwrap_or(Value::Null)))
        })
    }
}

pub fn allow_local_service() -> bool {
    cfg!(debug_assertions)
        && std::env::var(ALLOW_LOCAL_ENV)
            .map(|v| v.trim() == "1")
            .unwrap_or(false)
}

pub fn session_student_id() -> Result<String, IdentityError> {
    crate::db::get_latest_user_session(crate::DB_FILENAME)
        .map_err(|e| IdentityError::Internal(format!("读取本地会话失败：{e}")))?
        .map(|s| s.student_id.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or(IdentityError::NoLocalLogin)
}
