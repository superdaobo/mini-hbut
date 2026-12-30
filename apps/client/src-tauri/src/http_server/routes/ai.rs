//! AI 助手路由与 Handler：会话初始化、文件上传、普通/流式对话、
//! 会话管理，以及流式事件归一化辅助函数。

use axum::extract::State;
use axum::http::header::{HeaderName, CACHE_CONTROL};
use axum::http::StatusCode;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Json, Router};
use chrono::Utc;
use futures::{FutureExt, StreamExt};
use reqwest::header::{HeaderMap, HeaderValue};
use serde::Deserialize;
use std::convert::Infallible;
use std::time::Instant;

use crate::http_server::response::{err, ok, ApiResponse};
use crate::http_server::state::HttpState;

// ────────────────────────────────────────────────────────────
#[derive(Debug, Deserialize)]
struct AiUploadRequest {
    token: String,
    blade_auth: String,
    file_content: Option<String>,
    file_base64: Option<String>,
    file_mime: Option<String>,
    file_name: String,
}

// ────────────────────────────────────────────────────────────
#[derive(Debug, Deserialize)]
struct AiChatRequest {
    token: String,
    blade_auth: String,
    question: String,
    upload_url: Option<String>,
    user_attachment: Option<String>,
    model: Option<String>,
    session_id: Option<String>,
    /// 对话模式："direct"（默认空文件直答）或 "web"（不传空文件 + networkFlag=1 真联网）
    network_mode: Option<String>,
    /// 是否转发上游 type=11 16kHz PCM 语音流（默认 true，不阻塞文字结束）
    enable_audio: Option<bool>,
}

// ────────────────────────────────────────────────────────────
#[derive(Debug, Deserialize)]
struct AiSessionRenameRequest {
    token: String,
    blade_auth: String,
    session_id: String,
    title: String,
}

// ────────────────────────────────────────────────────────────
#[derive(Debug, Deserialize)]
struct AiSessionNewRequest {
    token: String,
    blade_auth: String,
}

// ────────────────────────────────────────────────────────────
#[derive(Debug, Deserialize)]
struct AiSessionHistoryRequest {
    token: String,
    blade_auth: String,
    current: Option<i64>,
    size: Option<i64>,
    ask: Option<String>,
}

// ────────────────────────────────────────────────────────────
#[derive(Debug, Deserialize)]
struct AiSessionMessagesRequest {
    token: String,
    blade_auth: String,
    session_id: String,
}

// ────────────────────────────────────────────────────────────
#[derive(Debug, Deserialize)]
struct AiSessionDeleteRequest {
    token: String,
    blade_auth: String,
    session_id: String,
}

// ────────────────────────────────────────────────────────────
async fn ai_init(
    State(state): State<HttpState>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let mut client = state.client.read().await.clone();
    let result = std::panic::AssertUnwindSafe(client.init_ai_session())
        .catch_unwind()
        .await;
    if !client.same_ai_session(&*state.client.read().await) {
        return Err(err(
            StatusCode::UNAUTHORIZED,
            "会话已变更",
            "请重新打开助手".to_string(),
        ));
    }
    match result {
        Ok(Ok((token, blade_auth))) => Ok(ok(serde_json::json!({
            "success": true,
            "token": token,
            "blade_auth": blade_auth
        }))),
        Ok(Err(e)) => Err(err(StatusCode::BAD_REQUEST, "业务错误", e.to_string())),
        Err(_) => Err(err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "系统错误",
            "AI 初始化失败".to_string(),
        )),
    }
}

// ────────────────────────────────────────────────────────────
async fn ai_upload(
    State(_state): State<HttpState>,
    Json(req): Json<AiUploadRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let res = crate::modules::ai::hbut_ai_upload(
        req.token,
        req.blade_auth,
        req.file_content.unwrap_or_default(),
        req.file_name,
        req.file_base64,
        req.file_mime,
    )
    .await
    .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))?;
    Ok(ok(serde_json::json!({
        "success": res.success,
        "link": res.link,
        "msg": res.msg
    })))
}

