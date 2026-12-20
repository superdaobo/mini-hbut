//! 运动场馆预约 Tauri 强类型薄壳（#1482：核心 SM2/网关逻辑已下沉 `mini_hbut_core::modules::sports_venue`）。

use serde_json::Value;
use tauri::State;

use crate::AppState;

#[tauri::command(rename_all = "camelCase")]
pub async fn sports_venue_bootstrap(state: State<'_, AppState>) -> Result<Value, String> {
    mini_hbut_core::modules::sports_venue::sports_venue_bootstrap(&state).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn sports_venue_detail(
    state: State<'_, AppState>,
    token: String,
    role_id: Option<String>,
    stadium_id: Value,
    select_date: String,
    half: Option<Value>,
) -> Result<Value, String> {
    mini_hbut_core::modules::sports_venue::sports_venue_detail(
        &state,
        token,
        role_id,
        stadium_id,
        select_date,
        half,
    )
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn sports_venue_reserve(
    state: State<'_, AppState>,
    token: String,
    role_id: Option<String>,
    payload: Value,
) -> Result<Value, String> {
    mini_hbut_core::modules::sports_venue::sports_venue_reserve(&state, token, role_id, payload)
        .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn sports_venue_orders(
    state: State<'_, AppState>,
    token: String,
    role_id: Option<String>,
    page_num: Option<i64>,
    page_size: Option<i64>,
    date_range: Option<Value>,
) -> Result<Value, String> {
    mini_hbut_core::modules::sports_venue::sports_venue_orders(
        &state, token, role_id, page_num, page_size, date_range,
    )
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn sports_venue_records(
    state: State<'_, AppState>,
    token: String,
    role_id: Option<String>,
    page_num: Option<i64>,
    page_size: Option<i64>,
) -> Result<Value, String> {
    mini_hbut_core::modules::sports_venue::sports_venue_records(
        &state, token, role_id, page_num, page_size,
    )
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn sports_venue_pay(
    state: State<'_, AppState>,
    token: String,
    role_id: Option<String>,
    order_id: Value,
    price: Value,
    password: String,
) -> Result<Value, String> {
    mini_hbut_core::modules::sports_venue::sports_venue_pay(
        &state, token, role_id, order_id, price, password,
    )
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn sports_venue_cancel_pay(
    state: State<'_, AppState>,
    token: String,
    role_id: Option<String>,
    order_id: Value,
) -> Result<Value, String> {
    mini_hbut_core::modules::sports_venue::sports_venue_cancel_pay(&state, token, role_id, order_id)
        .await
}
