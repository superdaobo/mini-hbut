//! AI 模块封装。
//!
//! 将 http_client 的 AI 能力封装为统一接口，供前端调用。

use crate::AppState;

use base64::Engine as _;
use chrono::Utc;
use reqwest::header::{HeaderMap, HeaderValue, USER_AGENT};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant};

const AI_UPLOAD_MAX_BYTES: usize = 20 * 1024 * 1024;
const AI_UPLOAD_ALLOWED_EXTENSIONS: [&str; 4] = ["docx", "pdf", "txt", "md"];
const LEGACY_AI_PREFIX_HEAD: &str = "你是通用校园助手。请直接给出最终答案。";
const LEGACY_USER_QUESTION_MARKER: &str = "用户问题：";
const EMPTY_UPLOAD_CACHE_TTL: Duration = Duration::from_secs(45 * 60);

/// 空文件 OSS 链接会话级内存缓存（同一 token 内复用，省去每次发消息重复上传的 ~2 秒耗时）。
static EMPTY_UPLOAD_URL_CACHE: LazyLock<Mutex<HashMap<String, (String, Instant)>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// 清洗历史记录中旧版本硬拼的 280 字提示词前缀，还原用户真实提问。
pub fn strip_legacy_ai_prefix(text: &str) -> String {
    let trimmed = text.trim();
    if !trimmed.starts_with(LEGACY_AI_PREFIX_HEAD) {
        return text.to_string();
    }
    if let Some(pos) = trimmed.find(LEGACY_USER_QUESTION_MARKER) {
        let tail = trimmed[pos + LEGACY_USER_QUESTION_MARKER.len()..].trim();
        if !tail.is_empty() {
            return tail.to_string();
        }
    }
    // 截断的列表预览（尚未出现“用户问题：”标记）直接按空处理，交由调用方回退默认标题。
    String::new()
}

/// 解码云端 ES 历史记录中常见的 HTML 命名与数字实体（如 `&ldquo;`、`&quot;`、`&#39;`）。
pub fn decode_basic_html_entities(text: &str) -> String {
    if !text.contains('&') {
        return text.to_string();
    }
    text.replace("&ldquo;", "“")
        .replace("&rdquo;", "”")
        .replace("&lsquo;", "‘")
        .replace("&rsquo;", "’")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ")
        .replace("&mdash;", "—")
        .replace("&ndash;", "–")
        .replace("&amp;", "&")
}

fn clean_history_text(raw: &str, strip_prefix: bool) -> String {
    let decoded = decode_basic_html_entities(raw);
    if strip_prefix {
        strip_legacy_ai_prefix(&decoded)
    } else {
        decoded
    }
}

/// AI 会话初始化响应
#[derive(Debug, Serialize, Deserialize)]
pub struct AiInitResponse {
    pub success: bool,
    pub msg: String,
    /// 核心 Token，用于 URL 参数
    pub token: String,
    /// 鉴权头，用于 Headers["blade-auth"]
    pub blade_auth: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub models: Option<Vec<AiModelOption>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
}