// ────────────────────────────────────────────────────────────
async fn ai_chat_session_new(
    State(_state): State<HttpState>,
    Json(req): Json<AiSessionNewRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let session_id = crate::modules::ai::create_ai_remote_session(&req.token, &req.blade_auth)
        .await
        .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e))?;
    Ok(ok(serde_json::json!({ "session_id": session_id })))
}

// ────────────────────────────────────────────────────────────
async fn ai_chat_session_history(
    State(_state): State<HttpState>,
    Json(req): Json<AiSessionHistoryRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let page = crate::modules::ai::fetch_ai_session_history(
        &req.token,
        &req.blade_auth,
        req.current.unwrap_or(1),
        req.size.unwrap_or(20),
        req.ask.as_deref(),
    )
    .await
    .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e))?;
    Ok(ok(
        serde_json::to_value(page).unwrap_or_else(|_| serde_json::json!({}))
    ))
}

// ────────────────────────────────────────────────────────────
async fn ai_chat_session_messages(
    State(_state): State<HttpState>,
    Json(req): Json<AiSessionMessagesRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let payload =
        crate::modules::ai::fetch_ai_session_messages(&req.token, &req.blade_auth, &req.session_id)
            .await
            .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e))?;
    Ok(ok(
        serde_json::to_value(payload).unwrap_or_else(|_| serde_json::json!({}))
    ))
}

// ────────────────────────────────────────────────────────────
async fn ai_chat_session_delete(
    State(_state): State<HttpState>,
    Json(req): Json<AiSessionDeleteRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    crate::modules::ai::delete_ai_session(&req.token, &req.blade_auth, &req.session_id)
        .await
        .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e))?;
    Ok(ok(
        serde_json::json!({ "success": true, "session_id": req.session_id }),
    ))
}

// ────────────────────────────────────────────────────────────
async fn ai_chat_session_rename(
    State(_state): State<HttpState>,
    Json(req): Json<AiSessionRenameRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let title = crate::modules::ai::rename_ai_session(
        &req.token,
        &req.blade_auth,
        &req.session_id,
        &req.title,
    )
    .await
    .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e))?;
    Ok(ok(serde_json::json!({
        "success": true,
        "session_id": req.session_id,
        "title": title
    })))
}

// ────────────────────────────────────────────────────────────
async fn ai_chat(
    State(_state): State<HttpState>,
    Json(req): Json<AiChatRequest>,
) -> Result<Json<ApiResponse<serde_json::Value>>, (StatusCode, Json<ApiResponse<serde_json::Value>>)>
{
    let res = crate::modules::ai::hbut_ai_chat(
        req.token,
        req.blade_auth,
        req.question,
        req.user_attachment.or(req.upload_url).unwrap_or_default(),
        req.model.unwrap_or_else(|| "qwen-max".to_string()),
        req.session_id,
    )
    .await
    .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))?;
    Ok(ok(serde_json::json!({"success": true, "data": res})))
}

