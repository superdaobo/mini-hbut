//! #1442：无感静默 Casdoor 建号与会话签发/刷新（零按钮、零浏览器跳转、零授权弹窗）。
//!
//! 跨仓契约（与 `mini-hbut-student-auth#56` 严格字节级对齐）：
//! - Base URL：复用 [`crate::school_verify::flow::resolve_school_verify_base`]
//!   （Release 钉死 `https://mini.hbut.site`，Debug + 显式开关允许本地回环）；
//! - Nonce：`POST {base}/school/verify/nonce` `{"device_id":"mhsv-..."}` → `{ok:true, nonce:"<32hex>"}`；
//! - 签发：`POST {base}/school/session/issue`，Canonical `session-v1|<device_id>|<student_id>|<nonce>|<ts>`；
//! - 刷新：`POST {base}/school/session/refresh`，Canonical
//!   `session-refresh-v1|<device_id>|<student_id>|<sha256_hex(refresh_token)>|<nonce>|<ts>`；
//!   遇 HTTP 401（如 `refresh_token_invalid`）时静默回落一次 `issue`（最多 1 次，防循环）。
//!
//! 安全基线：
//! - 权威学号仅从本地已登录态读取（`AppState` / `db::get_latest_user_session`），绝不接受前端传入；
//! - AT/RT/id_token/签名/cookie 永不进入日志与 `identity_silent_bootstrap` 返回体；
//! - 读取 keyring 会话时强校验 `session.student_id == 当前权威学号`，不匹配立即清理防串号；
//! - HTTP 客户端禁用重定向（`Policy::none()`）并设严格超时（≤12s），任何网络/5xx/超时均静默降级。

use std::time::Duration;

use base64::{engine::general_purpose, Engine as _};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::State;

use crate::app_state::AppState;
use crate::school_verify::command::SchoolVerifyTransport;
use crate::school_verify::flow::{
    allow_local_school_verify, device_id_for_key, is_hex_nonce, platform_supports_device_signing,
    resolve_school_verify_base, run_school_verify, sanitize_reason, VerifyInput, NONCE_PATH,
};

use super::device_key::{DeviceKey, DeviceKeyStore, PublicJwk};
use super::errors::IdentityError;
use super::oidc_core::is_oidc_disabled;
use super::oidc_session::{OidcSession, OidcSessionStore};
use super::sign_canonical::{is_valid_device_id, mask_student_id};
use super::v2_service_client::V2Transport;
use super::v2_signature::now_unix;

/// 无弹窗会话签发端点路径。
pub const SESSION_ISSUE_PATH: &str = "/school/session/issue";
/// 无弹窗会话刷新端点路径。
pub const SESSION_REFRESH_PATH: &str = "/school/session/refresh";

/// 签发 Canonical 前缀（UTF-8 无尾换行）。
pub const SESSION_ISSUE_CANONICAL_PREFIX: &str = "session-v1";
/// 刷新 Canonical 前缀（UTF-8 无尾换行）。
pub const SESSION_REFRESH_CANONICAL_PREFIX: &str = "session-refresh-v1";
/// 协议冻结的算法标识（小写，与 `student-auth#56` 严格对齐）。
pub const SESSION_POP_ALG: &str = "ed25519";

/// 单次 HTTP 请求超时（≤12s，确保不长时间占用后台任务）。
pub const SILENT_HTTP_TIMEOUT: Duration = Duration::from_secs(12);
/// 完整静默建号流程（含 B1 学籍核验 + 会话签发）总时限。
pub const SILENT_BOOTSTRAP_FLOW_TIMEOUT: Duration = Duration::from_secs(60);
/// 会话仍新鲜的安全边距（秒），与 `oidc_commands` 保持一致。
pub const SILENT_FRESH_MARGIN_SECONDS: i64 = 30;

pub const STATUS_CACHED: &str = "cached";
pub const STATUS_REFRESHED: &str = "refreshed";
pub const STATUS_ISSUED: &str = "issued";
pub const STATUS_UNSUPPORTED: &str = "unsupported";
pub const STATUS_SESSION_MISSING: &str = "session_missing";
pub const STATUS_FAILED: &str = "failed";

/// `identity_silent_bootstrap` 返回体（仅脱敏状态；绝不携带 AT/RT/id_token）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SilentBootstrapPayload {
    pub ok: bool,
    /// `cached` | `refreshed` | `issued` | `unsupported` | `session_missing` | `failed`
    pub status: String,
    pub reason: Option<String>,
    pub student_id: Option<String>,
    pub exp: Option<i64>,
}

impl SilentBootstrapPayload {
    pub fn ok(status: &str, student_id: String, exp: i64) -> Self {
        Self {
            ok: true,
            status: status.to_string(),
            reason: None,
            student_id: Some(student_id),
            exp: Some(exp),
        }
    }

    pub fn failed(reason: &str) -> Self {
        Self {
            ok: false,
            status: STATUS_FAILED.to_string(),
            reason: Some(reason.to_string()),
            student_id: None,
            exp: None,
        }
    }

    pub fn unsupported() -> Self {
        Self {
            ok: false,
            status: STATUS_UNSUPPORTED.to_string(),
            reason: Some("unsupported_platform".to_string()),
            student_id: None,
            exp: None,
        }
    }

    pub fn session_missing() -> Self {
        Self {
            ok: false,
            status: STATUS_SESSION_MISSING.to_string(),
            reason: Some("session_missing".to_string()),
            student_id: None,
            exp: None,
        }
    }
}

/// 设备 PoP 签名证明（仅公开材料 + 签名；不含私钥与 RT 明文）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SilentSessionProof {
    pub device_id: String,
    pub student_id: String,
    pub nonce: String,
    pub ts: i64,
    pub alg: String,
    pub public_key_jwk: PublicJwk,
    pub signature: String,
    pub canonical: String,
    /// 仅刷新签名时存在：`sha256_hex(refresh_token)`（小写 64 位 hex）。
    pub refresh_token_sha256: Option<String>,
}

/// 静默会话 HTTP 层错误分类（不透传任何 token 原文）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SilentHttpError {
    Network(String),
    BadResponse(String),
    Rejected { status: u16, reason: String },
    Signing(String),
}

impl SilentHttpError {
    pub fn reason_code(&self) -> &str {
        match self {
            Self::Network(_) => "network_error",
            Self::BadResponse(_) => "bad_response",
            Self::Rejected { reason, .. } => reason.as_str(),
            Self::Signing(_) => "signing_failed",
        }
    }
}

/// 读取 keyring 会话时的统一结果（内含跨账号防串号护栏）。
pub(crate) enum SessionLookup {
    Present(OidcSession),
    Absent,
    Unavailable,
}

