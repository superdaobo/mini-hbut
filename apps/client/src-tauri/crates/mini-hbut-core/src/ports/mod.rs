//! 端侧平台能力边界抽象（#1481）。
//!
//! 约束：
//! - 本模块及其所有子模块严禁依赖 `tauri::*`，可独立下沉至核心业务库（`mini-hbut-core`）
//!   并供 Tauri、鸿蒙（OHOS）或无头测试宿主分别实现与注入。
//! - 包含 4 组平台抽象边界：
//!   1. `RuntimePaths`：应用数据、缓存、数据库与导出目录解析；
//!   2. `SecretStore`：系统安全密钥存储（凭据、主密钥、设备私钥、OIDC 会话）；
//!   3. `HostBridge`：外链跳转、本地/定时通知、桌面小组件快照、宿主事件派发；
//!   4. `ModuleHost`：可选动态模块包缓存根目录解析。

pub mod os_keyring;
pub mod testing;

use std::path::PathBuf;
use std::sync::{Arc, RwLock};

pub use os_keyring::OsKeyringSecretStore;

/// 端侧运行时目录路径边界（替代核心层直接调用 `tauri::AppHandle::path()`）。
pub trait RuntimePaths: Send + Sync {
    /// 应用持久数据根目录（如 Windows AppData / Android filesDir / OHOS filesDir）。
    fn app_data_dir(&self) -> Result<PathBuf, String>;
    /// 应用缓存根目录（如 Windows LocalCache / Android cacheDir / OHOS cacheDir）。
    fn app_cache_dir(&self) -> Result<PathBuf, String>;
    /// 主 SQLite 数据库文件完整路径。
    fn db_path(&self) -> Result<PathBuf, String>;
    /// 文件导出默认目录。
    fn export_dir(&self) -> Result<PathBuf, String>;
}

/// 端侧安全密钥存储边界（收敛 `credential_store` 与 `identity` 两套安全存储）。
///
/// 契约：
/// - `get_secret`：条目不存在返回 `Ok(None)`，后端故障返回 `Err`（fail closed）；
/// - `set_secret`：写入失败返回 `Err`（fail closed）；
/// - `delete_secret`：条目不存在视为 `Ok(())`，真实删除失败返回 `Err`；
/// - `is_persistent_backend`：报告底层存储是否为真实跨实例持久化后端（绝不静默 mock）。
pub trait SecretStore: Send + Sync {
    fn get_secret(&self, service: &str, account: &str) -> Result<Option<String>, String>;
    fn set_secret(&self, service: &str, account: &str, value: &str) -> Result<(), String>;
    fn delete_secret(&self, service: &str, account: &str) -> Result<(), String>;
    fn is_persistent_backend(&self) -> bool;
}

/// 宿主原生交互桥接边界（外链、本地通知、定时提醒、桌面小组件与前端事件派发）。
pub trait HostBridge: Send + Sync {
    fn open_external_url(&self, url: &str) -> Result<(), String>;
    fn send_local_notification(
        &self,
        title: &str,
        body: &str,
        payload: Option<&str>,
    ) -> Result<(), String>;
    fn schedule_local_notification(&self, req_json: &str) -> Result<(), String>;
    fn cancel_local_notifications(&self, _ids_json: &str) -> Result<(), String> {
        Ok(())
    }
    fn write_widget_snapshot(&self, kind: &str, payload_json: &str) -> Result<(), String>;
    fn emit_event(&self, event: &str, payload_json: &str) -> Result<(), String>;
}

/// 可选功能模块缓存宿主边界（替代 `module_bundle` 直接依赖 `AppHandle` 解析目录）。
pub trait ModuleHost: Send + Sync {
    fn module_cache_root(&self) -> Result<PathBuf, String>;
}

/// 平台能力聚合上下文，便于注入核心服务、本地 HTTP Bridge 与无头单测。
#[derive(Clone)]
pub struct CorePorts {
    pub paths: Arc<dyn RuntimePaths>,
    pub secrets: Arc<dyn SecretStore>,
    pub host: Arc<dyn HostBridge>,
    pub modules: Arc<dyn ModuleHost>,
}

impl CorePorts {
    pub fn new(
        paths: Arc<dyn RuntimePaths>,
        secrets: Arc<dyn SecretStore>,
        host: Arc<dyn HostBridge>,
        modules: Arc<dyn ModuleHost>,
    ) -> Self {
        Self {
            paths,
            secrets,
            host,
            modules,
        }
    }
}

/// 宿主可注入的自定义统一安全存储（供非 OS keyring 宿主如未来鸿蒙 Asset Store Kit 使用）。
static CUSTOM_SECRET_STORE: RwLock<Option<Arc<dyn SecretStore>>> = RwLock::new(None);

/// 宿主在启动期注册统一自定义 `SecretStore`（未注册时默认走各平台原生 `OsKeyringSecretStore`）。
pub fn set_custom_secret_store(store: Arc<dyn SecretStore>) {
    let mut slot = CUSTOM_SECRET_STORE
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    *slot = Some(store);
}

/// 清除已注册的自定义 `SecretStore`，回落至默认原生 `OsKeyringSecretStore`。
pub fn clear_custom_secret_store() {
    let mut slot = CUSTOM_SECRET_STORE
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    *slot = None;
}

/// 读取 `credential_store` 使用的默认 `SecretStore`：
/// - 若宿主注册了自定义 `SecretStore` 则优先返回；
/// - 否则使用 `OsKeyringSecretStore::standard()`（保留既有 Windows/macOS/Linux/Android 键空间）。
pub fn default_credential_secret_store() -> Arc<dyn SecretStore> {
    if let Some(custom) = CUSTOM_SECRET_STORE
        .read()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
    {
        return custom;
    }
    Arc::new(OsKeyringSecretStore::standard())
}

/// 读取 `identity` 使用的默认 `SecretStore`：
/// - 若宿主注册了自定义 `SecretStore` 则优先返回；
/// - 否则使用 `OsKeyringSecretStore::with_windows_qualified_target()`
///   （保留 `#668/#669` Windows Credential Manager 显式 `{account}.{service}` target 寻址）。
pub fn default_identity_secret_store() -> Arc<dyn SecretStore> {
    if let Some(custom) = CUSTOM_SECRET_STORE
        .read()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
    {
        return custom;
    }
    Arc::new(OsKeyringSecretStore::with_windows_qualified_target())
}