/// AI 上传响应
#[derive(Debug, Serialize, Deserialize)]
pub struct AiUploadResponse {
    pub success: bool,
    /// 文件 OSS 链接
    pub link: String,
    pub msg: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AiModelOption {
    pub label: String,
    pub value: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AiSessionInfo {
    pub session_id: String,
    pub title: String,
    pub preview: String,
    pub updated_at: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AiSessionHistoryPage {
    pub current: i64,
    pub size: i64,
    pub total: i64,
    pub pages: i64,
    pub sessions: Vec<AiSessionInfo>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AiSessionMessage {
    pub role: String,
    pub content: String,
    pub timestamp: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AiSessionMessagesPayload {
    pub session_id: String,
    pub messages: Vec<AiSessionMessage>,
}

fn normalize_model_item(item: &Value) -> Option<AiModelOption> {
    match item {
        Value::String(s) => {
            let label = s.trim();
            if label.is_empty() {
                None
            } else {
                Some(AiModelOption {
                    label: label.to_string(),
                    value: label.to_string(),
                })
            }
        }
        Value::Object(map) => {
            let label = map
                .get("label")
                .or_else(|| map.get("text"))
                .or_else(|| map.get("name"))
                .or_else(|| map.get("modeName"))
                .or_else(|| map.get("modelName"))
                .or_else(|| map.get("title"))
                .or_else(|| map.get("display"))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let value = map
                .get("value")
                .or_else(|| map.get("model"))
                .or_else(|| map.get("modelId"))
                .or_else(|| map.get("code"))
                .or_else(|| map.get("id"))
                .or_else(|| map.get("key"))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            match (label, value) {
                (Some(l), Some(v)) => Some(AiModelOption { label: l, value: v }),
                (Some(l), None) => Some(AiModelOption {
                    label: l.clone(),
                    value: l,
                }),
                (None, Some(v)) => Some(AiModelOption {
                    label: v.clone(),
                    value: v,
                }),
                _ => None,
            }
        }
        _ => None,
    }
}

fn extract_models_from_value(value: &Value) -> Vec<AiModelOption> {
    let mut models: Vec<AiModelOption> = Vec::new();
    let mut candidates: Vec<Value> = Vec::new();

    if let Value::Object(map) = value {
        for key in [
            "modelList",
            "models",
            "model_list",
            "aiModels",
            "modelOptions",
        ] {
            if let Some(Value::Array(list)) = map.get(key) {
                candidates.extend(list.clone());
                break;
            }
        }
        if candidates.is_empty() {
            for child in map.values() {
                if let Value::Object(_) = child {
                    let nested = extract_models_from_value(child);
                    if !nested.is_empty() {
                        models.extend(nested);
                        break;
                    }
                }
            }
        }
    }

    if let Some(Value::Array(list)) = value.get("data") {
        candidates.extend(list.clone());
    } else if let Some(data) = value.get("data") {
        if let Value::Object(_) = data {
            let nested = extract_models_from_value(data);
            models.extend(nested);
        }
    }

    for item in candidates {
        if let Some(normalized) = normalize_model_item(&item) {
            models.push(normalized);
        }
    }

    let mut seen = std::collections::HashSet::new();
    models.retain(|item| seen.insert(item.value.clone()));
    models
}

fn build_ai_headers(token: &str, blade_auth: &str) -> Result<HeaderMap, String> {
    let referer = format!(
        "https://virtualhuman2h5.59wanmei.com/digitalPeople3/index.html?token={}",
        token
    );
    let mut headers = HeaderMap::new();
    if !blade_auth.trim().is_empty() {
        headers.insert(
            "blade-auth",
            HeaderValue::from_str(blade_auth).map_err(|e| e.to_string())?,
        );
    }
    headers.insert(
        "Referer",
        HeaderValue::from_str(&referer).map_err(|e| e.to_string())?,
    );
    headers.insert(
        USER_AGENT,
        HeaderValue::from_static("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"),
    );
    Ok(headers)
}

pub async fn fetch_ai_init_param_json(token: &str, blade_auth: &str) -> Result<Value, String> {
    let client = reqwest::Client::new();
    let headers = build_ai_headers(token, blade_auth)?;
    let url = "https://virtualhuman2h5.59wanmei.com/apis/virtualhuman/serverApi/config/initParam";
    let response = client
        .post(url)
        .headers(headers)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let text = response.text().await.map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|e| format!("JSON Parse Error: {}", e))
}

fn extract_session_id_from_init(value: &Value) -> Option<String> {
    if let Some(s) = value.get("sessionId").and_then(|v| v.as_str()) {
        if !s.trim().is_empty() {
            return Some(s.to_string());
        }
    }
    if let Some(data) = value.get("data") {
        if let Some(s) = data.get("sessionId").and_then(|v| v.as_str()) {
            if !s.trim().is_empty() {
                return Some(s.to_string());
            }
        }
        if let Some(nested) = extract_session_id_from_init(data) {
            return Some(nested);
        }
    }
    None
}

pub async fn create_ai_remote_session(token: &str, blade_auth: &str) -> Result<String, String> {
    let json = fetch_ai_init_param_json(token, blade_auth).await?;
    extract_session_id_from_init(&json).ok_or_else(|| "initParam 未返回 sessionId".to_string())
}

pub async fn fetch_ai_session_history(
    token: &str,
    blade_auth: &str,
    current: i64,
    size: i64,
    ask: Option<&str>,
) -> Result<AiSessionHistoryPage, String> {
    let client = reqwest::Client::new();
    let headers = build_ai_headers(token, blade_auth)?;
    let ask_trimmed = ask.unwrap_or("").trim();
    let clamped_size = size.clamp(1, 500);
    let url = if ask_trimmed.is_empty() {
        format!(
            "https://virtualhuman2h5.59wanmei.com/apis/virtualhuman/serverApi/esSessionLogApi/list?current={}&size={}",
            current.max(1),
            clamped_size
        )
    } else {
        format!(
            "https://virtualhuman2h5.59wanmei.com/apis/virtualhuman/serverApi/esSessionLogApi/list?current={}&size={}&ask={}",
            current.max(1),
            clamped_size,
            urlencoding::encode(ask_trimmed)
        )
    };
    let response = client
        .get(&url)
        .headers(headers)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let text = response.text().await.map_err(|e| e.to_string())?;
    let json: Value =
        serde_json::from_str(&text).map_err(|e| format!("JSON Parse Error: {}", e))?;
    let data = json.get("data").cloned().unwrap_or(Value::Null);
    let current_val = data
        .get("current")
        .and_then(|v| v.as_i64())
        .unwrap_or(current.max(1));
    let size_val = data
        .get("size")
        .and_then(|v| v.as_i64())
        .unwrap_or(clamped_size);
    let total_val = data.get("total").and_then(|v| v.as_i64()).unwrap_or(0);
    let pages_val = data.get("pages").and_then(|v| v.as_i64()).unwrap_or(0);

    let mut sessions: Vec<AiSessionInfo> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    if let Some(records) = data.get("records").and_then(|v| v.as_array()) {
        for rec in records {
            let sid = rec
                .get("sessionId")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if sid.is_empty() || !seen.insert(sid.to_string()) {
                continue;
            }
            // 云端显式重命名后的标题存储在 titleName 字段，优先使用。
            let title_name_raw = rec
                .get("titleName")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| clean_history_text(s, true))
                .filter(|s| !s.trim().is_empty());
            let ask_clean = rec
                .get("ask")
                .and_then(|v| v.as_str())
                .map(|s| clean_history_text(s, true))
                .filter(|s| !s.trim().is_empty());
            let content_clean = rec
                .get("content")
                .and_then(|v| v.as_str())
                .map(|s| clean_history_text(s, true))
                .filter(|s| !s.trim().is_empty());
            let title = title_name_raw
                .or_else(|| ask_clean.clone())
                .or_else(|| content_clean.clone())
                .unwrap_or_else(|| "历史对话".to_string())
                .trim()
                .to_string();
            let preview = content_clean.or(ask_clean).unwrap_or_default();
            let updated_at = parse_remote_timestamp_ms(rec);
            sessions.push(AiSessionInfo {
                session_id: sid.to_string(),
                title: if title.is_empty() {
                    "历史对话".to_string()
                } else {
                    title
                },
                preview,
                updated_at,
            });
        }
    }

    Ok(AiSessionHistoryPage {
        current: current_val,
        size: size_val,
        total: total_val,
        pages: pages_val,
        sessions,
    })
}

fn parse_remote_timestamp_ms(rec: &Value) -> i64 {
    for key in [
        "updateTime",
        "createTime",
        "timestamp",
        "gmtModified",
        "gmtCreate",
    ] {
        let Some(v) = rec.get(key) else {
            continue;
        };
        if let Some(n) = v.as_i64() {
            if n > 0 {
                return if n < 10_000_000_000 { n * 1000 } else { n };
            }
        }
        if let Some(s) = v.as_str() {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(n) = trimmed.parse::<i64>() {
                if n > 0 {
                    return if n < 10_000_000_000 { n * 1000 } else { n };
                }
            }
            if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(trimmed) {
                return dt.timestamp_millis();
            }
            for fmt in [
                "%Y-%m-%d %H:%M:%S",
                "%Y-%m-%d %H:%M:%S%.f",
                "%Y/%m/%d %H:%M:%S",
            ] {
                if let Ok(naive) = chrono::NaiveDateTime::parse_from_str(trimmed, fmt) {
                    return naive.and_utc().timestamp_millis() - 8 * 3600 * 1000;
                }
            }
        }
    }
    0
}

pub async fn fetch_ai_session_messages(
    token: &str,
    blade_auth: &str,
    session_id: &str,
) -> Result<AiSessionMessagesPayload, String> {
    let sid = session_id.trim();
    if sid.is_empty() {
        return Err("session_id 不能为空".to_string());
    }
    let client = reqwest::Client::new();
    let headers = build_ai_headers(token, blade_auth)?;
    let url = format!(
        "https://virtualhuman2h5.59wanmei.com/apis/virtualhuman/serverApi/esSessionLogApi/listBySessionId?sessionId={}&wxToken={}",
        urlencoding::encode(sid),
        urlencoding::encode(token)
    );
    let response = client
        .get(&url)
        .headers(headers)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let text = response.text().await.map_err(|e| e.to_string())?;
    let json: Value =
        serde_json::from_str(&text).map_err(|e| format!("JSON Parse Error: {}", e))?;
    let data = json.get("data").cloned().unwrap_or(Value::Null);
    let mut messages: Vec<AiSessionMessage> = Vec::new();
    if let Some(records) = data.get("records").and_then(|v| v.as_array()) {
        for rec in records {
            if let Some(qa_list) = rec.get("qaList").and_then(|v| v.as_array()) {
                for qa in qa_list {
                    let msg_type = qa.get("type").and_then(|v| v.as_i64()).unwrap_or(0);
                    let role = match msg_type {
                        1 => "user",
                        2 => "assistant",
                        _ => "system",
                    };
                    let raw_content = qa.get("content").and_then(|v| v.as_str()).unwrap_or("");
                    let content = clean_history_text(raw_content, role == "user");
                    if content.trim().is_empty() {
                        continue;
                    }
                    let timestamp = qa.get("createTime").and_then(|v| v.as_i64()).unwrap_or(0);
                    let model = qa
                        .get("modeName")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string());
                    messages.push(AiSessionMessage {
                        role: role.to_string(),
                        content,
                        timestamp,
                        model,
                    });
                }
            }
        }
    }
    messages.sort_by_key(|m| m.timestamp);
    Ok(AiSessionMessagesPayload {
        session_id: sid.to_string(),
        messages,
    })
}

pub async fn delete_ai_session(
    token: &str,
    blade_auth: &str,
    session_id: &str,
) -> Result<(), String> {
    let sid = session_id.trim();
    if sid.is_empty() {
        return Err("session_id 不能为空".to_string());
    }
    let client = reqwest::Client::new();
    let headers = build_ai_headers(token, blade_auth)?;
    let url = "https://virtualhuman2h5.59wanmei.com/apis/virtualhuman/serverApi/esSessionLogApi/deleteSessionLog";
    let payload = serde_json::json!({
        "sessionId": sid,
        "wxToken": token
    });
    let response = client
        .post(url)
        .headers(headers)
        .header(
            "Content-Type",
            "application/x-www-form-urlencoded;charset=UTF-8",
        )
        .form(&payload)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = response.status();
    let text = response.text().await.map_err(|e| e.to_string())?;
    let json: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if !status.is_success() {
        return Err(format!("删除失败({}): {}", status, text));
    }
    let ok_flag = json
        .get("success")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let code_ok = json
        .get("code")
        .or_else(|| json.get("ret"))
        .and_then(|v| v.as_i64())
        .map(|v| v == 200 || v == 0)
        .unwrap_or(true);
    if ok_flag && code_ok {
        return Ok(());
    }
    Err(format!("删除失败: {}", text))
}

/// 重命名云端会话标题（实测上游 `submitContent` 必须传 `titleName` 参数）。
pub async fn rename_ai_session(
    token: &str,
    blade_auth: &str,
    session_id: &str,
    title: &str,
) -> Result<String, String> {
    let sid = session_id.trim();
    if sid.is_empty() {
        return Err("session_id 不能为空".to_string());
    }
    let clean_title = title.trim();
    if clean_title.is_empty() {
        return Err("会话标题不能为空".to_string());
    }
    let client = reqwest::Client::new();
    let headers = build_ai_headers(token, blade_auth)?;
    let url = format!(
        "https://virtualhuman2h5.59wanmei.com/apis/virtualhuman/serverApi/esSessionLogApi/submitContent?sessionId={}&titleName={}",
        urlencoding::encode(sid),
        urlencoding::encode(clean_title)
    );
    let response = client
        .get(&url)
        .headers(headers)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = response.status();
    let text = response.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("重命名失败({}): {}", status, text));
    }
    let json: Value = serde_json::from_str(&text).map_err(|_| {
        format!(
            "重命名响应非 JSON（可能登录态失效）: {}",
            text.chars().take(120).collect::<String>()
        )
    })?;
    let ok_flag = json
        .get("success")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let code_ok = json
        .get("code")
        .or_else(|| json.get("ret"))
        .and_then(|v| v.as_i64())
        .map(|v| v == 200 || v == 0)
        .unwrap_or(true);
    if ok_flag && code_ok {
        return Ok(clean_title.to_string());
    }
    Err(format!("重命名失败: {}", text))
}