/// 读取 keyring 会话并强校验与当前权威学号一致；若异号则立即清空旧会话并返回 `Absent`。
pub(crate) fn load_session_checked(
    sessions: &OidcSessionStore,
    expected_student_id: Option<&str>,
) -> SessionLookup {
    match sessions.load() {
        Err(_) => SessionLookup::Unavailable,
        Ok(None) => SessionLookup::Absent,
        Ok(Some(session)) => {
            if let Some(expected) = expected_student_id.map(str::trim).filter(|s| !s.is_empty()) {
                if session.student_id != expected {
                    log::warn!("[identity] OIDC 会话学号与当前登录不一致，已立即清理防串号");
                    let _ = sessions.delete();
                    return SessionLookup::Absent;
                }
            }
            SessionLookup::Present(session)
        }
    }
}

/// 供 `oidc_commands` 调用静默刷新时的细分结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum SilentCommandRefreshError {
    /// 当前平台不支持设备签名或本机无设备密钥（可按需回退显式 OIDC token 端点）。
    NotApplicable,
    /// 网络/超时失败。
    Network,
    /// 服务端拒绝或响应畸形。
    Failed,
}

fn sha256_hex(input: &str) -> String {
    let digest = Sha256::digest(input.as_bytes());
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn assert_pipe_field(name: &str, value: &str) -> Result<(), IdentityError> {
    if value.is_empty() {
        return Err(IdentityError::InvalidInput(format!("{name} 不能为空")));
    }
    if value.contains('|') {
        return Err(IdentityError::InvalidInput(format!(
            "{name} 含非法分隔符 '|'"
        )));
    }
    Ok(())
}

/// 构建签发 Canonical：`session-v1|<device_id>|<student_id>|<nonce>|<ts>`（UTF-8 无尾换行）。
pub fn build_session_issue_canonical(
    device_id: &str,
    student_id: &str,
    nonce: &str,
    ts: i64,
) -> Result<String, IdentityError> {
    assert_pipe_field("device_id", device_id)?;
    assert_pipe_field("student_id", student_id)?;
    assert_pipe_field("nonce", nonce)?;
    if ts < 0 {
        return Err(IdentityError::InvalidInput("ts 不能为负".to_string()));
    }
    Ok(format!(
        "{SESSION_ISSUE_CANONICAL_PREFIX}|{device_id}|{student_id}|{nonce}|{ts}"
    ))
}

/// 构建刷新 Canonical：`session-refresh-v1|<device_id>|<student_id>|<sha256_hex(rt)>|<nonce>|<ts>`。
pub fn build_session_refresh_canonical(
    device_id: &str,
    student_id: &str,
    refresh_token: &str,
    nonce: &str,
    ts: i64,
) -> Result<(String, String), IdentityError> {
    assert_pipe_field("device_id", device_id)?;
    assert_pipe_field("student_id", student_id)?;
    assert_pipe_field("nonce", nonce)?;
    if refresh_token.is_empty() {
        return Err(IdentityError::InvalidInput(
            "refresh_token 不能为空".to_string(),
        ));
    }
    if ts < 0 {
        return Err(IdentityError::InvalidInput("ts 不能为负".to_string()));
    }
    let rt_hash = sha256_hex(refresh_token);
    let canonical = format!(
        "{SESSION_REFRESH_CANONICAL_PREFIX}|{device_id}|{student_id}|{rt_hash}|{nonce}|{ts}"
    );
    Ok((canonical, rt_hash))
}

/// 生成 `/school/session/issue` 设备 PoP 签名证明。
pub fn sign_session_issue_proof(
    key: &DeviceKey,
    device_id: &str,
    student_id: &str,
    nonce: &str,
    ts: i64,
) -> Result<SilentSessionProof, IdentityError> {
    let canonical = build_session_issue_canonical(device_id, student_id, nonce, ts)?;
    let sig = key.sign(canonical.as_bytes());
    let signature = general_purpose::URL_SAFE_NO_PAD.encode(sig);
    Ok(SilentSessionProof {
        device_id: device_id.to_string(),
        student_id: student_id.to_string(),
        nonce: nonce.to_string(),
        ts,
        alg: SESSION_POP_ALG.to_string(),
        public_key_jwk: key.public_jwk(),
        signature,
        canonical,
        refresh_token_sha256: None,
    })
}

/// 生成 `/school/session/refresh` 设备 PoP 签名证明（RT 仅以 sha256 进入 canonical）。
pub fn sign_session_refresh_proof(
    key: &DeviceKey,
    device_id: &str,
    student_id: &str,
    refresh_token: &str,
    nonce: &str,
    ts: i64,
) -> Result<SilentSessionProof, IdentityError> {
    let (canonical, rt_hash) =
        build_session_refresh_canonical(device_id, student_id, refresh_token, nonce, ts)?;
    let sig = key.sign(canonical.as_bytes());
    let signature = general_purpose::URL_SAFE_NO_PAD.encode(sig);
    Ok(SilentSessionProof {
        device_id: device_id.to_string(),
        student_id: student_id.to_string(),
        nonce: nonce.to_string(),
        ts,
        alg: SESSION_POP_ALG.to_string(),
        public_key_jwk: key.public_jwk(),
        signature,
        canonical,
        refresh_token_sha256: Some(rt_hash),
    })
}

/// 本地自验签发/刷新 PoP 证明（形状 + 一致性 + Ed25519 密码学验签）。
pub fn verify_session_proof(proof: &SilentSessionProof) -> bool {
    if proof.alg != SESSION_POP_ALG
        || proof.ts < 0
        || proof.device_id.is_empty()
        || proof.student_id.is_empty()
        || proof.nonce.is_empty()
        || proof.public_key_jwk.kty != "OKP"
        || proof.public_key_jwk.crv != "Ed25519"
    {
        return false;
    }
    let parts: Vec<&str> = proof.canonical.split('|').collect();
    match &proof.refresh_token_sha256 {
        None => {
            if parts.len() != 5
                || parts[0] != SESSION_ISSUE_CANONICAL_PREFIX
                || parts[1] != proof.device_id
                || parts[2] != proof.student_id
                || parts[3] != proof.nonce
                || parts[4] != proof.ts.to_string()
            {
                return false;
            }
        }
        Some(rt_hash) => {
            let hash_ok = rt_hash.len() == 64
                && rt_hash
                    .chars()
                    .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase());
            if !hash_ok
                || parts.len() != 6
                || parts[0] != SESSION_REFRESH_CANONICAL_PREFIX
                || parts[1] != proof.device_id
                || parts[2] != proof.student_id
                || parts[3] != rt_hash
                || parts[4] != proof.nonce
                || parts[5] != proof.ts.to_string()
            {
                return false;
            }
        }
    }
    let Ok(raw_sig) = general_purpose::URL_SAFE_NO_PAD.decode(proof.signature.as_bytes()) else {
        return false;
    };
    let Ok(sig_bytes) = raw_sig.as_slice().try_into() else {
        return false;
    };
    DeviceKey::verify_with_public_key(
        &proof.public_key_jwk.x,
        proof.canonical.as_bytes(),
        &sig_bytes,
    )
    .is_ok()
}

