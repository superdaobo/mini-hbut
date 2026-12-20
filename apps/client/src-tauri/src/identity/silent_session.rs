//! `identity_silent_bootstrap` Tauri 强类型薄壳（#1482）。
//!
//! 核心静默建号/刷新逻辑位于 `mini_hbut_core::identity::silent_session`，
//! 此处仅提供零性能损耗的 `#[tauri::command]` 强类型直调包装。

use tauri::State;

use crate::app_state::AppState;

pub use mini_hbut_core::identity::silent_session::{
    load_session_checked, refresh_session_via_student_auth_command,
    resolve_authoritative_student_id, SessionLookup, SilentBootstrapPayload,
    SilentCommandRefreshError,
};

/// Tauri 命令 `identity_silent_bootstrap`：强类型直调 `mini-hbut-core` 核心实现。
#[tauri::command]
pub(crate) async fn identity_silent_bootstrap(
    state: State<'_, AppState>,
) -> Result<SilentBootstrapPayload, String> {
    mini_hbut_core::identity::silent_session::identity_silent_bootstrap(&state).await
}
