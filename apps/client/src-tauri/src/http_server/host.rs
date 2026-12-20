//! HTTP Bridge 宿主扩展边界（#1483：零 `tauri::*` 依赖）。
//!
//! 业务共享状态 [`super::state::HttpState`] 与 80+ 条业务路由不再直接持有
//! `tauri::AppHandle`。所有强依赖桌面/WebView 窗口与前端事件回传的能力均收口于
//! 以下可选 Trait：
//! - [`ModuleWindowHost`]：打开桌面独立模块窗口（`/module_bundle/open`）；
//! - [`DebugBridgeHost`]（仅 debug 构建）：`/debug/*` 调试工具所需的窗口/事件/JS 注入能力。
//!
//! 非 Tauri 宿主（如 HarmonyOS NEXT `WebSchemeHandler` 转发或无头测试服务）传入 `None`
//! 即可安全降级，核心业务路由与鉴权链路完全不依赖 Tauri 运行时。

use std::future::Future;
use std::pin::Pin;

use crate::modules::module_bundle::{OpenModuleBundleWindowRequest, OpenModuleBundleWindowResult};

#[cfg(debug_assertions)]
use crate::debug_bridge::{
    DebugOpenModuleBridgeError, DebugOpenModuleRequest, DebugResetMoreModulesBridgeError,
    DebugResetMoreModulesRequest, DebugScreenshotBridgeError, DebugScreenshotRequest,
    DebugScreenshotResponse, DebugStateBridgeError, DebugStateRequest, DebugStateResponse,
    NativeDebugScreenshotResponse,
};

pub(crate) type HostFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// 独立模块窗口打开边界（仅桌面 Tauri 宿主实现；非桌面/无头宿主可传 `None`）。
pub(crate) trait ModuleWindowHost: Send + Sync {
    fn open_module_bundle_window<'a>(
        &'a self,
        req: OpenModuleBundleWindowRequest,
    ) -> HostFuture<'a, Result<OpenModuleBundleWindowResult, String>>;
}

/// 调试桥宿主扩展边界（仅 debug 构建编入）：将 `/debug/*` 对窗口、事件总线与
/// WebView JS 求值的依赖与业务 Router 彻底隔离。
#[cfg(debug_assertions)]
pub(crate) trait DebugBridgeHost: Send + Sync {
    fn is_bridge_tools_enabled(&self) -> bool;

    fn request_debug_open_module<'a>(
        &'a self,
        req: DebugOpenModuleRequest,
        timeout_ms: u64,
    ) -> HostFuture<'a, Result<(), DebugOpenModuleBridgeError>>;

    fn capture_native_debug_screenshot(
        &self,
        req: DebugScreenshotRequest,
    ) -> Result<NativeDebugScreenshotResponse, String>;

    fn request_debug_screenshot<'a>(
        &'a self,
        req: DebugScreenshotRequest,
        timeout_ms: u64,
    ) -> HostFuture<'a, Result<DebugScreenshotResponse, DebugScreenshotBridgeError>>;

    fn request_debug_state<'a>(
        &'a self,
        req: DebugStateRequest,
        timeout_ms: u64,
    ) -> HostFuture<'a, Result<DebugStateResponse, DebugStateBridgeError>>;

    fn request_debug_reset_more_modules<'a>(
        &'a self,
        req: DebugResetMoreModulesRequest,
        timeout_ms: u64,
    ) -> HostFuture<'a, Result<(), DebugResetMoreModulesBridgeError>>;

    fn emit_event(&self, event: &str, payload: serde_json::Value) -> Result<(), String>;

    fn save_export_file(
        &self,
        req: crate::SaveExportFileRequest,
    ) -> Result<crate::SaveExportFileResult, String>;

    fn eval_main_webview(&self, script: &str) -> Result<(), String>;

    fn main_window_title(&self) -> Option<String>;
}