fn extract_file_extension(file_name: &str) -> Option<String> {
    let trimmed = file_name.trim();
    let idx = trimmed.rfind('.')?;
    let ext = trimmed.get(idx + 1..)?.trim().to_lowercase();
    if ext.is_empty() {
        None
    } else {
        Some(ext)
    }
}

fn guess_mime_by_extension(ext: &str) -> &'static str {
    match ext {
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "pdf" => "application/pdf",
        "md" => "text/markdown",
        "txt" => "text/plain",
        _ => "application/octet-stream",
    }
}

fn validate_upload_file(
    file_name: &str,
    bytes_len: usize,
    allow_empty: bool,
) -> Result<String, String> {
    let ext = extract_file_extension(file_name).ok_or_else(|| "文件名缺少有效后缀".to_string())?;
    if !AI_UPLOAD_ALLOWED_EXTENSIONS.contains(&ext.as_str()) {
        return Err("仅支持上传 .docx/.pdf/.txt/.md 文件".to_string());
    }
    if bytes_len == 0 && !allow_empty {
        return Err("文件内容为空".to_string());
    }
    if bytes_len > AI_UPLOAD_MAX_BYTES {
        return Err("文件大小超过 20MB 限制".to_string());
    }
    Ok(ext)
}

async fn upload_binary_file(
    token: &str,
    blade_auth: &str,
    file_bytes: Vec<u8>,
    file_name: &str,
    mime: Option<&str>,
) -> Result<AiUploadResponse, String> {
    let client = reqwest::Client::new();
    let ext = extract_file_extension(file_name).unwrap_or_else(|| "txt".to_string());
    let guessed_mime = guess_mime_by_extension(&ext);
    let final_mime = mime
        .map(|m| m.trim())
        .filter(|m| !m.is_empty())
        .unwrap_or(guessed_mime);
    let form = reqwest::multipart::Form::new().part(
        "file",
        reqwest::multipart::Part::bytes(file_bytes)
            .file_name(file_name.to_string())
            .mime_str(final_mime)
            .map_err(|e| e.to_string())?,
    );

    let mut headers = HeaderMap::new();
    if !blade_auth.is_empty() {
        headers.insert(
            "blade-auth",
            HeaderValue::from_str(blade_auth).map_err(|e| e.to_string())?,
        );
    }
    let referer = format!(
        "https://virtualhuman2h5.59wanmei.com/digitalPeople3/index.html?token={}",
        token
    );
    headers.insert(
        "Referer",
        HeaderValue::from_str(&referer).map_err(|e| e.to_string())?,
    );
    headers.insert(
        USER_AGENT,
        HeaderValue::from_static("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"),
    );

    let url = "https://virtualhuman2h5.59wanmei.com/apis/blade-resource/oss/endpoint/put-file-attach-limit?code=ali";
    let response = client
        .post(url)
        .headers(headers)
        .multipart(form)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let text = response.text().await.map_err(|e| e.to_string())?;
    let json: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("JSON Parse Error: {}", e))?;

    if let Some(data) = json.get("data") {
        if let Some(link) = data.get("link").and_then(|v| v.as_str()) {
            return Ok(AiUploadResponse {
                success: true,
                link: link.to_string(),
                msg: "Upload successful".into(),
            });
        }
    }

    Err(format!("Upload failed or unexpected response: {}", text))
}