// ────────────────────────────────────────────────────────────
async fn ai_chat_stream(
    State(_state): State<HttpState>,
    Json(req): Json<AiChatRequest>,
) -> Result<Response, (StatusCode, Json<ApiResponse<serde_json::Value>>)> {
    let token = req.token;
    let blade_auth = req.blade_auth;
    let question = req.question;
    let model = req.model.unwrap_or_else(|| "qwen-max".to_string());
    let user_attachment = req.user_attachment.or(req.upload_url).unwrap_or_default();
    let user_attachment_trimmed = user_attachment.trim();
    let web_mode = req
        .network_mode
        .as_deref()
        .map(|s| s.trim().eq_ignore_ascii_case("web"))
        .unwrap_or(false)
        && user_attachment_trimmed.is_empty();
    let enable_audio = req.enable_audio.unwrap_or(true);

    // 实测规则：
    // - 联网模式（无用户附件）：不传 uploadUrl + networkFlag=1 → 走真实联网检索；
    // - 直答模式 / 带附件模式：复用缓存空文件或用户附件 + networkFlag=0 → 直通大模型且提速约一倍。
    let (final_upload_url, network_flag) = if web_mode {
        (String::new(), "1")
    } else {
        let link = crate::modules::ai::ensure_stream_upload_url(
            &token,
            &blade_auth,
            user_attachment_trimmed,
        )
        .await;
        if link.trim().is_empty() {
            (String::new(), "1")
        } else {
            (link, "0")
        }
    };
    let effective_question = crate::modules::ai::build_effective_ask(&question);

    let remote_session_id = req.session_id.unwrap_or_default().trim().to_string();
    let session_id = if remote_session_id.is_empty() {
        crate::modules::ai::create_ai_remote_session(&token, &blade_auth)
            .await
            .unwrap_or_else(|_| format!("session-{}", Utc::now().timestamp_millis()))
    } else {
        remote_session_id
    };

    let url =
        "https://virtualhuman2h5.59wanmei.com/apis/virtualhuman/serverApi/question/streamAnswer";
    let mut headers = HeaderMap::new();
    if !blade_auth.is_empty() {
        headers.insert(
            "blade-auth",
            HeaderValue::from_str(&blade_auth)
                .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))?,
        );
    }
    headers.insert("Accept", HeaderValue::from_static("text/event-stream"));
    headers.insert("Accept-Encoding", HeaderValue::from_static("identity"));
    headers.insert("Cache-Control", HeaderValue::from_static("no-cache"));
    let referer = format!(
        "https://virtualhuman2h5.59wanmei.com/digitalPeople3/index.html?token={}",
        token
    );
    headers.insert(
        "Referer",
        HeaderValue::from_str(&referer)
            .map_err(|e| err(StatusCode::BAD_REQUEST, "业务错误", e.to_string()))?,
    );

    let timestamp = Utc::now().timestamp_millis().to_string();

    let mut params: Vec<(&str, String)> = vec![
        ("ask", effective_question),
        ("sessionId", session_id.clone()),
        ("model", model.clone()),
        ("timestamp", timestamp),
        ("serviceModel", "default".to_string()),
        ("datasetFlag", "0".to_string()),
        // 按用户要求强制走检索/知识模式。
        ("networkFlag", network_flag.to_string()),
    ];
    if !final_upload_url.trim().is_empty() {
        params.push(("uploadUrl", final_upload_url));
    }

    let client = reqwest::Client::new();
    let response = client
        .post(url)
        .headers(headers)
        .form(&params)
        .send()
        .await
        .map_err(|e| {
            // epic #1145 E6：网络层失败给可读文案，断网时不透传 reqwest 原始错误
            err(
                StatusCode::BAD_REQUEST,
                "业务错误",
                crate::modules::ai::ai_network_error_message(&e),
            )
        })?;

    let mut stream = response.bytes_stream();
    let event_stream = async_stream::stream! {
        let mut buffer = String::new();
        let mut utf8_pending: Vec<u8> = Vec::new();
        let mut emitted_content: bool = false;
        let mut text_finished_at: Option<Instant> = None;
        let session_payload = serde_json::json!({
            "event": "session",
            "session_id": session_id
        }).to_string();
        yield Ok::<Event, Infallible>(Event::default().data(session_payload));
        use tokio::time::{timeout, Duration};
        let start = Instant::now();
        // 实测 3.5 万字首字耗时 ~20s、单帧停顿可达 11s，DeepSeek 复杂推理可达 ~40s；
        // 取消 8s 自杀超时，放宽空闲超时至 120s、总时长至 300s。
        let max_duration = Duration::from_secs(300);
        let idle_timeout = Duration::from_secs(120);
        let audio_tail_idle_timeout = Duration::from_secs(4);
        let audio_tail_max_duration = Duration::from_secs(20);
        loop {
            if start.elapsed() > max_duration {
                let payload = serde_json::json!({"event":"done","reason":"timeout"}).to_string();
                yield Ok(Event::default().data(payload));
                return;
            }
            if let Some(finished_at) = text_finished_at {
                if finished_at.elapsed() > audio_tail_max_duration {
                    let payload = serde_json::json!({"event":"done"}).to_string();
                    yield Ok(Event::default().data(payload));
                    return;
                }
            }
            let wait_timeout = if text_finished_at.is_some() {
                audio_tail_idle_timeout
            } else {
                idle_timeout
            };
            let next = timeout(wait_timeout, stream.next()).await;
            let item = match next {
                Ok(Some(item)) => item,
                Ok(None) => break,
                Err(_) => {
                    let payload = if text_finished_at.is_some() {
                        serde_json::json!({"event":"done"}).to_string()
                    } else {
                        serde_json::json!({"event":"done","reason":"idle_timeout"}).to_string()
                    };
                    yield Ok(Event::default().data(payload));
                    return;
                }
            };
            let chunk = match item {
                Ok(bytes) => {
                    utf8_pending.extend_from_slice(&bytes);
                    decode_utf8_stream_chunk(&mut utf8_pending)
                }
                Err(_) => break,
            };
            if chunk.is_empty() {
                continue;
            }
            buffer.push_str(&chunk);
            while let Some(pos) = buffer.find('\n') {
                let line = buffer[..pos].trim().to_string();
                buffer = buffer[pos + 1..].to_string();
                if line.is_empty() {
                    continue;
                }
                for event_payload in normalize_ai_stream_events(&line, enable_audio) {
                    if is_done_event(&event_payload) {
                        yield Ok(Event::default().data(event_payload.to_string()));
                        return;
                    }
                    if let Some(event_name) = event_payload.get("event").and_then(|v| v.as_str()) {
                        if event_name == "text_done" {
                            // 只有已经实际收到正文/思考分片后才进入尾帧音频等待；
                            // 防止 file_processing 等前置阶段帧的 finish=1 提前掐断流。
                            if emitted_content && text_finished_at.is_none() {
                                text_finished_at = Some(Instant::now());
                                yield Ok(Event::default().data(event_payload.to_string()));
                                if !enable_audio {
                                    let done = serde_json::json!({"event":"done"}).to_string();
                                    yield Ok(Event::default().data(done));
                                    return;
                                }
                            }
                            continue;
                        }
                        if event_name == "delta" || event_name == "thinking" {
                            emitted_content = true;
                        }
                    }
                    yield Ok(Event::default().data(event_payload.to_string()));
                }
            }
            for raw in drain_json_objects(&mut buffer) {
                if raw.trim().is_empty() {
                    continue;
                }
                for event_payload in normalize_ai_stream_events(&raw, enable_audio) {
                    if is_done_event(&event_payload) {
                        yield Ok(Event::default().data(event_payload.to_string()));
                        return;
                    }
                    if let Some(event_name) = event_payload.get("event").and_then(|v| v.as_str()) {
                        if event_name == "text_done" {
                            // 只有已经实际收到正文/思考分片后才进入尾帧音频等待；
                            // 防止 file_processing 等前置阶段帧的 finish=1 提前掐断流。
                            if emitted_content && text_finished_at.is_none() {
                                text_finished_at = Some(Instant::now());
                                yield Ok(Event::default().data(event_payload.to_string()));
                                if !enable_audio {
                                    let done = serde_json::json!({"event":"done"}).to_string();
                                    yield Ok(Event::default().data(done));
                                    return;
                                }
                            }
                            continue;
                        }
                        if event_name == "delta" || event_name == "thinking" {
                            emitted_content = true;
                        }
                    }
                    yield Ok(Event::default().data(event_payload.to_string()));
                }
            }
        }
        if !utf8_pending.is_empty() {
            let tail = String::from_utf8_lossy(&utf8_pending).to_string();
            if !tail.is_empty() {
                buffer.push_str(&tail);
            }
            utf8_pending.clear();
        }
        if !buffer.trim().is_empty() && text_finished_at.is_none() {
            let final_text = crate::modules::ai::parse_ai_stream_text(&buffer);
            if !final_text.trim().is_empty() && !emitted_content {
                let payload = serde_json::json!({"event":"delta","delta":final_text}).to_string();
                yield Ok(Event::default().data(payload));
            }
        }
        let done = serde_json::json!({"event":"done"}).to_string();
        yield Ok(Event::default().data(done));
    };

    let mut sse_resp = Sse::new(event_stream)
        .keep_alive(
            KeepAlive::new()
                .interval(std::time::Duration::from_secs(10))
                .text("keep-alive"),
        )
        .into_response();
    sse_resp.headers_mut().insert(
        CACHE_CONTROL,
        HeaderValue::from_static("no-cache, no-transform"),
    );
    sse_resp.headers_mut().insert(
        HeaderName::from_static("x-accel-buffering"),
        HeaderValue::from_static("no"),
    );
    Ok(sse_resp)
}

