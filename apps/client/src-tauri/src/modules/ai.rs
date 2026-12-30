//! AI 模块 Tauri 强类型薄壳（#1482：核心实现已下沉 `mini_hbut_core::modules::ai`）。

use tauri::State;

use crate::AppState;

pub use mini_hbut_core::modules::ai::{
    ai_network_error_message, build_effective_ask, clean_stream_chunk, create_ai_remote_session,
    decode_basic_html_entities, delete_ai_session, ensure_stream_upload_url,
    extract_stream_fields, extract_text_from_value, extract_upstream_error_msg,
    fetch_ai_session_history, fetch_ai_session_messages, is_hex_gibberish_run,
    is_upstream_model_error, parse_ai_stream_text, rename_ai_session, strip_legacy_ai_prefix,
    AiInitResponse, AiModelOption, AiUploadResponse,
};

#[tauri::command]
pub async fn hbut_ai_init(state: State<'_, AppState>) -> Result<AiInitResponse, String> {
    mini_hbut_core::modules::ai::hbut_ai_init(&state).await
}

#[tauri::command]
pub async fn hbut_ai_upload(
    token: String,
    blade_auth: String,
    file_content: String,
    file_name: String,
    file_base64: Option<String>,
    file_mime: Option<String>,
) -> Result<AiUploadResponse, String> {
    mini_hbut_core::modules::ai::hbut_ai_upload(
        token,
        blade_auth,
        file_content,
        file_name,
        file_base64,
        file_mime,
    )
    .await
}

#[tauri::command]
pub async fn hbut_ai_chat(
    token: String,
    blade_auth: String,
    question: String,
    upload_url: String,
    model: String,
    session_id: Option<String>,
) -> Result<String, String> {
    mini_hbut_core::modules::ai::hbut_ai_chat(
        token, blade_auth, question, upload_url, model, session_id,
    )
    .await
}
