//! 仅上传至已验证的目标 origin。挑战、签名、请求体及服务端原始错误均不得进入日志。
use super::sign;
use base64::{
    engine::general_purpose::{STANDARD, STANDARD_NO_PAD},
    Engine as _,
};
use mini_hbut_core::identity::{device_key::DeviceKey, v2_signature::now_unix};
use mini_hbut_core::school_verify::flow::{
    device_id_for_key, is_hex_nonce, resolve_base, SCHOOL_VERIFY_ORIGIN,
};
use reqwest::{multipart, Client, Response};
use serde_json::{json, Value};
use std::future::Future;
use std::time::Duration;

const MAX_GZIP: usize = 1_048_576;
const MAX_META: usize = 64 * 1024;
const MAX_RESPONSE: usize = 32 * 1024;
const PATH: &str = "/school/diagnostic-logs";
#[derive(Debug)]
pub(super) struct Failure {
    pub code: &'static str,
    pub status: u16,
}
impl Failure {
    pub(super) fn new(code: &'static str, status: u16) -> Self {
        Self { code, status }
    }
    pub(super) fn json(&self) -> Value {
        // 稳定原因码、固定文案。绝不把错误体、reqwest::Error、cookie 或签名回送给渲染进程。
        let msg = match self.code {
            "DIAG_NO_LOCAL_LOGIN" => "请先使用真实学号登录，再提交问题报告。",
            "DIAG_BINDING_REQUIRED" => "当前设备尚未完成学号核验，请重新登录后再试。",
            "DIAG_DEVICE_REVOKED" => "当前设备绑定已撤销，请先重新绑定。",
            "DIAG_DEVICE_KEY_UNAVAILABLE" => "无法访问系统设备密钥，请检查系统凭据存储。",
            "DIAG_AUTH_FAILED" => "设备身份核验失败，请检查系统时间和登录状态。",
            "RATE_LIMITED" => "提交过于频繁，请稍后再试。",
            "MESSAGE_TOO_LONG" => "问题说明不能超过 2000 字。",
            "BUNDLE_TOO_LARGE" | "BUNDLE_EXPAND_TOO_LARGE" => "日志包过大，请缩短时间范围。",
            "BUNDLE_SHA_MISMATCH" => "日志包校验失败，请重新打包。",
            "DIAG_BAD_INPUT" => "问题报告格式不正确，请重新生成。",
            "DIAG_BAD_ORIGIN" | "DIAG_FORBIDDEN" => "此页面或地址不允许提交诊断报告。",
            "DIAG_NETWORK_ERROR" => "未能连接诊断服务，请检查网络后重试。",
            _ => "诊断服务暂未接受报告，请稍后重试。",
        };
        json!({"ok":false,"code":self.code,"message":msg,"http_status":self.status})
    }
    fn network(_: reqwest::Error) -> Self {
        Self::new("DIAG_NETWORK_ERROR", 503)
    }
    fn bad() -> Self {
        Self::new("DIAG_BAD_INPUT", 400)
    }
    fn response() -> Self {
        Self::new("DIAG_BAD_RESPONSE", 502)
    }
    fn server(status: u16, body: &Value) -> Self {
        let code = body.get("code").and_then(Value::as_str).unwrap_or("");
        Self::new(
            match code {
                "DIAG_BINDING_REQUIRED" => "DIAG_BINDING_REQUIRED",
                "DIAG_DEVICE_REVOKED" => "DIAG_DEVICE_REVOKED",
                "DIAG_AUTH_FAILED" => "DIAG_AUTH_FAILED",
                "BUNDLE_TOO_LARGE" => "BUNDLE_TOO_LARGE",
                "BUNDLE_EXPAND_TOO_LARGE" => "BUNDLE_EXPAND_TOO_LARGE",
                "MESSAGE_TOO_LONG" => "MESSAGE_TOO_LONG",
                "BUNDLE_SHA_MISMATCH" => "BUNDLE_SHA_MISMATCH",
                "RATE_LIMITED" => "RATE_LIMITED",
                _ if status == 429 => "RATE_LIMITED",
                _ => "DIAG_UPLOAD_FAILED",
            },
            status,
        )
    }
    pub(super) fn no_session() -> Self {
        Self::new("DIAG_NO_LOCAL_LOGIN", 401)
    }
}
pub(super) fn destination(raw: Option<&str>, debug: bool) -> Result<String, Failure> {
    let raw = raw.unwrap_or(SCHOOL_VERIFY_ORIGIN).trim();
    if !debug || raw.trim_end_matches('/') == SCHOOL_VERIFY_ORIGIN {
        return Ok(SCHOOL_VERIFY_ORIGIN.into());
    }
    let local = resolve_base(true, Some(raw));
    if local == SCHOOL_VERIFY_ORIGIN {
        return Err(Failure::new("DIAG_BAD_ORIGIN", 400));
    }
    Ok(local)
}
pub(super) fn http(base: &str) -> Result<Client, Failure> {
    let mut b = Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(22))
        .redirect(reqwest::redirect::Policy::none());
    if base != SCHOOL_VERIFY_ORIGIN {
        b = b.no_proxy();
    } else {
        b = b.https_only(true);
    }
    b.build().map_err(Failure::network)
}
pub(super) struct Bundle {
    meta: String,
    bytes: Vec<u8>,
    hash: String,
}
impl Bundle {
    pub(super) fn new(
        meta: String,
        raw: Option<Vec<u8>>,
        encoded: Option<String>,
    ) -> Result<Self, Failure> {
        if meta.len() > MAX_META {
            return Err(Failure::bad());
        }
        let m: Value = serde_json::from_str(&meta).map_err(|_| Failure::bad())?;
        if !m.is_object() {
            return Err(Failure::bad());
        }
        if let Some(msg) = m.get("user_message") {
            if msg.as_str().ok_or_else(Failure::bad)?.chars().count() > 2000 {
                return Err(Failure::new("MESSAGE_TOO_LONG", 400));
            }
        }
        let too_large = || Failure::new("BUNDLE_TOO_LARGE", 413);
        let bytes = match (raw, encoded) {
            (Some(v), None) => v,
            (None, Some(v)) => {
                if v.len() > MAX_GZIP.div_ceil(3) * 4 {
                    return Err(too_large());
                }
                STANDARD
                    .decode(&v)
                    .or_else(|_| STANDARD_NO_PAD.decode(&v))
                    .map_err(|_| Failure::bad())?
            }
            _ => return Err(Failure::bad()),
        };
        if bytes.len() > MAX_GZIP {
            return Err(too_large());
        }
        if bytes.len() < 18 || !bytes.starts_with(&[0x1f, 0x8b, 8]) || bytes[3] & 0xe0 != 0 {
            return Err(Failure::bad());
        }
        let hash = sign::sha(&bytes);
        if let Some(v) = m.get("bundle_sha256") {
            let s = v.as_str().ok_or_else(Failure::bad)?;
            if !s.is_empty() && s != hash {
                return Err(Failure::new("BUNDLE_SHA_MISMATCH", 400));
            }
        }
        Ok(Self { meta, bytes, hash })
    }
}