// ────────────────────────────────────────────────────────────
fn normalize_ai_stream_events(raw_line: &str, enable_audio: bool) -> Vec<serde_json::Value> {
    let mut out: Vec<serde_json::Value> = Vec::new();
    let mut raw = raw_line.trim();
    if let Some(stripped) = raw.strip_prefix("data:") {
        raw = stripped.trim();
    }
    if raw.is_empty() {
        return out;
    }
    if raw == "[DONE]" {
        out.push(serde_json::json!({"event":"done"}));
        return out;
    }
    if raw.len() >= 120 && raw.chars().all(|c| c.is_ascii_hexdigit()) {
        if crate::modules::ai::is_hex_gibberish_run(raw) {
            return out;
        }
    }
    // 一些源站会把多个 JSON 对象粘在同一行（无换行分隔），这里先拆包再递归归一化。
    if raw.starts_with('{') {
        let mut packed = raw.to_string();
        let objects = drain_json_objects(&mut packed);
        if objects.len() > 1 && packed.trim().is_empty() {
            for item in objects {
                for ev in normalize_ai_stream_events(&item, enable_audio) {
                    out.push(ev);
                }
            }
            return out;
        }
    }
    let mut extracted: Option<String> = None;
    if raw.starts_with('{') || raw.starts_with('[') {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(raw) {
            let chat_type = extract_chat_type(&json).unwrap_or("");
            let is_done_chat = chat_type.eq_ignore_ascii_case("done");
            let is_reasoning_chat = chat_type.eq_ignore_ascii_case("reasoning_content");
            let is_file_processing = chat_type.eq_ignore_ascii_case("file_processing");
            let finish_flag = is_finish_event_payload(&json);
            // 上游 200 软错误（{code,msg} 形态，如“模型名非法”）转成显式 error 事件，
            // 前端据 model_keyword 决定是否轮换下一个候选模型，不再混进正文 delta。
            if let Some(err_msg) = crate::modules::ai::extract_upstream_error_msg(&json) {
                let model_keyword = crate::modules::ai::is_upstream_model_error(&err_msg);
                out.push(serde_json::json!({
                    "event": "error",
                    "message": err_msg,
                    "model_keyword": model_keyword,
                }));
                return out;
            }
            if is_done_chat {
                out.push(serde_json::json!({"event":"text_done"}));
                return out;
            }
            if is_reference_payload(&json) {
                return out;
            }
            if let Some((t, content, thinking)) = crate::modules::ai::extract_stream_fields(&json) {
                if let Some(stream_type) = t {
                    match stream_type {
                        -1 => {
                            if let Some(content_text) = content {
                                if let Some(cleaned) =
                                    crate::modules::ai::clean_stream_chunk(&content_text)
                                {
                                    out.push(
                                        serde_json::json!({"event":"replace","content":cleaned}),
                                    );
                                }
                            }
                            if finish_flag {
                                out.push(serde_json::json!({"event":"text_done"}));
                            }
                            return out;
                        }
                        1 => {
                            let content_cleaned = content
                                .as_deref()
                                .and_then(crate::modules::ai::clean_stream_chunk);
                            let thinking_cleaned = thinking
                                .as_deref()
                                .and_then(crate::modules::ai::clean_stream_chunk);

                            if let Some(cleaned) = thinking_cleaned.clone() {
                                out.push(serde_json::json!({"event":"thinking","delta":cleaned}));
                            }
                            if let Some(cleaned) = content_cleaned.clone() {
                                if is_reasoning_chat && thinking_cleaned.is_none() {
                                    out.push(
                                        serde_json::json!({"event":"thinking","delta":cleaned}),
                                    );
                                } else if Some(&cleaned) != thinking_cleaned.as_ref() {
                                    out.push(serde_json::json!({"event":"delta","delta":cleaned}));
                                }
                            }
                            // reasoning_content / file_processing 阶段的 finish=1 只是子阶段结束，不是全文结束
                            if finish_flag
                                && !is_reasoning_chat
                                && !is_file_processing
                                && thinking_cleaned.is_none()
                            {
                                out.push(serde_json::json!({"event":"text_done"}));
                            }
                            return out;
                        }
                        // type=11 实测为 16kHz 16-bit 单声道 PCM 十六进制语音流，绝不是 thinking。
                        11 => {
                            if enable_audio {
                                if let Some(hex_audio) = content {
                                    let trimmed_hex = hex_audio.trim();
                                    if !trimmed_hex.is_empty()
                                        && trimmed_hex.len() % 2 == 0
                                        && trimmed_hex.bytes().all(|b| b.is_ascii_hexdigit())
                                    {
                                        out.push(serde_json::json!({
                                            "event": "audio",
                                            "hex": trimmed_hex,
                                        }));
                                    }
                                }
                            }
                            if finish_flag {
                                out.push(serde_json::json!({"event":"done"}));
                            }
                            return out;
                        }
                        // 源站正文分片事件（不同模型/通道会返回不同 type）
                        4 | 12 => {
                            let thinking_cleaned = thinking
                                .as_deref()
                                .and_then(crate::modules::ai::clean_stream_chunk);
                            if let Some(cleaned) = thinking_cleaned.clone() {
                                out.push(serde_json::json!({"event":"thinking","delta":cleaned}));
                            }
                            if let Some(content_text) = content.as_deref() {
                                if let Some(cleaned) =
                                    crate::modules::ai::clean_stream_chunk(content_text)
                                {
                                    if is_reasoning_chat && thinking_cleaned.is_none() {
                                        out.push(
                                            serde_json::json!({"event":"thinking","delta":cleaned}),
                                        );
                                    } else {
                                        out.push(
                                            serde_json::json!({"event":"delta","delta":cleaned}),
                                        );
                                    }
                                }
                            }
                            if finish_flag
                                && !is_reasoning_chat
                                && !is_file_processing
                                && thinking_cleaned.is_none()
                            {
                                out.push(serde_json::json!({"event":"text_done"}));
                            }
                            return out;
                        }
                        // 进度/状态帧（如 file_processing "正在阅读文件..."）：其 finish=1 仅表示读文件结束，绝不触发 text_done
                        24 | 999 => {
                            if let Some(progress) = extract_progress_text(&json) {
                                if !progress.trim().is_empty() {
                                    out.push(
                                        serde_json::json!({"event":"progress","message":progress}),
                                    );
                                }
                            }
                            return out;
                        }
                        // 引用/检索/推荐问题元数据对象，直接忽略，防止 JSON 污染正文。
                        13 | 14 | 23 => {
                            return out;
                        }
                        // 其他未知 type 不走兜底提取，避免整包 JSON 被当成正文输出。
                        _ => {
                            return out;
                        }
                    }
                } else {
                    if let Some(content_text) = content.or(thinking) {
                        if let Some(cleaned) = crate::modules::ai::clean_stream_chunk(&content_text)
                        {
                            if is_reasoning_chat {
                                out.push(serde_json::json!({"event":"thinking","delta":cleaned}));
                            } else {
                                out.push(serde_json::json!({"event":"delta","delta":cleaned}));
                            }
                        }
                    }
                    if finish_flag && !is_reasoning_chat && !is_file_processing {
                        out.push(serde_json::json!({"event":"text_done"}));
                    }
                    return out;
                }
            }
            extracted = crate::modules::ai::extract_text_from_value(&json);
            if finish_flag
                && !is_file_processing
                && !is_reasoning_chat
                && extracted.as_deref().unwrap_or("").trim().is_empty()
            {
                out.push(serde_json::json!({"event":"text_done"}));
                return out;
            }
        }
    }
    let candidate = extracted.unwrap_or_else(|| raw.to_string());
    if let Some(cleaned) = crate::modules::ai::clean_stream_chunk(&candidate) {
        out.push(serde_json::json!({"event":"delta","delta":cleaned}));
    }
    out
}

