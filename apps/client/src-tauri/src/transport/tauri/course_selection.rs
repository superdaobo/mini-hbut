//! 选课（course_selection）Tauri commands。

use tauri::State;

use crate::app_state::AppState;
use crate::modules;
use crate::transport::tauri::common::attach_sync_time;

pub use mini_hbut_core::modules::course_selection::{
    CourseSelectionChildClassesRequest, CourseSelectionDetailRequest,
    CourseSelectionEndTimeRequest, CourseSelectionListRequest, CourseSelectionSelectRequest,
    CourseSelectionSelectedCoursesRequest, CourseSelectionWithdrawRequest,
};

#[tauri::command]
pub(crate) async fn fetch_course_selection_overview(
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let client = state.client.write().await;
    match modules::course_selection::fetch_course_selection_overview(&client).await {
        Ok(data) => {
            let sync_time = chrono::Local::now().to_rfc3339();
            Ok(attach_sync_time(data, &sync_time, false))
        }
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub(crate) async fn fetch_course_selection_list(
    state: State<'_, AppState>,
    req: CourseSelectionListRequest,
) -> Result<serde_json::Value, String> {
    let client = state.client.write().await;
    match modules::course_selection::fetch_course_selection_list(&client, &req).await {
        Ok(data) => {
            let sync_time = chrono::Local::now().to_rfc3339();
            Ok(attach_sync_time(data, &sync_time, false))
        }
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub(crate) async fn fetch_course_selection_end_time(
    state: State<'_, AppState>,
    req: CourseSelectionEndTimeRequest,
) -> Result<serde_json::Value, String> {
    let client = state.client.write().await;
    match modules::course_selection::fetch_course_selection_end_time(&client, &req).await {
        Ok(data) => {
            let sync_time = chrono::Local::now().to_rfc3339();
            Ok(attach_sync_time(data, &sync_time, false))
        }
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub(crate) async fn fetch_course_selection_child_classes(
    state: State<'_, AppState>,
    req: CourseSelectionChildClassesRequest,
) -> Result<serde_json::Value, String> {
    let client = state.client.write().await;
    match modules::course_selection::fetch_course_selection_child_classes(&client, &req).await {
        Ok(data) => {
            let sync_time = chrono::Local::now().to_rfc3339();
            Ok(attach_sync_time(data, &sync_time, false))
        }
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub(crate) async fn select_course_selection_course(
    state: State<'_, AppState>,
    req: CourseSelectionSelectRequest,
) -> Result<serde_json::Value, String> {
    let client = state.client.write().await;
    match modules::course_selection::select_course_selection_course(&client, &req).await {
        Ok(data) => {
            let sync_time = chrono::Local::now().to_rfc3339();
            Ok(attach_sync_time(data, &sync_time, false))
        }
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub(crate) async fn withdraw_course_selection_course(
    state: State<'_, AppState>,
    req: CourseSelectionWithdrawRequest,
) -> Result<serde_json::Value, String> {
    let client = state.client.write().await;
    match modules::course_selection::withdraw_course_selection_course(&client, &req).await {
        Ok(data) => {
            let sync_time = chrono::Local::now().to_rfc3339();
            Ok(attach_sync_time(data, &sync_time, false))
        }
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub(crate) async fn fetch_course_selection_selected_courses(
    state: State<'_, AppState>,
    req: CourseSelectionSelectedCoursesRequest,
) -> Result<serde_json::Value, String> {
    let client = state.client.write().await;
    match modules::course_selection::fetch_course_selection_selected_courses(&client, &req).await {
        Ok(data) => {
            let sync_time = chrono::Local::now().to_rfc3339();
            Ok(attach_sync_time(data, &sync_time, false))
        }
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub(crate) async fn fetch_course_selection_detail_intro(
    state: State<'_, AppState>,
    req: CourseSelectionDetailRequest,
) -> Result<serde_json::Value, String> {
    let client = state.client.write().await;
    match modules::course_selection::fetch_course_selection_detail_intro(&client, &req).await {
        Ok(data) => {
            let sync_time = chrono::Local::now().to_rfc3339();
            Ok(attach_sync_time(data, &sync_time, false))
        }
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub(crate) async fn fetch_course_selection_detail_teacher(
    state: State<'_, AppState>,
    req: CourseSelectionDetailRequest,
) -> Result<serde_json::Value, String> {
    let client = state.client.write().await;
    match modules::course_selection::fetch_course_selection_detail_teacher(&client, &req).await {
        Ok(data) => {
            let sync_time = chrono::Local::now().to_rfc3339();
            Ok(attach_sync_time(data, &sync_time, false))
        }
        Err(e) => Err(e.to_string()),
    }
}