async fn response(mut res: Response) -> Result<(u16, Value), Failure> {
    let status = res.status().as_u16();
    if res
        .content_length()
        .is_some_and(|n| n > MAX_RESPONSE as u64)
    {
        return Err(Failure::response());
    }
    let mut data = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(Failure::network)? {
        if data.len() + chunk.len() > MAX_RESPONSE {
            return Err(Failure::response());
        }
        data.extend_from_slice(&chunk);
    }
    Ok((status, serde_json::from_slice(&data).unwrap_or(Value::Null)))
}
/// 学校核验复用官方状态机与同一设备密钥，传输仍用本模块已经钉死、禁重定向的连接。
/// 回环开发时该连接还明确禁用了系统代理，不能把核验 Cookie 送往第三方代理。
struct VerifyHttp<'a> {
    client: &'a Client,
    base: &'a str,
}
impl mini_hbut_core::identity::v2_service_client::V2Transport for VerifyHttp<'_> {
    fn post_json<'a>(
        &'a self,
        path: &'a str,
        body: Value,
    ) -> mini_hbut_core::identity::v2_service_client::BoxFuture<
        'a,
        Result<(u16, Value), mini_hbut_core::identity::v2_service_client::TransportError>,
    > {
        use mini_hbut_core::{
            identity::v2_service_client::TransportError,
            school_verify::flow::{NONCE_PATH, REQUEST_TIMEOUT, VERIFY_PATH},
        };
        Box::pin(async move {
            if path != NONCE_PATH && path != VERIFY_PATH {
                return Err(TransportError::Network("invalid_path".into()));
            }
            let response_raw = self
                .client
                .post(format!("{}{path}", self.base))
                .timeout(REQUEST_TIMEOUT)
                .json(&body)
                .send()
                .await
                .map_err(|_| TransportError::Network("network".into()))?;
            response(response_raw)
                .await
                .map_err(|_| TransportError::Decode("invalid_response".into()))
        })
    }
}
pub(super) async fn bind(
    client: &Client,
    base: &str,
    key: &DeviceKey,
    input: &mini_hbut_core::school_verify::flow::VerifyInput,
) -> Result<(), Failure> {
    use mini_hbut_core::school_verify::flow::{
        run_school_verify, FLOW_TIMEOUT, REASON_BAD_RESPONSE, REASON_CLIENT_TIMEOUT,
        REASON_NETWORK_ERROR,
    };
    let transport = VerifyHttp { client, base };
    let v = tokio::time::timeout(
        FLOW_TIMEOUT,
        run_school_verify(&transport, key, input, &now_unix),
    )
    .await
    .map_err(|_| Failure::new("DIAG_NETWORK_ERROR", 504))?;
    // verified/reused 才算通过；不读取 Casdoor 同步或资料建档状态。
    if v.ok {
        return Ok(());
    }
    match v.reason.as_deref() {
        Some(REASON_CLIENT_TIMEOUT) => Err(Failure::new("DIAG_NETWORK_ERROR", 504)),
        Some(REASON_NETWORK_ERROR) => Err(Failure::new("DIAG_NETWORK_ERROR", 503)),
        Some(REASON_BAD_RESPONSE) => Err(Failure::response()),
        _ if v.http_status == Some(429) => Err(Failure::new("RATE_LIMITED", 429)),
        _ => Err(Failure::new(
            "DIAG_BINDING_REQUIRED",
            v.http_status.filter(|n| *n >= 400).unwrap_or(403),
        )),
    }
}