// ────────────────────────────────────────────────────────────
fn is_done_event(event: &serde_json::Value) -> bool {
    event.get("event").and_then(|v| v.as_str()) == Some("done")
}

// ────────────────────────────────────────────────────────────
fn is_reference_payload(value: &serde_json::Value) -> bool {
    if let Some(obj) = value.as_object() {
        if let Some(chat_type) = obj.get("chatType").and_then(|v| v.as_str()) {
            if chat_type == "network_ref" {
                return true;
            }
        }
        if obj.contains_key("shardingInformation") {
            return true;
        }
        if let Some(data) = obj.get("data") {
            if let Some(data_obj) = data.as_object() {
                if let Some(chat_type) = data_obj.get("chatType").and_then(|v| v.as_str()) {
                    if chat_type == "network_ref" {
                        return true;
                    }
                }
                if data_obj.contains_key("shardingInformation") {
                    return true;
                }
                if data_obj.get("ref_content").is_some() && data_obj.get("ref_name").is_some() {
                    return true;
                }
            }
        }
    }
    false
}

// ────────────────────────────────────────────────────────────
fn extract_chat_type(value: &serde_json::Value) -> Option<&str> {
    if let Some(ct) = value.get("chatType").and_then(|v| v.as_str()) {
        let trimmed = ct.trim();
        if !trimmed.is_empty() {
            return Some(trimmed);
        }
    }
    if let Some(ct) = value
        .get("data")
        .and_then(|d| d.get("chatType"))
        .and_then(|v| v.as_str())
    {
        let trimmed = ct.trim();
        if !trimmed.is_empty() {
            return Some(trimmed);
        }
    }
    None
}