/// 命令: 初始化 AI 会话
/// 调用 HbutClient 的 SSO 逻辑获取第三方服务的凭证
/// 初始化 AI 会话入口
pub async fn hbut_ai_init(state: &AppState) -> Result<AiInitResponse, String> {
    let mut client = state.client.read().await.clone();
    match client.init_ai_session_with_params().await {
        Ok(((token, blade_auth), params)) => {
            let init_json = match params {
                Some(value) => Some(value),
                None => fetch_ai_init_param_json(&token, &blade_auth).await.ok(),
            };
            if !client.same_ai_session(&*state.client.read().await) {
                return Err("账号已切换，请重新打开助手".into());
            }
            let models = init_json
                .as_ref()
                .map(extract_models_from_value)
                .filter(|list| !list.is_empty());
            let session_id = init_json.as_ref().and_then(extract_session_id_from_init);
            Ok(AiInitResponse {
                success: true,
                msg: "AI Session Initialized".into(),
                token,
                blade_auth,
                models,
                session_id,
            })
        }
        Err(e) => Err(format!("初始化 AI 会话失败: {}", e)),
    }
}

/// 命令: 上传文件到数字人知识库
/// 独立使用 reqwest Client，因为是跨域请求到第三方服务
/// 上传文件入口
pub async fn hbut_ai_upload(
    token: String,
    blade_auth: String,
    file_content: String,
    file_name: String,
    file_base64: Option<String>,
    file_mime: Option<String>,
) -> Result<AiUploadResponse, String> {
    let name = file_name.trim().to_string();
    if name.is_empty() {
        return Err("文件名不能为空".to_string());
    }
    let bytes = if let Some(encoded) = file_base64 {
        let payload = encoded
            .rsplit_once(',')
            .map(|(_, tail)| tail)
            .unwrap_or(encoded.as_str())
            .trim();
        if payload.is_empty() {
            Vec::new()
        } else {
            base64::engine::general_purpose::STANDARD
                .decode(payload)
                .map_err(|e| format!("文件解码失败: {}", e))?
        }
    } else {
        file_content.into_bytes()
    };
    let allow_empty = name.starts_with("empty_");
    let ext = validate_upload_file(&name, bytes.len(), allow_empty)?;
    let mime = file_mime
        .as_deref()
        .map(|m| m.trim())
        .filter(|m| !m.is_empty())
        .unwrap_or_else(|| guess_mime_by_extension(&ext));
    upload_binary_file(&token, &blade_auth, bytes, &name, Some(mime)).await
}

/// epic #1145 E6：AI 助手传输层失败 → 用户可读文案（是网络问题，不是数据坏了）。
/// 注：reqwest 0.12 中 DNS 失败归入 `Connect` 错误，`is_connect()` 已覆盖。
pub fn ai_network_error_message(e: &reqwest::Error) -> String {
    if e.is_connect() || e.is_timeout() {
        "AI 助手需要网络连接".to_string()
    } else {
        e.to_string()
    }
}

/// AI 对话入口
pub async fn hbut_ai_chat(
    token: String,
    blade_auth: String,
    question: String,
    upload_url: String,
    model: String,
    session_id: Option<String>,
) -> Result<String, String> {
    let client = reqwest::Client::new();

    let mut headers = HeaderMap::new();
    if !blade_auth.is_empty() {
        headers.insert(
            "blade-auth",
            HeaderValue::from_str(&blade_auth).map_err(|e| e.to_string())?,
        );
    }
    let referer = format!(
        "https://virtualhuman2h5.59wanmei.com/digitalPeople3/index.html?token={}",
        token
    );
    headers.insert(
        "Referer",
        HeaderValue::from_str(&referer).map_err(|e| e.to_string())?,
    );

    let url =
        "https://virtualhuman2h5.59wanmei.com/apis/virtualhuman/serverApi/question/streamAnswer";

    let final_upload_url = ensure_stream_upload_url(&token, &blade_auth, upload_url.trim()).await;

    let remote_session_id = session_id.unwrap_or_default().trim().to_string();
    let final_session_id = if remote_session_id.is_empty() {
        create_ai_remote_session(&token, &blade_auth)
            .await
            .unwrap_or_else(|_| format!("session-{}", Utc::now().timestamp_millis()))
    } else {
        remote_session_id
    };
    let timestamp = Utc::now().timestamp_millis().to_string();

    let selected_model = if model.trim().is_empty() {
        "qwen-max"
    } else {
        model.as_str()
    };
    let effective_question = build_effective_ask(&question);
    // 默认走空文件直答通道（实测首字 ~5.7s，且不强制开启无效叠加联网）。
    let network_flag = if final_upload_url.trim().is_empty() {
        "1"
    } else {
        "0"
    };

    let mut params: Vec<(&str, String)> = vec![
        ("ask", effective_question),
        ("sessionId", final_session_id.clone()),
        ("model", selected_model.to_string()),
        ("timestamp", timestamp),
        ("serviceModel", "default".to_string()),
        ("datasetFlag", "0".to_string()),
        ("networkFlag", network_flag.to_string()),
    ];
    if !final_upload_url.trim().is_empty() {
        params.push(("uploadUrl", final_upload_url));
    }

    let response = client
        .post(url)
        .headers(headers)
        .form(&params)
        .send()
        .await
        .map_err(|e| ai_network_error_message(&e))?;

    let text = response
        .text()
        .await
        .map_err(|e| ai_network_error_message(&e))?;
    Ok(parse_ai_stream_text(&text))
}

