//! Tauri 宿主侧平台边界适配器（实现 `crate::ports::{RuntimePaths, HostBridge, ModuleHost}`）。
//!
//! 本文件属于 Tauri 壳层，将 `tauri::AppHandle`、Tauri 插件与 Android JNI 封装在
//! 零 Tauri 依赖的 `ports` 边界契约之后；核心业务层与测试只依赖 `ports` Trait。

use std::path::PathBuf;
use std::sync::Arc;

use tauri::{Emitter, Manager};

use crate::modules::module_bundle::MODULE_CACHE_ROOT;
use crate::ports::{
    default_credential_secret_store, CorePorts, HostBridge, ModuleHost, RuntimePaths,
};

/// Tauri 宿主运行时路径适配器。
#[derive(Clone)]
pub struct TauriRuntimePaths {
    app: tauri::AppHandle,
    db_path: PathBuf,
}

impl TauriRuntimePaths {
    pub fn new(app: tauri::AppHandle, db_path: PathBuf) -> Self {
        Self { app, db_path }
    }
}

impl RuntimePaths for TauriRuntimePaths {
    fn app_data_dir(&self) -> Result<PathBuf, String> {
        self.app
            .path()
            .app_data_dir()
            .map_err(|e| format!("获取应用数据目录失败: {e}"))
    }

    fn app_cache_dir(&self) -> Result<PathBuf, String> {
        self.app
            .path()
            .app_cache_dir()
            .map_err(|e| format!("获取应用缓存目录失败: {e}"))
    }

    fn db_path(&self) -> Result<PathBuf, String> {
        Ok(self.db_path.clone())
    }

    fn export_dir(&self) -> Result<PathBuf, String> {
        self.app
            .path()
            .resolve("exports", tauri::path::BaseDirectory::AppCache)
            .map_err(|e| format!("获取导出目录失败: {e}"))
    }
}

/// Tauri 宿主原生桥接适配器（外链 / 通知 / 预调度 / 小组件 / 前端事件）。
#[derive(Clone)]
pub struct TauriHostBridge {
    app: tauri::AppHandle,
}

impl TauriHostBridge {
    pub fn new(app: tauri::AppHandle) -> Self {
        Self { app }
    }
}

#[derive(serde::Deserialize)]
struct ScheduleNotificationJson {
    id: i32,
    #[serde(default)]
    channel_id: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    target_view: Option<String>,
    at_epoch_secs: i64,
}

impl HostBridge for TauriHostBridge {
    fn open_external_url(&self, url: &str) -> Result<(), String> {
        crate::transport::tauri::system::open_external_url_impl(&self.app, url)
    }

    fn send_local_notification(
        &self,
        title: &str,
        body: &str,
        payload: Option<&str>,
    ) -> Result<(), String> {
        crate::transport::tauri::notification::send_native_notification(
            self.app.clone(),
            None,
            None,
            Some(title.to_string()),
            Some(body.to_string()),
            payload.map(str::to_string),
        )
    }

    fn schedule_local_notification(&self, req_json: &str) -> Result<(), String> {
        let req: ScheduleNotificationJson =
            serde_json::from_str(req_json).map_err(|e| format!("解析定时通知请求失败: {e}"))?;
        crate::transport::tauri::notification::schedule_native_notification_sync(
            self.app.clone(),
            req.id,
            req.channel_id,
            req.title,
            req.body,
            req.target_view,
            req.at_epoch_secs,
        )
    }

    fn write_widget_snapshot(&self, kind: &str, payload_json: &str) -> Result<(), String> {
        crate::transport::tauri::widget::write_widget_field_sync(kind, payload_json)
    }

    fn emit_event(&self, event: &str, payload_json: &str) -> Result<(), String> {
        let payload = serde_json::from_str::<serde_json::Value>(payload_json)
            .unwrap_or_else(|_| serde_json::Value::String(payload_json.to_string()));
        self.app
            .emit(event, payload)
            .map_err(|e| format!("发送宿主事件失败: {e}"))
    }
}

/// Tauri 可选模块缓存宿主适配器。
#[derive(Clone)]
pub struct TauriModuleHost {
    app: tauri::AppHandle,
}

impl TauriModuleHost {
    pub fn new(app: tauri::AppHandle) -> Self {
        Self { app }
    }
}

impl ModuleHost for TauriModuleHost {
    fn module_cache_root(&self) -> Result<PathBuf, String> {
        self.app
            .path()
            .app_cache_dir()
            .map(|dir| dir.join(MODULE_CACHE_ROOT))
            .map_err(|e| format!("获取应用缓存目录失败: {e}"))
    }
}

/// 在 Tauri 启动阶段装配统一 `CorePorts` 实例，供命令层与本地 Bridge 共享。
pub(crate) fn build_tauri_core_ports(app: tauri::AppHandle, db_path: PathBuf) -> Arc<CorePorts> {
    let paths = Arc::new(TauriRuntimePaths::new(app.clone(), db_path));
    let secrets = default_credential_secret_store();
    let host = Arc::new(TauriHostBridge::new(app.clone()));
    let modules = Arc::new(TauriModuleHost::new(app));
    Arc::new(CorePorts::new(paths, secrets, host, modules))
}
