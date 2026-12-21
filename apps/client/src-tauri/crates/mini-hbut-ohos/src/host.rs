//! OHOS 平台端口实现与支持热注入的动态委托桥接（#1484 / #1499）。

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};

use mini_hbut_core::ports::{HostBridge, ModuleHost, RuntimePaths, SecretStore};

/// 基于 OHOS 应用沙箱路径的 `RuntimePaths` 实现。
#[derive(Debug, Clone)]
pub struct OhosRuntimePaths {
    data_dir: PathBuf,
    cache_dir: PathBuf,
}

impl OhosRuntimePaths {
    pub fn new(data_dir: PathBuf, cache_dir: PathBuf) -> Self {
        Self {
            data_dir,
            cache_dir,
        }
    }
}

impl RuntimePaths for OhosRuntimePaths {
    fn app_data_dir(&self) -> Result<PathBuf, String> {
        std::fs::create_dir_all(&self.data_dir)
            .map_err(|e| format!("创建 OHOS 数据目录失败: {e}"))?;
        Ok(self.data_dir.clone())
    }

    fn app_cache_dir(&self) -> Result<PathBuf, String> {
        std::fs::create_dir_all(&self.cache_dir)
            .map_err(|e| format!("创建 OHOS 缓存目录失败: {e}"))?;
        Ok(self.cache_dir.clone())
    }

    fn db_path(&self) -> Result<PathBuf, String> {
        Ok(self.app_data_dir()?.join(mini_hbut_core::DB_FILENAME))
    }

    fn export_dir(&self) -> Result<PathBuf, String> {
        let dir = self.app_cache_dir()?.join("exports");
        std::fs::create_dir_all(&dir).map_err(|e| format!("创建 OHOS 导出目录失败: {e}"))?;
        Ok(dir)
    }
}

/// 基于 OHOS 缓存目录的 `ModuleHost` 实现。
#[derive(Debug, Clone)]
pub struct OhosModuleHost {
    cache_root: PathBuf,
}

impl OhosModuleHost {
    pub fn new(cache_root: PathBuf) -> Self {
        Self { cache_root }
    }
}

impl ModuleHost for OhosModuleHost {
    fn module_cache_root(&self) -> Result<PathBuf, String> {
        std::fs::create_dir_all(&self.cache_root)
            .map_err(|e| format!("创建 OHOS 模块缓存目录失败: {e}"))?;
        Ok(self.cache_root.clone())
    }
}

/// 内存态回退 `SecretStore`（未接入 HarmonyOS Asset Store Kit / HUKS 时使用）。
///
/// 诚实将 [`SecretStore::is_persistent_backend`] 报告为 `false`，绝不伪装成硬件持久化后端。
#[derive(Debug, Default)]
pub struct OhosMemorySecretStore {
    entries: Mutex<BTreeMap<(String, String), String>>,
}

impl OhosMemorySecretStore {
    pub fn new() -> Self {
        Self::default()
    }
}

impl SecretStore for OhosMemorySecretStore {
    fn get_secret(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        let guard = self
            .entries
            .lock()
            .map_err(|e| format!("OHOS 内存密钥存储锁异常: {e}"))?;
        Ok(guard
            .get(&(service.to_string(), account.to_string()))
            .cloned())
    }

    fn set_secret(&self, service: &str, account: &str, value: &str) -> Result<(), String> {
        let mut guard = self
            .entries
            .lock()
            .map_err(|e| format!("OHOS 内存密钥存储锁异常: {e}"))?;
        guard.insert(
            (service.to_string(), account.to_string()),
            value.to_string(),
        );
        Ok(())
    }

    fn delete_secret(&self, service: &str, account: &str) -> Result<(), String> {
        let mut guard = self
            .entries
            .lock()
            .map_err(|e| format!("OHOS 内存密钥存储锁异常: {e}"))?;
        guard.remove(&(service.to_string(), account.to_string()));
        Ok(())
    }

    fn is_persistent_backend(&self) -> bool {
        false
    }
}

/// OHOS 宿主桥接未注册时的诚实占位实现。
#[derive(Debug, Default)]
pub struct OhosHostBridgePlaceholder;