// ────────────────────────────────────────────────────────────
fn is_finish_event_payload(value: &serde_json::Value) -> bool {
    fn is_finish_flag(v: &serde_json::Value) -> bool {
        match v {
            serde_json::Value::Number(n) => n.as_i64() == Some(1),
            serde_json::Value::String(s) => s.trim() == "1",
            _ => false,
        }
    }
    if let Some(v) = value.get("finish") {
        if is_finish_flag(v) {
            return true;
        }
    }
    if let Some(data) = value.get("data") {
        if let Some(v) = data.get("finish") {
            if is_finish_flag(v) {
                return true;
            }
        }
    }
    false
}

// ────────────────────────────────────────────────────────────
fn extract_progress_text(value: &serde_json::Value) -> Option<String> {
    if let Some(obj) = value.as_object() {
        if let Some(process_info) = obj.get("processInfo") {
            if let Some(s) = process_info.as_str() {
                let trimmed = s.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_string());
                }
            }
            if let Some(proc_obj) = process_info.as_object() {
                for key in ["content", "msg", "text"] {
                    if let Some(s) = proc_obj.get(key).and_then(|v| v.as_str()) {
                        let trimmed = s.trim();
                        if !trimmed.is_empty() {
                            return Some(trimmed.to_string());
                        }
                    }
                }
            }
        }
        for key in ["message", "msg"] {
            if let Some(s) = obj.get(key).and_then(|v| v.as_str()) {
                let trimmed = s.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_string());
                }
            }
        }
    }
    None
}

