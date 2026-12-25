//! 直发版主界面紧急修复。WebView 只能检查固定发布源或确认已渲染，不能传入地址、路径或密钥。
#[cfg(any(windows, target_os = "android"))]
mod download;
#[cfg(any(windows, target_os = "android"))]
mod runtime;
#[cfg(any(windows, target_os = "android"))]
pub(crate) use runtime::install;

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Action {
    Check,
    Confirm,
}

#[derive(serde::Serialize)]
pub(crate) struct Report {
    active: Option<u64>,
    pending: Option<u64>,
    failed: Option<u64>,
    revoked: bool,
    unavailable: bool,
}

#[tauri::command]
pub(crate) async fn shell_hotfix(
    webview: tauri::Webview,
    action: Action,
) -> Result<Option<Report>, &'static str> {
    if webview.label() != "main" {
        return Err("MAIN_WINDOW_REQUIRED");
    }
    #[cfg(any(windows, target_os = "android"))]
    {
        runtime::dispatch(webview, action).await
    }
    #[cfg(not(any(windows, target_os = "android")))]
    {
        let _ = action;
        Ok(None)
    }
}