/// 构建静默会话专用 HTTP 客户端：严格禁重定向 + 超时 ≤12s。
pub fn build_silent_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(SILENT_HTTP_TIMEOUT)
        .connect_timeout(Duration::from_secs(6))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())
}

/// 校验服务端返回的 `issuer`：生产必须 `https://`；debug + `allow_local` 允许本机回环 `http://`。
pub fn validate_session_issuer(raw: &str, allow_local: bool) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parsed = url::Url::parse(trimmed).ok()?;
    if !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return None;
    }
    let scheme_ok = match parsed.scheme() {
        "https" => true,
        "http" => {
            cfg!(debug_assertions)
                && allow_local
                && matches!(parsed.host_str(), Some("127.0.0.1") | Some("localhost"))
        }
        _ => false,
    };
    if !scheme_ok {
        return None;
    }
    Some(trimmed.trim_end_matches('/').to_string())
}

async fn post_json(
    client: &reqwest::Client,
    base_url: &str,
    path: &str,
    body: &Value,
) -> Result<(u16, Value), SilentHttpError> {
    let url = format!("{}{}", base_url.trim_end_matches('/'), path);
    let resp = client
        .post(&url)
        .json(body)
        .send()
        .await
        .map_err(|e| SilentHttpError::Network(e.without_url().to_string()))?;
    let status = resp.status().as_u16();
    let text = resp
        .text()
        .await
        .map_err(|e| SilentHttpError::BadResponse(e.without_url().to_string()))?;
    let parsed: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    Ok((status, parsed))
}

/// 从 `student-auth` 获取绑定本设备的一次性 32 位小写 hex nonce。
pub async fn fetch_nonce(
    client: &reqwest::Client,
    base_url: &str,
    device_id: &str,
) -> Result<String, SilentHttpError> {
    let (status, body) = post_json(
        client,
        base_url,
        NONCE_PATH,
        &json!({ "device_id": device_id }),
    )
    .await?;
    if status != 200 {
        return Err(SilentHttpError::Rejected {
            status,
            reason: sanitize_reason(body.get("reason")),
        });
    }
    let ok = body.get("ok").and_then(Value::as_bool) == Some(true);
    let nonce = body
        .get("nonce")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    if !ok || !is_hex_nonce(&nonce) {
        return Err(SilentHttpError::BadResponse("nonce 响应非法".to_string()));
    }
    Ok(nonce)
}

#[allow(clippy::too_many_arguments)]
fn parse_session_response(
    status: u16,
    body: &Value,
    expected_student_id: &str,
    fallback_refresh_token: Option<&str>,
    fallback_id_token: Option<&str>,
    fallback_student_name: Option<&str>,
    now: i64,
    allow_local: bool,
) -> Result<OidcSession, SilentHttpError> {
    if status != 200 {
        return Err(SilentHttpError::Rejected {
            status,
            reason: sanitize_reason(body.get("reason")),
        });
    }
    if body.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(SilentHttpError::BadResponse("ok 非 true".to_string()));
    }
    let access_token = body
        .get("access_token")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| SilentHttpError::BadResponse("access_token 缺失".to_string()))?
        .to_string();
    let resp_student_id = body
        .get("student_id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| SilentHttpError::BadResponse("student_id 缺失".to_string()))?;
    if resp_student_id != expected_student_id {
        return Err(SilentHttpError::BadResponse(
            "student_id 不匹配".to_string(),
        ));
    }
    let issuer_raw = body
        .get("issuer")
        .and_then(Value::as_str)
        .ok_or_else(|| SilentHttpError::BadResponse("issuer 缺失".to_string()))?;
    let issuer = validate_session_issuer(issuer_raw, allow_local)
        .ok_or_else(|| SilentHttpError::BadResponse("issuer 非法".to_string()))?;
    let exp = match body.get("exp").and_then(Value::as_i64) {
        Some(v) if v > now => v,
        _ => match body.get("expires_in").and_then(Value::as_i64) {
            Some(delta) if delta > 0 => now.saturating_add(delta),
            _ => {
                return Err(SilentHttpError::BadResponse(
                    "exp/expires_in 非法".to_string(),
                ))
            }
        },
    };
    let refresh_token = body
        .get("refresh_token")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| fallback_refresh_token.map(str::to_string));
    let id_token = body
        .get("id_token")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| fallback_id_token.map(str::to_string))
        .unwrap_or_default();
    let client_id = body
        .get("client_id")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default()
        .to_string();
    let student_name = body
        .get("student_name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            fallback_student_name
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        });
    Ok(OidcSession {
        access_token,
        refresh_token,
        id_token,
        student_id: resp_student_id.to_string(),
        student_name,
        exp,
        iat: now,
        issuer,
        client_id,
    })
}

/// 调用 `POST /school/session/issue` 签发正式 Casdoor 会话（零弹窗）。
#[allow(clippy::too_many_arguments)]
pub async fn request_session_issue(
    client: &reqwest::Client,
    base_url: &str,
    key: &DeviceKey,
    device_id: &str,
    student_id: &str,
    student_name: Option<&str>,
    now: i64,
    allow_local: bool,
) -> Result<OidcSession, SilentHttpError> {
    let nonce = fetch_nonce(client, base_url, device_id).await?;
    let proof = sign_session_issue_proof(key, device_id, student_id, &nonce, now)
        .map_err(|e| SilentHttpError::Signing(e.to_string()))?;
    if !verify_session_proof(&proof) {
        return Err(SilentHttpError::Signing("签发签名自验失败".to_string()));
    }
    let req_body = json!({
        "device_id": proof.device_id,
        "student_id": proof.student_id,
        "nonce": proof.nonce,
        "ts": proof.ts,
        "alg": proof.alg,
        "public_key_jwk": proof.public_key_jwk,
        "signature": proof.signature,
    });
    let (status, resp_body) = post_json(client, base_url, SESSION_ISSUE_PATH, &req_body).await?;
    parse_session_response(
        status,
        &resp_body,
        student_id,
        None,
        None,
        student_name,
        now,
        allow_local,
    )
}