// ────────────────────────────────────────────────────────────
fn decode_utf8_stream_chunk(bytes: &mut Vec<u8>) -> String {
    if bytes.is_empty() {
        return String::new();
    }
    let mut out = String::new();
    loop {
        match std::str::from_utf8(bytes) {
            Ok(valid) => {
                out.push_str(valid);
                bytes.clear();
                break;
            }
            Err(err) => {
                let valid_up_to = err.valid_up_to();
                if valid_up_to > 0 {
                    if let Ok(valid) = std::str::from_utf8(&bytes[..valid_up_to]) {
                        out.push_str(valid);
                    }
                    bytes.drain(..valid_up_to);
                }
                match err.error_len() {
                    None => {
                        break;
                    }
                    Some(err_len) => {
                        let drop_len = err_len.min(bytes.len());
                        if drop_len == 0 {
                            break;
                        }
                        bytes.drain(..drop_len);
                        out.push('�');
                    }
                }
            }
        }
        if bytes.is_empty() {
            break;
        }
    }
    out
}

// ────────────────────────────────────────────────────────────
fn drain_json_objects(buffer: &mut String) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut start: Option<usize> = None;
    let mut depth: i32 = 0;
    let mut in_string = false;
    let mut escape = false;
    let mut last_end = 0usize;

    for (i, ch) in buffer.char_indices() {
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
                        out.push(buffer[s..=i].to_string());
                        last_end = i + 1;
                        start = None;
                    }
                }
            }
        }
    }

    if last_end > 0 {
        buffer.replace_range(0..last_end, "");
    } else if start.is_none() && buffer.len() > 65536 {
        buffer.clear();
    }

    out
}

