//! 应用中心公开目录拉取 Tauri 强类型薄壳（#1482）。

pub use mini_hbut_core::school_verify::app_catalog::{
    resolve_catalog_url, sanitize_catalog_response, APP_CATALOG_PATH,
};

/// 从 student-auth 拉取已审核上架的应用中心目录（强类型直调核心层）。
#[tauri::command]
pub(crate) async fn app_center_fetch_catalog(
    app: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    let catalog = mini_hbut_core::school_verify::app_catalog::app_center_fetch_catalog().await?;
    #[cfg(windows)]
    if catalog["apps"].as_array().is_some_and(|apps| {
        apps.iter()
            .any(|entry| entry["app_id"] == crate::modules::mini_app_container::PLAYGROUND_APP_ID)
    }) {
        crate::modules::mini_app_container::warm_windows_runtime(app);
    }
    #[cfg(not(windows))]
    let _ = app;
    Ok(catalog)
}
