//! 模块包 Tauri 兼容薄包装与独立窗口壳（#1482）。
//!
//! 下载、验签、解压、路径防越界与静态文件解析均位于零 Tauri 依赖的
//! `mini_hbut_core::modules::module_bundle`，此处仅保留 `AppHandle` 兼容适配与桌面子窗口打开。

use std::path::PathBuf;
#[cfg(desktop)]
use std::time::Duration;

use tauri::AppHandle;
#[cfg(desktop)]
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

pub use mini_hbut_core::modules::module_bundle::*;

/// Tauri 兼容薄包装：将 `AppHandle` 适配为 `TauriModuleHost` 后调用宿主无关核心逻辑。
pub async fn prepare_module_bundle(
    app: &AppHandle,
    req: ModuleBundlePrepareRequest,
) -> Result<ModuleBundlePrepareResult, String> {
    let host = crate::transport::tauri::ports_adapter::TauriModuleHost::new(app.clone());
    prepare_module_bundle_with_host(&host, req).await
}

/// Tauri 兼容薄包装：将 `AppHandle` 适配为 `TauriModuleHost` 后调用宿主无关核心逻辑。
pub fn read_verified_cached_manifest(
    app: &AppHandle,
    channel: &str,
    module_id: &str,
    version: &str,
    frame_url: &str,
    remote_manifest: Option<serde_json::Value>,
) -> Option<crate::modules::module_manifest::ModuleManifest> {
    let host = crate::transport::tauri::ports_adapter::TauriModuleHost::new(app.clone());
    read_verified_cached_manifest_with_host(
        &host,
        channel,
        module_id,
        version,
        frame_url,
        remote_manifest,
    )
}

/// Tauri 兼容薄包装：将 `AppHandle` 适配为 `TauriModuleHost` 后调用宿主无关核心逻辑。
pub fn resolve_module_bundle_file(
    app: &AppHandle,
    channel: &str,
    module_id: &str,
    version: &str,
    rel_path: Option<&str>,
) -> Result<PathBuf, String> {
    let host = crate::transport::tauri::ports_adapter::TauriModuleHost::new(app.clone());
    resolve_module_bundle_file_with_host(&host, channel, module_id, version, rel_path)
}

#[cfg(desktop)]
pub async fn open_module_bundle_window(
    app: AppHandle,
    req: OpenModuleBundleWindowRequest,
) -> Result<OpenModuleBundleWindowResult, String> {
    let prepared = prepare_module_bundle(&app, req.prepare).await?;
    let title = req
        .title
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| format!("{} - Mini-HBUT", prepared.module_name));
    let default_label = format!("more-module-{}", prepared.module_id);
    let window_label = sanitize_window_label(
        req.label
            .as_deref()
            .filter(|value| !value.trim().is_empty())
            .unwrap_or(default_label.as_str()),
    );
    let width = req.width.unwrap_or(1100.0).clamp(720.0, 1600.0);
    let height = req.height.unwrap_or(780.0).clamp(520.0, 1200.0);

    if let Some(existing) = app.get_webview_window(&window_label) {
        let _ = existing.destroy();
        tokio::time::sleep(Duration::from_millis(120)).await;
    }

    let target = reqwest::Url::parse(&prepared.preview_url)
        .map_err(|e| format!("模块预览地址无效: {}", e))?;
    let window = WebviewWindowBuilder::new(&app, &window_label, WebviewUrl::External(target))
        .title(title)
        .inner_size(width, height)
        .resizable(true)
        .build()
        .map_err(|e| format!("创建模块窗口失败: {}", e))?;
    let _ = window.set_focus();

    Ok(OpenModuleBundleWindowResult {
        prepared,
        window_label,
    })
}

#[cfg(not(desktop))]
pub async fn open_module_bundle_window(
    app: AppHandle,
    req: OpenModuleBundleWindowRequest,
) -> Result<OpenModuleBundleWindowResult, String> {
    let prepared = prepare_module_bundle(&app, req.prepare).await?;
    Err(format!(
        "当前平台不支持独立模块窗口，请改用主窗口内嵌模式：{}",
        prepared.preview_url
    ))
}