/// 调用 `POST /school/session/refresh` 使用 RT + 设备 PoP 刷新会话。
#[allow(clippy::too_many_arguments)]
pub async fn request_session_refresh(
    client: &reqwest::Client,
    base_url: &str,
    key: &DeviceKey,
    device_id: &str,
    session: &OidcSession,
    refresh_token: &str,
    now: i64,
    allow_local: bool,
) -> Result<OidcSession, SilentHttpError> {
    let nonce = fetch_nonce(client, base_url, device_id).await?;
    let proof = sign_session_refresh_proof(
        key,
        device_id,
        &session.student_id,
        refresh_token,
        &nonce,
        now,
    )
    .map_err(|e| SilentHttpError::Signing(e.to_string()))?;
    if !verify_session_proof(&proof) {
        return Err(SilentHttpError::Signing("刷新签名自验失败".to_string()));
    }
    let req_body = json!({
        "device_id": proof.device_id,
        "student_id": proof.student_id,
        "refresh_token": refresh_token,
        "nonce": proof.nonce,
        "ts": proof.ts,
        "alg": proof.alg,
        "public_key_jwk": proof.public_key_jwk,
        "signature": proof.signature,
    });
    let (status, resp_body) = post_json(client, base_url, SESSION_REFRESH_PATH, &req_body).await?;
    let mut next = parse_session_response(
        status,
        &resp_body,
        &session.student_id,
        Some(refresh_token),
        Some(&session.id_token),
        session.student_name.as_deref(),
        now,
        allow_local,
    )?;
    if next.client_id.is_empty() {
        next.client_id = session.client_id.clone();
    }
    Ok(next)
}

/// 通过 `student-auth` 刷新既有会话：
/// - 有 `refresh_token` → 先调 `/school/session/refresh`；
/// - 若服务端返回 401（RT 已轮换/失效），静默回落一次 `/school/session/issue`（最多 1 次，防循环）；
/// - 无 `refresh_token` → 直接尝试一次 `/school/session/issue`；
/// - 强校验新会话学号等于原会话学号。
pub async fn refresh_via_student_auth(
    session: &OidcSession,
    key: &DeviceKey,
    base_url: &str,
    client: &reqwest::Client,
    now: i64,
    allow_local: bool,
) -> Result<OidcSession, SilentHttpError> {
    let device_id = device_id_for_key(key);
    if !is_valid_device_id(&device_id) {
        return Err(SilentHttpError::Signing("device_id 非法".to_string()));
    }
    let next = match session
        .refresh_token
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(rt) => match request_session_refresh(
            client,
            base_url,
            key,
            &device_id,
            session,
            rt,
            now,
            allow_local,
        )
        .await
        {
            Ok(refreshed) => refreshed,
            Err(SilentHttpError::Rejected { status: 401, .. }) => {
                // RT 已失效/被轮换：当前 B1 绑定仍有效时静默回落一次 issue（最多 1 次）
                log::info!(
                    "[identity] silent_session refresh 返回 401，回落一次 issue student={}",
                    mask_student_id(&session.student_id)
                );
                request_session_issue(
                    client,
                    base_url,
                    key,
                    &device_id,
                    &session.student_id,
                    session.student_name.as_deref(),
                    now,
                    allow_local,
                )
                .await?
            }
            Err(err) => return Err(err),
        },
        None => {
            request_session_issue(
                client,
                base_url,
                key,
                &device_id,
                &session.student_id,
                session.student_name.as_deref(),
                now,
                allow_local,
            )
            .await?
        }
    };
    if next.student_id != session.student_id {
        return Err(SilentHttpError::BadResponse(
            "刷新结果学号不一致".to_string(),
        ));
    }
    Ok(next)
}

/// 静默引导核心编排（依赖注入，便于 `wiremock` 与单测完整覆盖）。
#[allow(clippy::too_many_arguments)]
pub async fn bootstrap_silent_session_core<T: V2Transport + ?Sized>(
    sessions: &OidcSessionStore,
    key: &DeviceKey,
    verify_transport: &T,
    http_client: &reqwest::Client,
    base_url: &str,
    input: &VerifyInput,
    now: &(dyn Fn() -> i64 + Send + Sync),
    allow_local: bool,
) -> SilentBootstrapPayload {
    let device_id = device_id_for_key(key);
    if !is_valid_device_id(&device_id) {
        return SilentBootstrapPayload::failed("signing_failed");
    }
    // 1) 检查本地 keyring 既有会话：异号立刻清掉防串号；同号新鲜直接短路；同号过期先尝试 refresh
    match sessions.load() {
        Err(_) => return SilentBootstrapPayload::failed("secure_storage_unavailable"),
        Ok(Some(existing)) => {
            if existing.student_id != input.student_id {
                log::warn!(
                    "[identity] silent_bootstrap 检测到异号旧会话，立即清理 old={} current={}",
                    mask_student_id(&existing.student_id),
                    mask_student_id(&input.student_id)
                );
                let _ = sessions.delete();
            } else {
                let ts = now();
                if existing.exp > ts + SILENT_FRESH_MARGIN_SECONDS {
                    return SilentBootstrapPayload::ok(
                        STATUS_CACHED,
                        existing.student_id,
                        existing.exp,
                    );
                }
                if existing
                    .refresh_token
                    .as_deref()
                    .is_some_and(|s| !s.trim().is_empty())
                {
                    if let Ok(refreshed) = refresh_via_student_auth(
                        &existing,
                        key,
                        base_url,
                        http_client,
                        ts,
                        allow_local,
                    )
                    .await
                    {
                        if refreshed.student_id == input.student_id {
                            return match sessions.save(&refreshed) {
                                Ok(()) => SilentBootstrapPayload::ok(
                                    STATUS_REFRESHED,
                                    refreshed.student_id,
                                    refreshed.exp,
                                ),
                                Err(_) => {
                                    SilentBootstrapPayload::failed("secure_storage_unavailable")
                                }
                            };
                        }
                    }
                }
            }
        }
        Ok(None) => {}
    }

    // 2) 完整 B1 学籍核验（先不带 cookie 试 180 天复用，遇 campus_cookie_required 再附带内存裁剪 cookie）
    let verify = run_school_verify(verify_transport, key, input, now).await;
    if !verify.ok {
        let reason = verify.reason.as_deref().unwrap_or("school_verify_failed");
        return SilentBootstrapPayload::failed(reason);
    }

    // 3) 调 POST /school/session/issue 签发正式 Casdoor 会话并写入 keyring
    let student_name =
        (!input.student_name.trim().is_empty()).then_some(input.student_name.as_str());
    let issued = match request_session_issue(
        http_client,
        base_url,
        key,
        &device_id,
        &input.student_id,
        student_name,
        now(),
        allow_local,
    )
    .await
    {
        Ok(session) => session,
        Err(err) => return SilentBootstrapPayload::failed(err.reason_code()),
    };
    if issued.student_id != input.student_id {
        return SilentBootstrapPayload::failed("student_id_mismatch");
    }
    match sessions.save(&issued) {
        Ok(()) => SilentBootstrapPayload::ok(STATUS_ISSUED, issued.student_id, issued.exp),
        Err(_) => SilentBootstrapPayload::failed("secure_storage_unavailable"),
    }
}