async fn challenge(client: &Client, base: &str, device: &str) -> Result<String, Failure> {
    let res = client
        .post(format!("{base}{PATH}/nonce"))
        .json(&json!({"device_id":device}))
        .send()
        .await
        .map_err(Failure::network)?;
    let (s, b) = response(res).await?;
    if s != 200 {
        return Err(Failure::server(s, &b));
    }
    let n = b
        .get("nonce")
        .and_then(Value::as_str)
        .filter(|n| is_hex_nonce(n) && b["ok"] == true)
        .ok_or_else(Failure::response)?;
    Ok(n.to_string())
}
async fn post(
    client: &Client,
    base: &str,
    bundle: &Bundle,
    key: &DeviceKey,
    sid: &str,
    nonce: &str,
) -> Result<Value, Failure> {
    let ts = now_unix();
    let p = sign::proof(key, sid, nonce, ts, &bundle.hash);
    let file = multipart::Part::bytes(bundle.bytes.clone())
        .file_name("runtime.jsonl.gz")
        .mime_str("application/gzip")
        .map_err(|_| Failure::bad())?;
    let form = multipart::Form::new()
        .text("meta", bundle.meta.clone())
        .part("bundle", file);
    let res = client
        .post(format!("{base}{PATH}"))
        .header("X-Diag-Device-Id", p.device)
        .header("X-Diag-Student-Id", sid)
        .header("X-Diag-Key-Hash", p.key_hash)
        .header("X-Diag-Nonce", nonce)
        .header("X-Diag-Ts", ts.to_string())
        .header("X-Diag-Alg", "ed25519")
        .header("X-Diag-Signature", p.signature)
        .header("X-Diag-Public-Key-Jwk", p.jwk)
        .multipart(form)
        .send()
        .await
        .map_err(Failure::network)?;
    let (s, b) = response(res).await?;
    if s != 200 {
        return Err(Failure::server(s, &b));
    }
    let no = b["report_no"]
        .as_str()
        .filter(|n| {
            !n.is_empty()
                && n.len() <= 64
                && n.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
        .ok_or_else(Failure::response)?;
    let id = b["report_id"]
        .as_u64()
        .filter(|n| *n > 0)
        .ok_or_else(Failure::response)?;
    if b["ok"] != true {
        return Err(Failure::response());
    }
    Ok(
        json!({"ok":true,"report_no":no,"report_id":id,"duplicate":b["duplicate"].as_bool().unwrap_or(false)}),
    )
}
/// 只有上传（不是 nonce 端点）明确报告 403/未绑定才触发一次学校核验；新 nonce 再签一次。
pub(super) async fn submit<C, CF, V, VF>(
    client: &Client,
    base: &str,
    bundle: &Bundle,
    key: &DeviceKey,
    sid: &str,
    auto: bool,
    current: C,
    verify: V,
) -> Result<Value, Failure>
where
    C: Fn() -> CF,
    CF: Future<Output = bool>,
    V: FnOnce() -> VF,
    VF: Future<Output = Result<(), Failure>>,
{
    let device = device_id_for_key(key);
    let mut verify = Some(verify);
    let mut previous = None;
    loop {
        if !current().await {
            return Err(Failure::no_session());
        }
        let nonce = challenge(client, base, &device).await?;
        if previous.as_deref() == Some(nonce.as_str()) {
            return Err(Failure::new("DIAG_AUTH_FAILED", 401));
        }
        if !current().await {
            return Err(Failure::no_session());
        }
        match post(client, base, bundle, key, sid, &nonce).await {
            Ok(mut b) => {
                b["auth_via"] = json!(if previous.is_some() {
                    "school_verify"
                } else {
                    "existing_binding"
                });
                return Ok(b);
            }
            Err(e)
                if e.status == 403
                    && e.code == "DIAG_BINDING_REQUIRED"
                    && auto
                    && verify.is_some() =>
            {
                if let Some(run) = verify.take() {
                    run().await?;
                }
                previous = Some(nonce);
            }
            Err(e) => return Err(e),
        }
    }
}