pub fn parse_ai_stream_text(raw: &str) -> String {
    if raw.trim().is_empty() {
        return String::new();
    }
    let trimmed = raw.trim();
    if trimmed.starts_with('{') || trimmed.starts_with('[') {
        if let Ok(json) = serde_json::from_str::<Value>(trimmed) {
            // 非流式 /ai_chat 上游也走 streamAnswer，可能整包返回 {code,msg} 软错误；
            // 识别后按无正文处理（返回空串），让前端走「未获取到有效回答」而不是假答案。
            if extract_upstream_error_msg(&json).is_some() {
                return String::new();
            }
            if let Some(found) = extract_text_from_value(&json) {
                let decoded = decode_hex_if_needed(&found).unwrap_or(found);
                let cleaned = strip_noise_prefix(&decoded);
                let expanded = decode_hex_fragments(&cleaned);
                let stripped = strip_hex_noise_runs(&expanded);
                let final_text = strip_citation_markers(&trim_trailing_hex_noise(&stripped));
                if !final_text.trim().is_empty() {
                    return final_text;
                }
            }
        } else {
            let objs = extract_json_objects(raw);
            if !objs.is_empty() {
                let mut parts: Vec<String> = Vec::new();
                for item in objs {
                    if let Ok(json) = serde_json::from_str::<Value>(&item) {
                        if extract_upstream_error_msg(&json).is_some() {
                            continue;
                        }
                        if let Some(found) = extract_text_from_value(&json) {
                            let cleaned = strip_noise_prefix(&found);
                            if !cleaned.trim().is_empty() && !is_noise_message(&cleaned) {
                                parts.push(cleaned);
                            }
                        }
                    }
                }
                if !parts.is_empty() {
                    let joined = parts.join("");
                    let decoded = decode_hex_if_needed(&joined).unwrap_or(joined);
                    let cleaned = strip_noise_prefix(&decoded);
                    let expanded = decode_hex_fragments(&cleaned);
                    let stripped = strip_hex_noise_runs(&expanded);
                    return strip_citation_markers(&trim_trailing_hex_noise(&stripped));
                }
                return String::new();
            }
        }
    }
    let mut parsed_any = false;
    let mut parts: Vec<String> = Vec::new();
    for line in raw.lines() {
        let mut trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.starts_with("data:") {
            trimmed = trimmed.trim_start_matches("data:").trim();
        }
        if trimmed == "[DONE]" {
            break;
        }
        if trimmed.starts_with(':') {
            continue;
        }
        if let Ok(json) = serde_json::from_str::<Value>(trimmed) {
            parsed_any = true;
            if extract_upstream_error_msg(&json).is_some() {
                continue;
            }
            if let Some(chunk) = extract_text_from_value(&json) {
                let cleaned = strip_noise_prefix(&chunk);
                if !cleaned.trim().is_empty() && !is_noise_message(&cleaned) {
                    parts.push(cleaned);
                }
                continue;
            }
        } else if trimmed.starts_with('{') || trimmed.starts_with('[') {
            continue;
        }
        if !is_noise_message(trimmed) {
            parts.push(trimmed.to_string());
        }
    }
    if parsed_any {
        let joined = parts.join("");
        let decoded = decode_hex_if_needed(&joined).unwrap_or(joined);
        let cleaned = strip_noise_prefix(&decoded);
        let expanded = decode_hex_fragments(&cleaned);
        let stripped = strip_hex_noise_runs(&expanded);
        return strip_citation_markers(&trim_trailing_hex_noise(&stripped));
    }
    if let Some(decoded) = decode_hex_if_needed(raw) {
        let expanded = decode_hex_fragments(&strip_noise_prefix(&decoded));
        let stripped = strip_hex_noise_runs(&expanded);
        return strip_citation_markers(&trim_trailing_hex_noise(&stripped));
    }
    let expanded = decode_hex_fragments(&strip_noise_prefix(raw));
    let stripped = strip_hex_noise_runs(&expanded);
    strip_citation_markers(&trim_trailing_hex_noise(&stripped))
}

/// 不再拼接隐藏系统提示词前缀，避免消耗字数与污染云端 ES 历史记录。
pub fn build_effective_ask(question: &str) -> String {
    question.trim().to_string()
}

/// 确保直答通道拥有可用的 OSS 空文件链接（同 token 内存缓存复用 45 分钟，避免每句多耗 ~2 秒上传）。
pub async fn ensure_stream_upload_url(token: &str, blade_auth: &str, upload_url: &str) -> String {
    let trimmed = upload_url.trim();
    if !trimmed.is_empty() {
        return trimmed.to_string();
    }
    let cache_key = token.trim().to_string();
    if !cache_key.is_empty() {
        if let Ok(cache) = EMPTY_UPLOAD_URL_CACHE.lock() {
            if let Some((cached_url, cached_at)) = cache.get(&cache_key) {
                if cached_at.elapsed() < EMPTY_UPLOAD_CACHE_TTL && !cached_url.is_empty() {
                    return cached_url.clone();
                }
            }
        }
    }
    let file_name = format!("empty_{}.txt", Utc::now().timestamp_millis());
    match upload_binary_file(
        token,
        blade_auth,
        Vec::new(),
        &file_name,
        Some("text/plain"),
    )
    .await
    {
        Ok(resp) => {
            let link = resp.link.trim().to_string();
            if !link.is_empty() && !cache_key.is_empty() {
                if let Ok(mut cache) = EMPTY_UPLOAD_URL_CACHE.lock() {
                    if cache.len() > 16 {
                        cache.retain(|_, (_, ts)| ts.elapsed() < EMPTY_UPLOAD_CACHE_TTL);
                    }
                    if cache.len() >= 64 {
                        cache.clear();
                    }
                    cache.insert(cache_key, (link.clone(), Instant::now()));
                }
            }
            link
        }
        Err(_) => String::new(),
    }
}

