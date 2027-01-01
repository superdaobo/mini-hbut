//! 本人操作只签固定路径和实际发送的业务字符串，不对 IPC 暴露原始签名。
use super::flow::{device_id_for_key, is_hex_nonce, sanitize_reason, NONCE_PATH};
use crate::identity::{
    device_key::DeviceKey,
    v2_service_client::V2Transport,
    v2_signature::{now_unix, V2_ALG},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub struct AccountRequest {
    path: String,
    payload: String,
}

fn sensitive(value: &Value) -> bool {
    match value {
        Value::Object(map) => map.iter().any(|(k, v)| {
            matches!(
                k.to_ascii_lowercase().replace('_', "").as_str(),
                "studentid"
                    | "deviceid"
                    | "password"
                    | "cookie"
                    | "campuscookie"
                    | "signature"
                    | "publickeyjwk"
                    | "authorization"
                    | "sessionid"
            ) || sensitive(v)
        }),
        Value::Array(items) => items.iter().any(sensitive),
        _ => false,
    }
}

impl AccountRequest {
    pub fn new(action: &str, payload: Value) -> Result<Self, &'static str> {
        let fields: &[&str] = match action {
            "profile/get" | "grants/list" | "wechat/status" | "wechat/logout" => &[],
            "profile/update" => &["version", "nickname", "avatar_url", "bio"],
            "grants/revoke" => &["app_id", "revision"],
            "consent/inspect" => &["request_id", "code", "launch_app_id"],
            "consent/decide" => &[
                "request_id",
                "code",
                "launch_app_id",
                "revision",
                "decision",
            ],
            "wechat/preview" => &["pairing_code"],
            "wechat/confirm" => &["pairing_id", "scopes", "agree"],
            "wechat/pause" | "wechat/resume" | "wechat/unlink" => &["link_id"],
            "developer/action" => &[],
            _ => return Err("invalid_action"),
        };
        let map = payload.as_object().ok_or("invalid_payload")?;
        if sensitive(&payload)
            || (action != "developer/action" && map.keys().any(|k| !fields.contains(&k.as_str())))
            || (action == "consent/decide"
                && payload["decision"] == "resume"
                && payload["launch_app_id"].as_str().unwrap_or("").is_empty())
        {
            return Err("invalid_payload");
        }
        let payload = payload.to_string();
        if payload.len() > 64 * 1024 {
            return Err("payload_too_large");
        }
        let path = if action == "developer/action" {
            "/school/developer/action".to_owned()
        } else {
            format!("/school/account/v2/{action}")
        };
        Ok(Self { path, payload })
    }

    fn body(
        &self,
        key: &DeviceKey,
        sid: &str,
        nonce: &str,
        ts: i64,
    ) -> Result<Value, &'static str> {
        let device = device_id_for_key(key);
        let hash = format!("{:x}", Sha256::digest(self.payload.as_bytes()));
        let input = format!(
            "account-v2|{device}|{sid}|{}|{hash}|{nonce}|{ts}",
            self.path
        );
        let jwk = serde_json::to_string(&key.public_jwk()).map_err(|_| "signing_failed")?;
        Ok(json!({
            "device_id": device, "student_id": sid, "nonce": nonce, "ts": ts,
            "alg": V2_ALG, "public_key_jwk": jwk,
            "signature": URL_SAFE_NO_PAD.encode(key.sign(input.as_bytes())),
            "payload": self.payload,
        }))
    }

    pub async fn execute<F, Fut>(
        self,
        transport: &impl V2Transport,
        key: &DeviceKey,
        sid: &str,
        current: F,
    ) -> Result<Value, &'static str>
    where
        F: Fn() -> Fut,
        Fut: std::future::Future<Output = bool>,
    {
        let (status, reply) = transport
            .post_json(NONCE_PATH, json!({"device_id": device_id_for_key(key)}))
            .await
            .map_err(|_| "network_error")?;
        let nonce = reply["nonce"]
            .as_str()
            .filter(|n| status == 200 && reply["ok"] == true && is_hex_nonce(n))
            .ok_or("challenge_failed")?;
        if !current().await {
            return Err("account_changed");
        }
        let (status, result) = transport
            .post_json(&self.path, self.body(key, sid, nonce, now_unix())?)
            .await
            .map_err(|_| "network_error")?;
        if !current().await {
            return Err("account_changed");
        }
        if (200..300).contains(&status) && result["ok"] == true {
            return Ok(result);
        }
        let reason = result.get("reason").or_else(|| result.get("detail"));
        Ok(json!({"ok":false,"reason":sanitize_reason(reason)}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::identity::v2_service_client::{BoxFuture, TransportError};
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn fixed_routes_only() {
        for action in [
            "",
            "profile/get?",
            "/grants/list",
            "wechat/../get",
            "developer/get",
        ] {
            assert!(AccountRequest::new(action, json!({})).is_err());
        }
        for action in [
            "status", "preview", "confirm", "pause", "resume", "unlink", "logout",
        ] {
            let path = format!("wechat/{action}");
            assert_eq!(
                AccountRequest::new(&path, json!({})).unwrap().path,
                format!("/school/account/v2/{path}")
            );
        }
        assert_eq!(
            AccountRequest::new("developer/action", json!({}))
                .unwrap()
                .path,
            "/school/developer/action"
        );
        assert!(AccountRequest::new("profile/get", json!({"student_id":"other"})).is_err());
        assert!(
            AccountRequest::new("developer/action", json!({"data":[{"campusCookie":"x"}]}))
                .is_err()
        );
        assert!(AccountRequest::new("consent/decide", json!({"decision":"resume"})).is_err());
    }

    struct Mock(DeviceKey, AtomicUsize);
    impl V2Transport for Mock {
        fn post_json<'a>(
            &'a self,
            path: &'a str,
            body: Value,
        ) -> BoxFuture<'a, Result<(u16, Value), TransportError>> {
            Box::pin(async move {
                let nonce = "1".repeat(32);
                if self.1.fetch_add(1, Ordering::Relaxed) == 0 {
                    assert_eq!(path, NONCE_PATH);
                    return Ok((200, json!({"ok":true,"nonce":nonce})));
                }
                assert_eq!(path, "/school/account/v2/profile/update");
                let payload = body["payload"].as_str().unwrap();
                assert_eq!(
                    serde_json::from_str::<Value>(payload).unwrap(),
                    json!({"nickname":"星","version":0})
                );
                let hash = Sha256::digest(payload.as_bytes());
                let device = device_id_for_key(&self.0);
                let ts = body["ts"].as_i64().unwrap();
                let msg = format!("account-v2|{device}|0000000000|{path}|{hash:x}|{nonce}|{ts}");
                let sig = URL_SAFE_NO_PAD
                    .decode(body["signature"].as_str().unwrap())
                    .unwrap();
                self.0
                    .verify(msg.as_bytes(), &sig.try_into().unwrap())
                    .unwrap();
                Ok((409, json!({"detail":"version_conflict"})))
            })
        }
    }

    #[tokio::test]
    async fn exact_payload_and_switch_guards() {
        for until in 0..=2 {
            let mock = Mock(DeviceKey::generate(), AtomicUsize::new(0));
            let req = AccountRequest::new("profile/update", json!({"nickname":"星","version":0}))
                .unwrap();
            let result = req
                .execute(&mock, &mock.0, "0000000000", || async {
                    mock.1.load(Ordering::Relaxed) <= until
                })
                .await;
            if until < 2 {
                assert_eq!(result, Err("account_changed"));
                assert_eq!(mock.1.load(Ordering::Relaxed), until + 1);
            } else {
                assert_eq!(
                    result.unwrap(),
                    json!({"ok":false,"reason":"version_conflict"})
                );
            }
        }
    }
}