// GENERATED DOMAIN ROUTERS — 路由协议由原始 method+path 清单生成。

pub(crate) fn router() -> Router<HttpState> {
    Router::new()
        .route("/ai_init", post(ai_init))
        .route("/ai_upload", post(ai_upload))
        .route("/ai_chat", post(ai_chat))
        .route("/ai_chat_stream", post(ai_chat_stream))
        .route("/ai_chat_session/new", post(ai_chat_session_new))
        .route("/ai_chat_session/history", post(ai_chat_session_history))
        .route("/ai_chat_session/messages", post(ai_chat_session_messages))
        .route("/ai_chat_session/rename", post(ai_chat_session_rename))
        .route("/ai_chat_session/delete", post(ai_chat_session_delete))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deepseek_file_processing_and_reasoning_finish_do_not_cut_stream() {
        // 1. file_processing (type=24) 带 finish=1 绝不能触发 text_done
        let fp = r#"data:{"data":{"type":24,"chatType":"file_processing","processInfo":"正在阅读文件...","finish":1}}"#;
        let evs = normalize_ai_stream_events(fp, true);
        assert!(evs
            .iter()
            .all(|e| e.get("event").and_then(|v| v.as_str()) != Some("text_done")));

        // 2. reasoning_content (type=1) 思考帧带 finish=1 必须输出 thinking 且不触发 text_done
        let think = r#"data:{"data":{"type":1,"chatType":"reasoning_content","thinking":"先分析虚短虚断","finish":1}}"#;
        let evs2 = normalize_ai_stream_events(think, true);
        assert_eq!(evs2.len(), 1);
        assert_eq!(evs2[0]["event"], "thinking");
        assert_eq!(evs2[0]["delta"], "先分析虚短虚断");

        // 3. 正文帧输出 delta
        let ans = r#"data:{"data":{"type":1,"chatType":"chat","content":"理想集成运放是..."}}"#;
        let evs3 = normalize_ai_stream_events(ans, true);
        assert_eq!(evs3.len(), 1);
        assert_eq!(evs3[0]["event"], "delta");

        // 4. type=11 音频帧输出 audio
        let audio = r#"data:{"data":{"type":11,"content":"00112233"}}"#;
        let evs4 = normalize_ai_stream_events(audio, true);
        assert_eq!(evs4.len(), 1);
        assert_eq!(evs4[0]["event"], "audio");
        assert_eq!(evs4[0]["hex"], "00112233");

        // 5. chatType=done 才触发 text_done
        let done = r#"data:{"data":{"chatType":"done","finish":1}}"#;
        let evs5 = normalize_ai_stream_events(done, true);
        assert_eq!(evs5.len(), 1);
        assert_eq!(evs5[0]["event"], "text_done");
    }
}