/// 数字人上游（完美世界）会把业务错误塞进 HTTP 200 的响应体，
/// 形态为 `{code, success, msg, data}`，其中 `msg` 承载错误文案（如“模型名非法”）。
/// 历史上 `extract_stream_fields` 会把这种 `msg` 当正文 delta，错误被当成答案输出。
/// 这里在结构化解析之前先识别“软错误”：
/// - `success: false` 且带 msg；
/// - `code` 存在且不是 0/200 成功码；
/// - `msg` 存在但整包没有任何正文载体（content/answer/text/thinking/finish/
///   sessionId，以及 data / processInfo 里提取不到正文）。
/// 只要出现上述任一结构信号即按错误返回 msg，不再按正文解析；
/// 带 `type` 的是流协议分片（引用/进度/正文），不属于错误封套，一律放行；
/// 纯正常流式分片（type/content 等字段齐全）不命中，不会误伤正文里的“模型”字样。
pub fn extract_upstream_error_msg(value: &Value) -> Option<String> {
    let map = value.as_object()?;
    // 流协议分片由 type 分派逻辑处理（含会带 msg 的引用/元数据块），不是错误封套。
    if map.contains_key("type") || map.contains_key("event") {
        return None;
    }
    let msg = map
        .get("msg")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)?;
    // 显式失败信号：success === false
    if map.get("success").and_then(|v| v.as_bool()) == Some(false) {
        return Some(msg);
    }
    // 显式失败信号：code 存在且非 0/200 成功码
    if let Some(code) = map.get("code") {
        let is_success_code = match code {
            Value::Number(n) => n.as_i64() == Some(0) || n.as_i64() == Some(200),
            Value::String(s) => {
                let t = s.trim();
                t == "0" || t == "200" || t.eq_ignore_ascii_case("success") || t.is_empty()
            }
            _ => true,
        };
        if !is_success_code {
            return Some(msg);
        }
    }
    // 无显式失败码：msg 存在但没有任何正文载体 → 同样按软错误处理
    let has_payload_key = [
        "content",
        "answer",
        "text",
        "thinking",
        "finish",
        "sessionId",
    ]
    .iter()
    .any(|key| map.contains_key(*key));
    if has_payload_key {
        return None;
    }
    let data_text = map
        .get("data")
        .and_then(|data| extract_text_from_value(data))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if data_text.is_some() {
        return None;
    }
    let process_text = map
        .get("processInfo")
        .and_then(|p| extract_text_from_value(p))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if process_text.is_some() {
        return None;
    }
    Some(msg)
}

/// 软错误文案是否指向「模型不可用/非法/下线」这类可换模型重试的错误。
/// 判据是关键词组合（model/模型 + 不可用/非法/下线/支持/存在），不做整句匹配。
pub fn is_upstream_model_error(msg: &str) -> bool {
    let text = msg.trim().to_lowercase();
    if text.is_empty() {
        return false;
    }
    let has_model = text.contains("model") || text.contains("模型");
    if !has_model {
        return false;
    }
    [
        "illegal",
        "invalid",
        "unavailable",
        "unavailable now",
        "not supported",
        "unsupported",
        "offline",
        "不可用",
        "无法使用",
        "暂不可用",
        "非法",
        "下线",
        "不支持",
        "不存在",
    ]
    .iter()
    .any(|k| text.contains(k))
}

pub fn extract_text_from_value(value: &Value) -> Option<String> {
    match value {
        Value::String(s) => {
            let trimmed = s.trim();
            if (trimmed.starts_with('{') && trimmed.ends_with('}'))
                || (trimmed.starts_with('[') && trimmed.ends_with(']'))
            {
                if let Ok(nested) = serde_json::from_str::<Value>(trimmed) {
                    if let Some(found) = extract_text_from_value(&nested) {
                        return Some(found);
                    }
                }
            }
            return Some(s.to_string());
        }
        Value::Array(list) => {
            let mut parts: Vec<String> = Vec::new();
            for item in list {
                if let Some(found) = extract_text_from_value(item) {
                    if !found.trim().is_empty() && !is_noise_message(&found) {
                        parts.push(found);
                    }
                }
            }
            if !parts.is_empty() {
                return Some(parts.join(""));
            }
        }
        Value::Object(map) => {
            // 非流式兜底提取正文时绝不把 reasoning_content 思考链拼进最终答案
            let is_reasoning = map
                .get("chatType")
                .or_else(|| map.get("data").and_then(|d| d.get("chatType")))
                .and_then(|v| v.as_str())
                .map(|s| s.trim().eq_ignore_ascii_case("reasoning_content"))
                .unwrap_or(false);
            if is_reasoning {
                return None;
            }
            if let Some((t, content, _thinking)) = extract_stream_fields(value) {
                match t {
                    Some(1) | Some(4) | Some(12) => {
                        if let Some(text) = content.filter(|s| !s.trim().is_empty()) {
                            return Some(text);
                        }
                        return None;
                    }
                    Some(11) | Some(13) | Some(14) | Some(23) | Some(24) | Some(999) => {
                        return None;
                    }
                    Some(_) => {
                        return None;
                    }
                    None => {
                        if let Some(text) = content.filter(|s| !s.trim().is_empty()) {
                            return Some(text);
                        }
                    }
                }
            }
            if let Some(data) = map.get("data") {
                if let Some(found) = extract_text_from_value(data) {
                    if !found.trim().is_empty() && !is_noise_message(&found) {
                        return Some(found);
                    }
                }
            }
            if let Some(proc_info) = map.get("processInfo") {
                if let Some(found) = extract_text_from_value(proc_info) {
                    if !found.trim().is_empty() && !is_noise_message(&found) {
                        return Some(found);
                    }
                }
            }
            for key in ["content", "answer", "text", "msg"] {
                if let Some(Value::String(s)) = map.get(key) {
                    if !is_noise_message(s) {
                        return Some(s.to_string());
                    }
                }
            }
            if let Some(Value::String(s)) = map.get("message") {
                if !is_noise_message(s) {
                    return Some(s.to_string());
                }
            }
        }
        _ => {}
    }
    None
}

fn decode_hex_if_needed(text: &str) -> Option<String> {
    let cleaned: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    if cleaned.len() < 8 || cleaned.len() % 2 != 0 {
        return None;
    }
    if !cleaned.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let mut bytes = Vec::with_capacity(cleaned.len() / 2);
    let chars: Vec<char> = cleaned.chars().collect();
    let mut i = 0;
    while i + 1 < chars.len() {
        let hex = format!("{}{}", chars[i], chars[i + 1]);
        let byte = u8::from_str_radix(&hex, 16).ok()?;
        bytes.push(byte);
        i += 2;
    }
    if let Ok(decoded) = String::from_utf8(bytes.clone()) {
        return Some(decoded);
    }
    if bytes.len() % 2 == 0 {
        let mut u16s = Vec::with_capacity(bytes.len() / 2);
        let mut i = 0;
        while i + 1 < bytes.len() {
            u16s.push(u16::from_le_bytes([bytes[i], bytes[i + 1]]));
            i += 2;
        }
        if let Ok(decoded) = String::from_utf16(&u16s) {
            return Some(decoded);
        }
        u16s.clear();
        let mut j = 0;
        while j + 1 < bytes.len() {
            u16s.push(u16::from_be_bytes([bytes[j], bytes[j + 1]]));
            j += 2;
        }
        if let Ok(decoded) = String::from_utf16(&u16s) {
            return Some(decoded);
        }
    }
    None
}