impl HostBridge for OhosHostBridgePlaceholder {
    fn open_external_url(&self, _url: &str) -> Result<(), String> {
        Err("OHOS 外部浏览器桥接尚未注册，请先调用 registerHostBridge".to_string())
    }

    fn send_local_notification(
        &self,
        _title: &str,
        _body: &str,
        _extra_json: Option<&str>,
    ) -> Result<(), String> {
        Err("OHOS 本地通知桥接尚未注册，请先调用 registerHostBridge".to_string())
    }

    fn schedule_local_notification(&self, _payload_json: &str) -> Result<(), String> {
        Err("OHOS 定时通知桥接尚未注册，请先调用 registerHostBridge".to_string())
    }

    fn cancel_local_notifications(&self, _ids_json: &str) -> Result<(), String> {
        Err("OHOS 取消定时通知桥接尚未注册，请先调用 registerHostBridge".to_string())
    }

    fn write_widget_snapshot(&self, _kind: &str, _payload_json: &str) -> Result<(), String> {
        Err("OHOS 桌面卡片桥接尚未注册，请先调用 registerHostBridge".to_string())
    }

    fn emit_event(&self, _event_name: &str, _payload_json: &str) -> Result<(), String> {
        Ok(())
    }
}

/// 支持运行期热替换的动态 `SecretStore` 委托层（允许 ArkTS 在 `initCore` 前或后注册硬件密钥库）。
pub struct DynamicOhosSecretStore {
    inner: RwLock<Arc<dyn SecretStore>>,
}

impl DynamicOhosSecretStore {
    pub fn new(initial: Arc<dyn SecretStore>) -> Self {
        Self {
            inner: RwLock::new(initial),
        }
    }

    pub fn replace(&self, next: Arc<dyn SecretStore>) {
        let mut guard = self
            .inner
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard = next;
    }

    fn current(&self) -> Arc<dyn SecretStore> {
        self.inner
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }
}

impl SecretStore for DynamicOhosSecretStore {
    fn get_secret(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        self.current().get_secret(service, account)
    }

    fn set_secret(&self, service: &str, account: &str, value: &str) -> Result<(), String> {
        self.current().set_secret(service, account, value)
    }

    fn delete_secret(&self, service: &str, account: &str) -> Result<(), String> {
        self.current().delete_secret(service, account)
    }

    fn is_persistent_backend(&self) -> bool {
        self.current().is_persistent_backend()
    }
}

/// 支持运行期热替换的动态 `HostBridge` 委托层（允许 ArkTS 在 `initCore` 前或后注册原生桥接）。
pub struct DynamicOhosHostBridge {
    inner: RwLock<Arc<dyn HostBridge>>,
}

impl DynamicOhosHostBridge {
    pub fn new(initial: Arc<dyn HostBridge>) -> Self {
        Self {
            inner: RwLock::new(initial),
        }
    }

    pub fn replace(&self, next: Arc<dyn HostBridge>) {
        let mut guard = self
            .inner
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard = next;
    }

    fn current(&self) -> Arc<dyn HostBridge> {
        self.inner
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }
}

impl HostBridge for DynamicOhosHostBridge {
    fn open_external_url(&self, url: &str) -> Result<(), String> {
        self.current().open_external_url(url)
    }

    fn send_local_notification(
        &self,
        title: &str,
        body: &str,
        payload: Option<&str>,
    ) -> Result<(), String> {
        self.current().send_local_notification(title, body, payload)
    }

    fn schedule_local_notification(&self, req_json: &str) -> Result<(), String> {
        self.current().schedule_local_notification(req_json)
    }

    fn cancel_local_notifications(&self, ids_json: &str) -> Result<(), String> {
        self.current().cancel_local_notifications(ids_json)
    }

    fn write_widget_snapshot(&self, kind: &str, payload_json: &str) -> Result<(), String> {
        self.current().write_widget_snapshot(kind, payload_json)
    }

    fn emit_event(&self, event: &str, payload_json: &str) -> Result<(), String> {
        self.current().emit_event(event, payload_json)
    }
}