/// 从本地权威登录态解析当前学号（绝不信任前端入参）：
/// 优先内存中当前已认证 `client.user_info.student_id`，冷启未加载时回退 `db::get_latest_user_session`。
pub(crate) async fn resolve_authoritative_student_id(state: &AppState) -> Option<String> {
    let from_mem = {
        let client = state.client.read().await;
        client
            .user_info
            .as_ref()
            .map(|u| u.student_id.trim().to_string())
            .filter(|s| !s.is_empty())
    };
    if from_mem.is_some() {
        return from_mem;
    }
    crate::db::get_latest_user_session(crate::DB_FILENAME)
        .ok()
        .flatten()
        .map(|s| s.student_id.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// 供 `oidc_commands` 使用的静默刷新桥接：加载已有设备密钥并通过 `student-auth` 刷新（401 回落 1 次 issue）。
pub(crate) async fn refresh_session_via_student_auth_command(
    session: &OidcSession,
    now: i64,
) -> Result<OidcSession, SilentCommandRefreshError> {
    if !platform_supports_device_signing(std::env::consts::OS) {
        return Err(SilentCommandRefreshError::NotApplicable);
    }
    let key = match tauri::async_runtime::spawn_blocking(|| DeviceKeyStore::real().load()).await {
        Ok(Ok(Some(key))) => key,
        _ => return Err(SilentCommandRefreshError::NotApplicable),
    };
    let client = build_silent_http_client().map_err(|_| SilentCommandRefreshError::Network)?;
    let base_url = resolve_school_verify_base();
    let allow_local = allow_local_school_verify();
    refresh_via_student_auth(session, &key, &base_url, &client, now, allow_local)
        .await
        .map_err(|err| match err {
            SilentHttpError::Network(_) => SilentCommandRefreshError::Network,
            _ => SilentCommandRefreshError::Failed,
        })
}

/// Tauri 命令 `identity_silent_bootstrap`：
/// 后台静默完成 B1 学籍核验 + Casdoor 幂等建号/换票并持久化到系统安全存储（keyring）。
/// 永不弹窗、永不阻塞核心教务；任何异常折叠为 `Ok(SilentBootstrapPayload)`。
#[tauri::command]
pub(crate) async fn identity_silent_bootstrap(
    state: State<'_, AppState>,
) -> Result<SilentBootstrapPayload, String> {
    if !platform_supports_device_signing(std::env::consts::OS) {
        return Ok(SilentBootstrapPayload::unsupported());
    }
    if is_oidc_disabled() {
        return Ok(SilentBootstrapPayload::failed("oidc_disabled"));
    }
    let Some(student_id) = resolve_authoritative_student_id(&state).await else {
        return Ok(SilentBootstrapPayload::session_missing());
    };
    let (student_name, campus_cookie) = {
        let client = state.client.read().await;
        let name = client
            .user_info
            .as_ref()
            .map(|u| u.student_name.trim().to_string())
            .unwrap_or_default();
        (name, client.school_session_cookie_header())
    };
    let key =
        match tauri::async_runtime::spawn_blocking(|| DeviceKeyStore::real().create_if_missing())
            .await
        {
            Ok(Ok(key)) => key,
            _ => return Ok(SilentBootstrapPayload::failed("device_key_unavailable")),
        };
    let base_url = resolve_school_verify_base();
    let allow_local = allow_local_school_verify();
    let verify_transport = match SchoolVerifyTransport::new(&base_url) {
        Ok(t) => t,
        Err(_) => return Ok(SilentBootstrapPayload::failed("network_error")),
    };
    let http_client = match build_silent_http_client() {
        Ok(c) => c,
        Err(_) => return Ok(SilentBootstrapPayload::failed("network_error")),
    };
    let sessions = OidcSessionStore::real();
    let input = VerifyInput {
        student_id: student_id.clone(),
        student_name,
        campus_cookie,
    };
    let payload = match tokio::time::timeout(
        SILENT_BOOTSTRAP_FLOW_TIMEOUT,
        bootstrap_silent_session_core(
            &sessions,
            &key,
            &verify_transport,
            &http_client,
            &base_url,
            &input,
            &now_unix,
            allow_local,
        ),
    )
    .await
    {
        Ok(result) => result,
        Err(_) => SilentBootstrapPayload::failed("client_timeout"),
    };
    log::info!(
        "[identity] silent_bootstrap student={} status={} reason={}",
        mask_student_id(&student_id),
        payload.status,
        payload.reason.as_deref().unwrap_or("-")
    );
    Ok(payload)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, Request, Respond, ResponseTemplate};

    use super::*;
    use crate::identity::keyring::{FailingKeyring, MemoryKeyring};
    use crate::school_verify::flow::VERIFY_PATH;

    const T0: i64 = 1_733_370_000;
    const TEST_NONCE: &str = "0123456789abcdef0123456789abcdef";
    const TEST_NONCE_2: &str = "fedcba9876543210fedcba9876543210";

    fn test_key() -> DeviceKey {
        DeviceKey::from_seed([9u8; 32])
    }

    fn test_verify_input(student_id: &str, cookie: &str) -> VerifyInput {
        VerifyInput {
            student_id: student_id.to_string(),
            student_name: "测试同学".to_string(),
            campus_cookie: cookie.to_string(),
        }
    }

    fn make_session(student_id: &str, exp: i64, rt: Option<&str>) -> OidcSession {
        OidcSession {
            access_token: "at-old".to_string(),
            refresh_token: rt.map(str::to_string),
            id_token: "id-old".to_string(),
            student_id: student_id.to_string(),
            student_name: Some("测试同学".to_string()),
            exp,
            iat: T0 - 3600,
            issuer: "https://sso.hbut.site".to_string(),
            client_id: "mini-hbut-client".to_string(),
        }
    }

    // ── PoP Canonical 与签名自验 ────────────────────────────────────────

    #[test]
    fn issue_and_refresh_proofs_match_contract_and_verify() {
        let key = test_key();
        let device_id = device_id_for_key(&key);

        let issue = sign_session_issue_proof(&key, &device_id, "2023100001", TEST_NONCE, T0)
            .expect("签发签名应成功");
        assert_eq!(
            issue.canonical,
            format!("session-v1|{device_id}|2023100001|{TEST_NONCE}|{T0}")
        );
        assert_eq!(issue.alg, "ed25519");
        assert_eq!(issue.signature.len(), 86);
        assert!(verify_session_proof(&issue));

        // 篡改任一字段 → 自验必须失败
        let mut bad_issue = issue.clone();
        bad_issue.student_id = "2023999999".to_string();
        assert!(!verify_session_proof(&bad_issue));

        let refresh = sign_session_refresh_proof(
            &key,
            &device_id,
            "2023100001",
            "rt-secret-token",
            TEST_NONCE,
            T0,
        )
        .expect("刷新签名应成功");
        let expected_hash = sha256_hex("rt-secret-token");
        assert_eq!(
            refresh.canonical,
            format!("session-refresh-v1|{device_id}|2023100001|{expected_hash}|{TEST_NONCE}|{T0}")
        );
        assert!(!refresh.canonical.contains("rt-secret-token"));
        assert!(verify_session_proof(&refresh));

        let mut bad_refresh = refresh.clone();
        bad_refresh.alg = "Ed25519".to_string();
        assert!(!verify_session_proof(&bad_refresh));
    }

    #[test]
    fn validate_session_issuer_enforces_https_in_release_and_loopback_in_debug() {
        assert_eq!(
            validate_session_issuer("https://sso.hbut.site/", false).as_deref(),
            Some("https://sso.hbut.site")
        );
        assert!(validate_session_issuer("http://sso.hbut.site", true).is_none());
        assert!(validate_session_issuer("http://127.0.0.1:8080", false).is_none());
        #[cfg(debug_assertions)]
        assert_eq!(
            validate_session_issuer("http://127.0.0.1:8080/", true).as_deref(),
            Some("http://127.0.0.1:8080")
        );
        assert!(validate_session_issuer("https://user:pass@sso.hbut.site", false).is_none());
        assert!(validate_session_issuer("https://sso.hbut.site?x=1", false).is_none());
    }

    // ── wiremock 端到端测试 ──────────────────────────────────────────────

    #[tokio::test]
    async fn bootstrap_full_flow_verifies_b1_issues_session_and_persists_to_keyring() {
        let server = MockServer::start().await;
        let key = test_key();
        let expected_device_id = device_id_for_key(&key);

        let nonce_counter = Arc::new(AtomicUsize::new(0));
        let nonce_counter_cloned = nonce_counter.clone();
        Mock::given(method("POST"))
            .and(path(NONCE_PATH))
            .respond_with(move |_req: &Request| {
                let n = nonce_counter_cloned.fetch_add(1, Ordering::SeqCst);
                let nonce = if n % 2 == 0 { TEST_NONCE } else { TEST_NONCE_2 };
                ResponseTemplate::new(200).set_body_json(json!({
                    "ok": true,
                    "nonce": nonce,
                    "expires_in": 300
                }))
            })
            .mount(&server)
            .await;

        // 模拟 B1 /school/verify：已绑定复用
        Mock::given(method("POST"))
            .and(path(VERIFY_PATH))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "ok": true,
                "status": "reused",
                "student_id_masked": "2023***",
                "casdoor": "done"
            })))
            .mount(&server)
            .await;

        // 模拟 /school/session/issue 并严格校验客户端请求体字段与 Ed25519 签名
        let expected_dev = expected_device_id.clone();
        Mock::given(method("POST"))
            .and(path(SESSION_ISSUE_PATH))
            .respond_with(move |req: &Request| {
                let body: Value = serde_json::from_slice(&req.body).expect("请求体须为 JSON");
                assert_eq!(body["device_id"], expected_dev);
                assert_eq!(body["student_id"], "2023100001");
                assert_eq!(body["alg"], "ed25519");
                assert_eq!(body["public_key_jwk"]["kty"], "OKP");
                assert_eq!(body["public_key_jwk"]["crv"], "Ed25519");
                let nonce = body["nonce"].as_str().unwrap();
                let ts = body["ts"].as_i64().unwrap();
                let sig_b64 = body["signature"].as_str().unwrap();
                let x = body["public_key_jwk"]["x"].as_str().unwrap();
                let canonical = format!("session-v1|{expected_dev}|2023100001|{nonce}|{ts}");
                let sig_bytes: [u8; 64] = general_purpose::URL_SAFE_NO_PAD
                    .decode(sig_b64)
                    .unwrap()
                    .try_into()
                    .unwrap();
                assert!(
                    DeviceKey::verify_with_public_key(x, canonical.as_bytes(), &sig_bytes).is_ok(),
                    "服务端验签必须通过"
                );
                ResponseTemplate::new(200).set_body_json(json!({
                    "ok": true,
                    "access_token": "at-issued-1",
                    "refresh_token": "rt-issued-1",
                    "id_token": "id-issued-1",
                    "token_type": "Bearer",
                    "expires_in": 86400,
                    "exp": T0 + 86400,
                    "issuer": "https://sso.hbut.site",
                    "client_id": "mini-hbut-app",
                    "student_id": "2023100001"
                }))
            })
            .mount(&server)
            .await;

        let sessions = OidcSessionStore::with_keyring(Box::new(MemoryKeyring::new()));
        let verify_transport = SchoolVerifyTransport::new(&server.uri()).unwrap();
        let http_client = build_silent_http_client().unwrap();
        let input = test_verify_input("2023100001", "JSESSIONID=abc");
        let now_fn = || T0;

        let payload = bootstrap_silent_session_core(
            &sessions,
            &key,
            &verify_transport,
            &http_client,
            &server.uri(),
            &input,
            &now_fn,
            true,
        )
        .await;

        assert!(payload.ok);
        assert_eq!(payload.status, STATUS_ISSUED);
        assert_eq!(payload.student_id.as_deref(), Some("2023100001"));
        assert_eq!(payload.exp, Some(T0 + 86400));
        // 返回体脱敏检查：不含 AT/RT
        let serialized = serde_json::to_string(&payload).unwrap();
        assert!(!serialized.contains("at-issued-1"));
        assert!(!serialized.contains("rt-issued-1"));

        // keyring 已落盘
        let stored = sessions.load().unwrap().expect("keyring 应存有会话");
        assert_eq!(stored.access_token, "at-issued-1");
        assert_eq!(stored.refresh_token.as_deref(), Some("rt-issued-1"));
        assert_eq!(stored.student_id, "2023100001");
        assert_eq!(stored.issuer, "https://sso.hbut.site");

        // 第二次调用幂等短路（零网络，nonce 计数不再增加）
        let calls_before = nonce_counter.load(Ordering::SeqCst);
        let cached = bootstrap_silent_session_core(
            &sessions,
            &key,
            &verify_transport,
            &http_client,
            &server.uri(),
            &input,
            &now_fn,
            true,
        )
        .await;
        assert!(cached.ok);
        assert_eq!(cached.status, STATUS_CACHED);
        assert_eq!(nonce_counter.load(Ordering::SeqCst), calls_before);
    }

    #[tokio::test]
    async fn bootstrap_clears_stale_other_student_session_before_issuing() {
        let server = MockServer::start().await;
        let key = test_key();
        let sessions = OidcSessionStore::with_keyring(Box::new(MemoryKeyring::new()));
        // 预先在 keyring 中放入学号 A 的新鲜会话
        sessions
            .save(&make_session("2023100001", T0 + 86400, Some("rt-a")))
            .unwrap();

        Mock::given(method("POST"))
            .and(path(NONCE_PATH))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "ok": true,
                "nonce": TEST_NONCE
            })))
            .mount(&server)
            .await;
        // B1 失败 → 验证旧学号 A 会话已被立即清除，绝不残留串号
        Mock::given(method("POST"))
            .and(path(VERIFY_PATH))
            .respond_with(ResponseTemplate::new(503).set_body_json(json!({
                "ok": false,
                "reason": "upstream_unavailable"
            })))
            .mount(&server)
            .await;

        let verify_transport = SchoolVerifyTransport::new(&server.uri()).unwrap();
        let http_client = build_silent_http_client().unwrap();
        let input = test_verify_input("2023100002", "");
        let now_fn = || T0;

        let payload = bootstrap_silent_session_core(
            &sessions,
            &key,
            &verify_transport,
            &http_client,
            &server.uri(),
            &input,
            &now_fn,
            true,
        )
        .await;
        assert!(!payload.ok);
        assert!(
            sessions.load().unwrap().is_none(),
            "检测到异号旧会话后必须立即清空 keyring，即使后续签发失败也不得残留"
        );
    }

    #[tokio::test]
    async fn refresh_via_student_auth_rotates_token_and_falls_back_once_on_401() {
        let server = MockServer::start().await;
        let key = test_key();
        let expected_dev = device_id_for_key(&key);
        let http_client = build_silent_http_client().unwrap();
        let old = make_session("2023100001", T0 - 10, Some("rt-expired"));

        Mock::given(method("POST"))
            .and(path(NONCE_PATH))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "ok": true,
                "nonce": TEST_NONCE
            })))
            .mount(&server)
            .await;

        let refresh_calls = Arc::new(AtomicUsize::new(0));
        let refresh_calls_c = refresh_calls.clone();
        Mock::given(method("POST"))
            .and(path(SESSION_REFRESH_PATH))
            .respond_with(move |req: &Request| {
                refresh_calls_c.fetch_add(1, Ordering::SeqCst);
                let body: Value = serde_json::from_slice(&req.body).unwrap();
                assert_eq!(body["refresh_token"], "rt-expired");
                assert_eq!(body["alg"], "ed25519");
                let nonce = body["nonce"].as_str().unwrap();
                let ts = body["ts"].as_i64().unwrap();
                let rt_hash = sha256_hex("rt-expired");
                let canonical =
                    format!("session-refresh-v1|{expected_dev}|2023100001|{rt_hash}|{nonce}|{ts}");
                let sig_bytes: [u8; 64] = general_purpose::URL_SAFE_NO_PAD
                    .decode(body["signature"].as_str().unwrap())
                    .unwrap()
                    .try_into()
                    .unwrap();
                assert!(DeviceKey::verify_with_public_key(
                    body["public_key_jwk"]["x"].as_str().unwrap(),
                    canonical.as_bytes(),
                    &sig_bytes
                )
                .is_ok());
                ResponseTemplate::new(401).set_body_json(json!({
                    "ok": false,
                    "reason": "refresh_token_invalid"
                }))
            })
            .mount(&server)
            .await;

        let issue_calls = Arc::new(AtomicUsize::new(0));
        let issue_calls_c = issue_calls.clone();
        Mock::given(method("POST"))
            .and(path(SESSION_ISSUE_PATH))
            .respond_with(move |_req: &Request| {
                issue_calls_c.fetch_add(1, Ordering::SeqCst);
                ResponseTemplate::new(200).set_body_json(json!({
                    "ok": true,
                    "access_token": "at-reissued",
                    "refresh_token": "rt-reissued",
                    "id_token": "id-reissued",
                    "expires_in": 7200,
                    "exp": T0 + 7200,
                    "issuer": "https://sso.hbut.site",
                    "client_id": "mini-hbut-client",
                    "student_id": "2023100001"
                }))
            })
            .mount(&server)
            .await;

        let next = refresh_via_student_auth(&old, &key, &server.uri(), &http_client, T0, true)
            .await
            .expect("401 应静默回落一次 issue 成功");
        assert_eq!(refresh_calls.load(Ordering::SeqCst), 1);
        assert_eq!(issue_calls.load(Ordering::SeqCst), 1);
        assert_eq!(next.access_token, "at-reissued");
        assert_eq!(next.refresh_token.as_deref(), Some("rt-reissued"));
        assert_eq!(next.exp, T0 + 7200);
    }

    #[tokio::test]
    async fn issue_rejects_mismatched_student_id_and_server_5xx_fails_gracefully() {
        let server = MockServer::start().await;
        let key = test_key();
        let http_client = build_silent_http_client().unwrap();
        let device_id = device_id_for_key(&key);

        Mock::given(method("POST"))
            .and(path(NONCE_PATH))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "ok": true,
                "nonce": TEST_NONCE
            })))
            .mount(&server)
            .await;

        struct SequencedIssue(AtomicUsize);
        impl Respond for SequencedIssue {
            fn respond(&self, _req: &Request) -> ResponseTemplate {
                match self.0.fetch_add(1, Ordering::SeqCst) {
                    0 => ResponseTemplate::new(200).set_body_json(json!({
                        "ok": true,
                        "access_token": "at-wrong-student",
                        "exp": T0 + 3600,
                        "issuer": "https://sso.hbut.site",
                        "student_id": "2023999999"
                    })),
                    _ => ResponseTemplate::new(500).set_body_json(json!({
                        "ok": false,
                        "reason": "internal_error"
                    })),
                }
            }
        }
        Mock::given(method("POST"))
            .and(path(SESSION_ISSUE_PATH))
            .respond_with(SequencedIssue(AtomicUsize::new(0)))
            .mount(&server)
            .await;

        let err1 = request_session_issue(
            &http_client,
            &server.uri(),
            &key,
            &device_id,
            "2023100001",
            None,
            T0,
            true,
        )
        .await
        .err()
        .expect("学号不匹配必须拒绝");
        assert!(matches!(err1, SilentHttpError::BadResponse(_)));

        let err2 = request_session_issue(
            &http_client,
            &server.uri(),
            &key,
            &device_id,
            "2023100001",
            None,
            T0,
            true,
        )
        .await
        .err()
        .expect("500 必须失败");
        assert!(matches!(
            err2,
            SilentHttpError::Rejected { status: 500, .. }
        ));

        // keyring 不可用 → 静默降级返回 secure_storage_unavailable
        let failing_sessions = OidcSessionStore::with_keyring(Box::new(FailingKeyring));
        let verify_transport = SchoolVerifyTransport::new(&server.uri()).unwrap();
        let now_fn = || T0;
        let payload = bootstrap_silent_session_core(
            &failing_sessions,
            &key,
            &verify_transport,
            &http_client,
            &server.uri(),
            &test_verify_input("2023100001", ""),
            &now_fn,
            true,
        )
        .await;
        assert!(!payload.ok);
        assert_eq!(
            payload.reason.as_deref(),
            Some("secure_storage_unavailable")
        );
    }

    #[tokio::test]
    async fn bootstrap_refreshes_expired_same_student_session_and_keeps_old_rt_without_b1() {
        let server = MockServer::start().await;
        let key = test_key();
        let sessions = OidcSessionStore::with_keyring(Box::new(MemoryKeyring::new()));
        sessions
            .save(&make_session("2023100001", T0 - 5, Some("rt-keep")))
            .unwrap();

        let verify_calls = Arc::new(AtomicUsize::new(0));
        let verify_calls_c = verify_calls.clone();
        Mock::given(method("POST"))
            .and(path(VERIFY_PATH))
            .respond_with(move |_req: &Request| {
                verify_calls_c.fetch_add(1, Ordering::SeqCst);
                ResponseTemplate::new(500)
            })
            .mount(&server)
            .await;

        Mock::given(method("POST"))
            .and(path(NONCE_PATH))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "ok": true,
                "nonce": TEST_NONCE
            })))
            .mount(&server)
            .await;

        // 响应未携带新 refresh_token → 必须保留旧 RT，绝不清空
        Mock::given(method("POST"))
            .and(path(SESSION_REFRESH_PATH))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "ok": true,
                "access_token": "at-refreshed-2",
                "refresh_token": null,
                "expires_in": 3600,
                "exp": T0 + 3600,
                "issuer": "https://sso.hbut.site",
                "client_id": "mini-hbut-client",
                "student_id": "2023100001"
            })))
            .mount(&server)
            .await;

        let verify_transport = SchoolVerifyTransport::new(&server.uri()).unwrap();
        let http_client = build_silent_http_client().unwrap();
        let now_fn = || T0;

        let payload = bootstrap_silent_session_core(
            &sessions,
            &key,
            &verify_transport,
            &http_client,
            &server.uri(),
            &test_verify_input("2023100001", ""),
            &now_fn,
            true,
        )
        .await;
        assert!(payload.ok);
        assert_eq!(payload.status, STATUS_REFRESHED);
        assert_eq!(
            verify_calls.load(Ordering::SeqCst),
            0,
            "刷新成功时不应走 B1"
        );
        let saved = sessions.load().unwrap().expect("应存在刷新后的会话");
        assert_eq!(saved.access_token, "at-refreshed-2");
        assert_eq!(saved.refresh_token.as_deref(), Some("rt-keep"));
    }

    #[tokio::test]
    async fn refresh_401_fallback_issue_runs_at_most_once_and_b1_retries_with_cookie() {
        let server = MockServer::start().await;
        let key = test_key();
        let http_client = build_silent_http_client().unwrap();

        Mock::given(method("POST"))
            .and(path(NONCE_PATH))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "ok": true,
                "nonce": TEST_NONCE
            })))
            .mount(&server)
            .await;

        Mock::given(method("POST"))
            .and(path(SESSION_REFRESH_PATH))
            .respond_with(ResponseTemplate::new(401).set_body_json(json!({
                "ok": false,
                "reason": "refresh_token_invalid"
            })))
            .mount(&server)
            .await;

        let issue_calls = Arc::new(AtomicUsize::new(0));
        let issue_calls_c = issue_calls.clone();
        Mock::given(method("POST"))
            .and(path(SESSION_ISSUE_PATH))
            .respond_with(move |_req: &Request| {
                let n = issue_calls_c.fetch_add(1, Ordering::SeqCst);
                if n == 0 {
                    ResponseTemplate::new(401).set_body_json(json!({
                        "ok": false,
                        "reason": "device_not_verified"
                    }))
                } else {
                    ResponseTemplate::new(200).set_body_json(json!({
                        "ok": true,
                        "access_token": "at-after-cookie-b1",
                        "refresh_token": "rt-after-cookie-b1",
                        "exp": T0 + 86400,
                        "issuer": "https://sso.hbut.site",
                        "client_id": "mini-hbut-app",
                        "student_id": "2023100001"
                    }))
                }
            })
            .mount(&server)
            .await;

        // 1) 401 回落 issue 也失败 → 严格只回落一次，不死循环
        let old = make_session("2023100001", T0 - 1, Some("rt-old"));
        let err = refresh_via_student_auth(&old, &key, &server.uri(), &http_client, T0, true)
            .await
            .err()
            .expect("issue 也失败时应返回错误");
        assert!(matches!(err, SilentHttpError::Rejected { status: 401, .. }));
        assert_eq!(issue_calls.load(Ordering::SeqCst), 1, "最多回落一次 issue");

        // 2) B1 首轮不带 cookie 返 campus_cookie_required → 第二轮带 cookie 通过并签发
        let verify_round = Arc::new(AtomicUsize::new(0));
        let verify_round_c = verify_round.clone();
        Mock::given(method("POST"))
            .and(path(VERIFY_PATH))
            .respond_with(move |req: &Request| {
                let body: Value = serde_json::from_slice(&req.body).unwrap();
                let r = verify_round_c.fetch_add(1, Ordering::SeqCst);
                if r == 0 {
                    assert!(body.get("campus_cookie").is_none());
                    ResponseTemplate::new(400).set_body_json(json!({
                        "ok": false,
                        "reason": "campus_cookie_required"
                    }))
                } else {
                    assert_eq!(body["campus_cookie"], "JSESSIONID=valid-cookie");
                    ResponseTemplate::new(200).set_body_json(json!({
                        "ok": true,
                        "status": "verified",
                        "student_id_masked": "2023***",
                        "casdoor": "done"
                    }))
                }
            })
            .mount(&server)
            .await;

        let sessions = OidcSessionStore::with_keyring(Box::new(MemoryKeyring::new()));
        let verify_transport = SchoolVerifyTransport::new(&server.uri()).unwrap();
        let now_fn = || T0;
        let payload = bootstrap_silent_session_core(
            &sessions,
            &key,
            &verify_transport,
            &http_client,
            &server.uri(),
            &test_verify_input("2023100001", "JSESSIONID=valid-cookie"),
            &now_fn,
            true,
        )
        .await;
        assert!(payload.ok);
        assert_eq!(payload.status, STATUS_ISSUED);
        assert_eq!(verify_round.load(Ordering::SeqCst), 2);
        assert_eq!(
            sessions.load().unwrap().unwrap().access_token,
            "at-after-cookie-b1"
        );
    }
}