fn parse_type(value: &Value) -> Option<i64> {
    match value {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.parse::<i64>().ok(),
        _ => None,
    }
}

fn extract_string_field(map: &serde_json::Map<String, Value>, key: &str) -> Option<String> {
    map.get(key).and_then(|v| v.as_str()).map(|s| s.to_string())
}

pub fn extract_stream_fields(
    value: &Value,
) -> Option<(Option<i64>, Option<String>, Option<String>)> {
    match value {
        Value::Object(map) => {
            if let Some(data) = map.get("data") {
                if let Some(found) = extract_stream_fields(data) {
                    return Some(found);
                }
            }
            if let Some(proc_info) = map.get("processInfo") {
                if let Some(found) = extract_stream_fields(proc_info) {
                    return Some(found);
                }
            }
            let t = map.get("type").and_then(parse_type);
            let content = extract_string_field(map, "content")
                .or_else(|| extract_string_field(map, "answer"))
                .or_else(|| extract_string_field(map, "text"));
            let thinking = extract_string_field(map, "thinking")
                .or_else(|| extract_string_field(map, "reasoning"))
                .or_else(|| extract_string_field(map, "reasoning_content"))
                .or_else(|| extract_string_field(map, "thinking_content"));

            if t.is_some() || content.is_some() || thinking.is_some() {
                return Some((t, content, thinking));
            }

            if let Some(msg) = extract_string_field(map, "msg") {
                return Some((None, Some(msg), None));
            }
            None
        }
        _ => None,
    }
}

fn decode_hex_fragments(text: &str) -> String {
    let mut out = String::new();
    let mut buf = String::new();
    for ch in text.chars() {
        if ch.is_ascii_hexdigit() {
            buf.push(ch);
        } else {
            out.push_str(&decode_hex_buffer(&buf));
            buf.clear();
            out.push(ch);
        }
    }
    out.push_str(&decode_hex_buffer(&buf));
    out
}

fn decode_hex_buffer(buf: &str) -> String {
    if buf.len() < 8 || buf.len() % 2 != 0 {
        return buf.to_string();
    }
    if let Some(decoded) = decode_hex_if_needed(buf) {
        if looks_like_text(&decoded) {
            return decoded;
        }
    }
    buf.to_string()
}

fn looks_like_text(text: &str) -> bool {
    let mut has_cjk = false;
    let mut printable = 0usize;
    for ch in text.chars() {
        if ch.is_control() && ch != '\n' && ch != '\r' && ch != '\t' {
            return false;
        }
        if ('\u{4E00}'..='\u{9FFF}').contains(&ch) {
            has_cjk = true;
        }
        if ch.is_alphanumeric() || ch.is_whitespace() || ('\u{4E00}'..='\u{9FFF}').contains(&ch) {
            printable += 1;
        }
    }
    has_cjk || printable >= 4
}

fn trim_trailing_hex_noise(text: &str) -> String {
    if text.len() < 120 {
        return text.to_string();
    }
    let trimmed = text.trim_end();
    let end_len = trimmed.len();
    let tail_window = end_len.saturating_sub(end_len / 4);
    let mut last_run_start: Option<usize> = None;
    let mut last_run_end: usize = 0;
    let bytes = trimmed.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i].is_ascii_hexdigit() {
            let start = i;
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_hexdigit() {
                i += 1;
            }
            let run_len = i - start;
            if run_len >= 120 && i >= tail_window {
                last_run_start = Some(start);
                last_run_end = i;
            }
        } else {
            i += 1;
        }
    }
    if let Some(start) = last_run_start {
        let suffix = &trimmed[last_run_end..];
        if suffix.trim().is_empty() && has_meaningful_text(&trimmed[..start]) {
            let run = &trimmed[start..last_run_end];
            if is_hex_gibberish_run(run) {
                return trimmed[..start].trim_end().to_string();
            }
        }
    }
    trimmed.to_string()
}

fn strip_hex_noise_runs(text: &str) -> String {
    if text.len() < 80 {
        return text.to_string();
    }
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut cursor = 0usize;
    let mut i = 0usize;

    while i < bytes.len() {
        if bytes[i].is_ascii_hexdigit() {
            let start = i;
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_hexdigit() {
                i += 1;
            }
            let run_len = i - start;
            if run_len >= 80 {
                let run = &text[start..i];
                if is_hex_gibberish_run(run) {
                    out.push_str(&text[cursor..start]);
                    cursor = i;
                }
            }
        } else {
            i += 1;
        }
    }
    out.push_str(&text[cursor..]);
    out
}

fn has_meaningful_text(text: &str) -> bool {
    let mut count = 0usize;
    for ch in text.chars() {
        if ('\u{4E00}'..='\u{9FFF}').contains(&ch) || ch.is_ascii_alphabetic() {
            count += 1;
            if count >= 4 {
                return true;
            }
        }
    }
    false
}

pub fn is_hex_gibberish_run(run: &str) -> bool {
    if run.len() < 80 {
        return false;
    }
    let zeros = run.chars().filter(|c| *c == '0').count();
    if zeros * 2 > run.len() {
        return true;
    }
    if let Some(decoded) = decode_hex_if_needed(run) {
        return !looks_like_text(&decoded);
    }
    true
}

fn strip_noise_prefix(text: &str) -> String {
    let mut current = text.trim_start().to_string();
    let noise_prefixes = [
        "操作成功",
        "请求完成",
        "success",
        "正在阅读文件",
        "正在读取文件",
    ];
    loop {
        let trimmed = current.trim_start();
        let mut changed = false;
        for prefix in noise_prefixes {
            if trimmed.starts_with(prefix) {
                current = trimmed[prefix.len()..].trim_start().to_string();
                changed = true;
                break;
            }
        }
        if !changed {
            break;
        }
    }
    current
}

