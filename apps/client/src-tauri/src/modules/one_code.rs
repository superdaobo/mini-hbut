//! 一码通模块 Tauri 强类型薄壳（#1482：核心实现已下沉 `mini_hbut_core::modules::one_code`）。

use serde_json::Value;
use tauri::State;

use crate::AppState;

pub use mini_hbut_core::modules::one_code::{
    apply_room_selection, build_one_code_pay_open_url, build_selected_roomverify_candidates,
    swae_write_response_ok, OneCodeAppOpenPrepareResponse, OneCodeTokenResponse, RoomSelectionPlan,
};

#[tauri::command]
pub async fn hbut_one_code_token(
    state: State<'_, AppState>,
) -> Result<OneCodeTokenResponse, String> {
    mini_hbut_core::modules::one_code::hbut_one_code_token(&state).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn one_code_app_open_prepare(
    state: State<'_, AppState>,
    app_code: Option<String>,
    app_name: Option<String>,
) -> Result<OneCodeAppOpenPrepareResponse, String> {
    mini_hbut_core::modules::one_code::one_code_app_open_prepare(&state, app_code, app_name).await
}

#[allow(clippy::too_many_arguments)]
#[tauri::command(rename_all = "camelCase")]
pub async fn electricity_usage_stats(
    state: State<'_, AppState>,
    room_path: Option<Vec<String>>,
    room_verify: Option<String>,
    room_verify_alt: Option<String>,
    room_label: Option<String>,
    student_id: Option<String>,
    update_binding: Option<bool>,
    local_snapshot: Option<bool>,
) -> Result<Value, String> {
    mini_hbut_core::modules::one_code::electricity_usage_stats(
        &state,
        room_path,
        room_verify,
        room_verify_alt,
        room_label,
        student_id,
        update_binding,
        local_snapshot,
    )
    .await
}
