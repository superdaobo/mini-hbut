//! HTTP Bridge 的 Tauri 宿主适配层（#1483）。
//!
//! 本文件是 `http_server` 内部唯一接触 `tauri::AppHandle` 的适配层：
//! 将 Tauri 窗口/事件/调试桥能力封装为 [`ModuleWindowHost`] 与 [`DebugBridgeHost`]
//! 后注入 [`HttpState`]，使业务状态与全部路由处理器保持零 `tauri::*` 强耦合。

use std::sync::Arc;

#[cfg(debug_assertions)]
use tauri::Emitter;
use tauri::{AppHandle, Manager};
use tokio::sync::RwLock;

use crate::http_client::HbutClient;
use crate::modules::module_bundle::{
    open_module_bundle_window, OpenModuleBundleWindowRequest, OpenModuleBundleWindowResult,
};
use crate::ports::CorePorts;
use crate::transport::tauri::ports_adapter::build_tauri_core_ports;

use super::auth::load_local_api_public_key;
use super::host::{HostFuture, ModuleWindowHost};
use super::local_token;
use super::state::HttpState;

#[cfg(debug_assertions)]
use crate::debug_bridge::{
    self, DebugOpenModuleBridgeError, DebugOpenModuleRequest, DebugResetMoreModulesBridgeError,
    DebugResetMoreModulesRequest, DebugScreenshotBridgeError, DebugScreenshotRequest,
    DebugScreenshotResponse, DebugStateBridgeError, DebugStateRequest, DebugStateResponse,
    NativeDebugScreenshotResponse,
};

#[cfg(debug_assertions)]
use super::host::DebugBridgeHost;

pub(crate) struct TauriModuleWindowHost {
    app: AppHandle,
}

impl TauriModuleWindowHost {
    pub(crate) fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl ModuleWindowHost for TauriModuleWindowHost {
    fn open_module_bundle_window<'a>(
        &'a self,
        req: OpenModuleBundleWindowRequest,
    ) -> HostFuture<'a, Result<OpenModuleBundleWindowResult, String>> {
        let app = self.app.clone();
        Box::pin(async move { open_module_bundle_window(app, req).await })
    }
}

#[cfg(debug_assertions)]
pub(crate) struct TauriDebugBridgeHost {
    app: AppHandle,
}

#[cfg(debug_assertions)]
impl TauriDebugBridgeHost {
    pub(crate) fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

#[cfg(debug_assertions)]
impl DebugBridgeHost for TauriDebugBridgeHost {
    fn is_bridge_tools_enabled(&self) -> bool {
        debug_bridge::is_bridge_tools_enabled(&self.app)
    }

    fn request_debug_open_module<'a>(
        &'a self,
        req: DebugOpenModuleRequest,
        timeout_ms: u64,
    ) -> HostFuture<'a, Result<(), DebugOpenModuleBridgeError>> {
        let app = self.app.clone();
        Box::pin(
            async move { debug_bridge::request_debug_open_module(&app, req, timeout_ms).await },
        )
    }

    fn capture_native_debug_screenshot(
        &self,
        req: DebugScreenshotRequest,
    ) -> Result<NativeDebugScreenshotResponse, String> {
        debug_bridge::capture_native_debug_screenshot(&self.app, req)
    }

    fn request_debug_screenshot<'a>(
        &'a self,
        req: DebugScreenshotRequest,
        timeout_ms: u64,
    ) -> HostFuture<'a, Result<DebugScreenshotResponse, DebugScreenshotBridgeError>> {
        let app = self.app.clone();
        Box::pin(async move { debug_bridge::request_debug_screenshot(&app, req, timeout_ms).await })
    }

    fn request_debug_state<'a>(
        &'a self,
        req: DebugStateRequest,
        timeout_ms: u64,
    ) -> HostFuture<'a, Result<DebugStateResponse, DebugStateBridgeError>> {
        let app = self.app.clone();
        Box::pin(async move { debug_bridge::request_debug_state(&app, req, timeout_ms).await })
    }

    fn request_debug_reset_more_modules<'a>(
        &'a self,
        req: DebugResetMoreModulesRequest,
        timeout_ms: u64,
    ) -> HostFuture<'a, Result<(), DebugResetMoreModulesBridgeError>> {
        let app = self.app.clone();
        Box::pin(async move {
            debug_bridge::request_debug_reset_more_modules(&app, req, timeout_ms).await
        })
    }

    fn emit_event(&self, event: &str, payload: serde_json::Value) -> Result<(), String> {
        self.app.emit(event, payload).map_err(|e| e.to_string())
    }

    fn save_export_file(
        &self,
        req: crate::SaveExportFileRequest,
    ) -> Result<crate::SaveExportFileResult, String> {
        crate::save_export_file_impl(self.app.clone(), req)
    }

    fn eval_main_webview(&self, script: &str) -> Result<(), String> {
        // 用 `get_webview` 而不是 `get_webview_window`：存在子 WebView（官网/图书馆预约内嵌）时，
        // `get_webview_window("main")` 可能返回 None，而 `get_webview` 走 webview 注册表可稳定命中主 WebView。
        let webview = self
            .app
            .get_webview("main")
            .ok_or_else(|| "找不到 main WebView".to_string())?;
        webview.eval(script).map_err(|e| e.to_string())
    }

    fn main_window_title(&self) -> Option<String> {
        self.app
            .get_window("main")
            .and_then(|window| window.title().ok())
    }
}

/// 从 Tauri `AppHandle` 装配无 `AppHandle` 强耦合的 [`HttpState`]。
///
/// 优先复用启动阶段通过 `app.manage(Arc<CorePorts>)` 注入的统一平台边界；
/// 若在特殊生命周期中尚未注册，则按默认数据库路径兜底构建。
pub(crate) fn build_tauri_http_state(
    client: Arc<RwLock<HbutClient>>,
    app: AppHandle,
    bridge_token: Arc<str>,
    extra_trusted_origins: Vec<String>,
) -> HttpState {
    let ports = app
        .try_state::<Arc<CorePorts>>()
        .map(|managed| Arc::clone(managed.inner()))
        .unwrap_or_else(|| {
            let db_path = crate::db::default_db_path()
                .unwrap_or_else(|| std::path::PathBuf::from(crate::DB_FILENAME));
            build_tauri_core_ports(app.clone(), db_path)
        });

    let state = HttpState::new(
        client,
        load_local_api_public_key(),
        bridge_token,
        local_token::ensure_local_agent_token(),
        ports,
        extra_trusted_origins,
    );

    #[cfg(debug_assertions)]
    let state = state
        .with_module_window_host(Arc::new(TauriModuleWindowHost::new(app.clone())))
        .with_debug_host(Arc::new(TauriDebugBridgeHost::new(app)));

    #[cfg(not(debug_assertions))]
    let state = state.with_module_window_host(Arc::new(TauriModuleWindowHost::new(app)));

    state
}