fn strip_citation_markers(text: &str) -> String {
    static ONLY_CITATION_RE: OnceLock<regex::Regex> = OnceLock::new();
    static INLINE_CITATION_RE: OnceLock<regex::Regex> = OnceLock::new();
    let only_re = ONLY_CITATION_RE.get_or_init(|| {
        regex::Regex::new(r"^\s*!!\s*\d+\s*!!\s*$")
            .expect("standalone citation regex should be valid")
    });
    // 若回复只有 `!!2!!` 这类内容，视为用户显式要求输出，保留原样。
    if only_re.is_match(text) {
        return text.to_string();
    }
    let inline_re = INLINE_CITATION_RE.get_or_init(|| {
        regex::Regex::new(r"!!\s*\d+\s*!!").expect("inline citation regex should be valid")
    });
    inline_re.replace_all(text, "").to_string()
}

fn is_noise_message(value: &str) -> bool {
    let trimmed = value.trim();
    trimmed.is_empty()
        || trimmed == "操作成功"
        || trimmed == "请求完成"
        || trimmed == "success"
        || trimmed.starts_with("正在阅读文件")
        || trimmed.starts_with("正在读取文件")
}

pub fn clean_stream_chunk(raw: &str) -> Option<String> {
    if raw.trim().is_empty() {
        return None;
    }
    let cleaned = strip_noise_prefix(raw);
    if cleaned.trim().is_empty() || is_noise_message(&cleaned) {
        return None;
    }
    let decoded = decode_hex_fragments(&cleaned);
    let stripped = strip_hex_noise_runs(&decoded);
    let final_text =
        strip_citation_markers(&trim_trailing_hex_noise(&strip_noise_prefix(&stripped)));
    if final_text.trim().is_empty() || is_noise_message(&final_text) {
        None
    } else {
        Some(final_text)
    }
}

fn extract_json_objects(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut start: Option<usize> = None;
    let mut depth: i32 = 0;
    let mut in_string = false;
    let mut escape = false;

    for (i, ch) in raw.char_indices() {
        if in_string {
            if escape {
                escape = false;
                continue;
            }
            if ch == '\\' {
                escape = true;
                continue;
            }
            if ch == '"' {
                in_string = false;
            }
            continue;
        } else if ch == '"' {
            in_string = true;
            continue;
        }

        if ch == '{' || ch == '[' {
            if depth == 0 {
                start = Some(i);
            }
            depth += 1;
            continue;
        }

        if ch == '}' || ch == ']' {
            if depth > 0 {
                depth -= 1;
                if depth == 0 {
                    if let Some(s) = start {
                        out.push(raw[s..=i].to_string());
                        start = None;
                    }
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn soft_error_envelope_is_detected() {
        // 上游 200 + msg 软错误的几种典型形态
        let cases = [
            r#"{"code":500,"msg":"模型名非法","data":null,"success":false}"#,
            r#"{"code":200,"msg":"模型不可用","data":null}"#,
            r#"{"msg":"模型名非法"}"#,
            r#"{"success":false,"msg":"系统繁忙"}"#,
            r#"{"code":0,"msg":"模型不存在"}"#,
        ];
        for raw in cases {
            let json = serde_json::from_str::<Value>(raw).unwrap();
            assert!(
                extract_upstream_error_msg(&json).is_some(),
                "should detect soft error: {raw}"
            );
        }
    }

    #[test]
    fn normal_payloads_are_not_soft_errors() {
        // 正文含「模型」字样 / 正常流式分片 / 成功封套都不得误判
        let cases = [
            r#"{"type":4,"content":"这个模型推理很快"}"#,
            r#"{"type":1,"content":"模型","thinking":"推理"}"#,
            r#"{"code":200,"msg":"操作成功","data":"这是正文"}"#,
            r#"{"finish":1,"msg":"完成"}"#,
            r#"{"sessionId":"s1","msg":"ok"}"#,
            r#"{"processInfo":{"content":"正在检索"}}"#,
            r#"{"type":14,"msg":"引用元数据"}"#,
        ];
        for raw in cases {
            let json = serde_json::from_str::<Value>(raw).unwrap();
            assert!(
                extract_upstream_error_msg(&json).is_none(),
                "should NOT detect soft error: {raw}"
            );
        }
    }

    #[test]
    fn model_error_keyword_matching() {
        assert!(is_upstream_model_error("模型名非法"));
        assert!(is_upstream_model_error("模型不可用"));
        assert!(is_upstream_model_error("Illegal model name"));
        assert!(is_upstream_model_error("model unavailable now"));
        assert!(!is_upstream_model_error("系统繁忙，请稍后重试"));
        assert!(!is_upstream_model_error("这个模型推理很快"));
        assert!(!is_upstream_model_error(""));
    }

    #[test]
    fn non_stream_parse_drops_soft_error() {
        // 非流式 /ai_chat 把上游 streamAnswer 响应整包交给 parse_ai_stream_text；
        // 软错误不得当作答案文本返回。
        let out = parse_ai_stream_text(r#"{"code":200,"msg":"模型不可用","data":null}"#);
        assert!(out.trim().is_empty(), "soft error leaked as answer: {out}");
    }

    #[test]
    fn build_effective_ask_preserves_clean_user_prompt() {
        assert_eq!(
            build_effective_ask("  今天图书馆几点闭馆？  "),
            "今天图书馆几点闭馆？"
        );
    }

    #[test]
    fn legacy_prefix_and_html_entities_are_cleaned() {
        let legacy = "你是通用校园助手。请直接给出最终答案。要求：1) 简体中文\n\n用户问题：只回复&ldquo;已记住&rdquo;";
        assert_eq!(clean_history_text(legacy, true), "只回复“已记住”");
        let truncated = "你是通用校园助手。请直接给出最终答案。要求：1) 使用简体中文";
        assert_eq!(clean_history_text(truncated, true), "");
        assert_eq!(
            clean_history_text("1 &lt; 2 &amp; &quot;ok&quot;", false),
            "1 < 2 & \"ok\""
        );
    }

    #[test]
    fn non_stream_extract_excludes_reasoning_and_parses_string_timestamps() {
        let thinking_frame = serde_json::json!({
            "data": { "type": 1, "chatType": "reasoning_content", "thinking": "内部思考过程", "content": "" }
        });
        assert!(extract_text_from_value(&thinking_frame).is_none());

        let answer_frame = serde_json::json!({
            "data": { "type": 1, "chatType": "chat", "thinking": "", "content": "这是最终回答" }
        });
        assert_eq!(
            extract_text_from_value(&answer_frame).as_deref(),
            Some("这是最终回答")
        );

        let rec = serde_json::json!({ "createTime": "2026-12-28 14:22:01" });
        assert!(parse_remote_timestamp_ms(&rec) > 1_700_000_000_000);
    }
}
