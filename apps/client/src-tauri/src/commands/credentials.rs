use crate::credential_store;

// System stores can block on IPC or key generation. Keep them off the WebView thread.
async fn with_store<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|_| "系统凭据存储暂不可用".to_string())?
}

#[tauri::command]
pub async fn save_remembered_credential(
    account_key: String,
    password: String,
) -> Result<(), String> {
    with_store(move || credential_store::save_remembered_credential(&account_key, &password)).await
}

#[tauri::command]
pub async fn load_remembered_credential(account_key: String) -> Result<Option<String>, String> {
    with_store(move || credential_store::try_load_remembered_credential(&account_key)).await
}

#[tauri::command]
pub async fn delete_remembered_credential(account_key: String) -> Result<(), String> {
    with_store(move || credential_store::forget_password(&account_key)).await
}

#[tauri::command]
pub async fn load_session_password(student_id: String) -> Result<Option<String>, String> {
    with_store(move || Ok(credential_store::load_session_password(&student_id))).await
}
