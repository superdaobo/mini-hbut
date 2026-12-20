//! 零 Tauri 依赖的平台边界测试替身（供单元测试、集成测试与无头宿主机冒烟复用）。

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use super::{CorePorts, HostBridge, ModuleHost, RuntimePaths, SecretStore};

/// 基于固定根目录的运行时路径实现（完全隔离、不依赖 Tauri 与环境变量）。
#[derive(Debug, Clone)]
pub struct TempDirRuntimePaths {
    root: PathBuf,
}

impl TempDirRuntimePaths {
    pub fn new<P: AsRef<Path>>(root: P) -> Self {
        Self {
            root: root.as_ref().to_path_buf(),
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }
}

impl RuntimePaths for TempDirRuntimePaths {
    fn app_data_dir(&self) -> Result<PathBuf, String> {
        let dir = self.root.join("data");
        std::fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败: {e}"))?;
        Ok(dir)
    }

    fn app_cache_dir(&self) -> Result<PathBuf, String> {
        let dir = self.root.join("cache");
        std::fs::create_dir_all(&dir).map_err(|e| format!("创建缓存目录失败: {e}"))?;
        Ok(dir)
    }

    fn db_path(&self) -> Result<PathBuf, String> {
        Ok(self.app_data_dir()?.join("grades.db"))
    }

    fn export_dir(&self) -> Result<PathBuf, String> {
        let dir = self.app_cache_dir()?.join("exports");
        std::fs::create_dir_all(&dir).map_err(|e| format!("创建导出目录失败: {e}"))?;
        Ok(dir)
    }
}

/// 基于内存 `BTreeMap` 的安全存储替身（按 `(service, account)` 隔离且线程安全）。
#[derive(Debug, Clone)]
pub struct InMemorySecretStore {
    entries: Arc<Mutex<BTreeMap<(String, String), String>>>,
    persistent: bool,
}

impl Default for InMemorySecretStore {
    fn default() -> Self {
        Self::new()
    }
}

impl InMemorySecretStore {
    pub fn new() -> Self {
        Self {
            entries: Arc::new(Mutex::new(BTreeMap::new())),
            persistent: true,
        }
    }

    /// 模拟非持久化后端（用于验证 fail-closed 逻辑）。
    pub fn non_persistent() -> Self {
        Self {
            entries: Arc::new(Mutex::new(BTreeMap::new())),
            persistent: false,
        }
    }

    /// 便于测试断言当前所有存储条数。
    pub fn len(&self) -> usize {
        self.entries
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

impl SecretStore for InMemorySecretStore {
    fn get_secret(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        let guard = self
            .entries
            .lock()
            .map_err(|e| format!("内存密钥存储锁异常: {e}"))?;
        Ok(guard
            .get(&(service.to_string(), account.to_string()))
            .cloned())
    }

    fn set_secret(&self, service: &str, account: &str, value: &str) -> Result<(), String> {
        let mut guard = self
            .entries
            .lock()
            .map_err(|e| format!("内存密钥存储锁异常: {e}"))?;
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
            .map_err(|e| format!("内存密钥存储锁异常: {e}"))?;
        guard.remove(&(service.to_string(), account.to_string()));
        Ok(())
    }

    fn is_persistent_backend(&self) -> bool {
        self.persistent
    }
}

/// 始终失败的 `SecretStore` 替身（用于 fail-closed 安全测试）。
#[derive(Debug, Clone, Default)]
pub struct FailingSecretStore {
    message: String,
}

impl FailingSecretStore {
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }

    fn err(&self) -> String {
        if self.message.is_empty() {
            "模拟安全密钥存储不可用".to_string()
        } else {
            self.message.clone()
        }
    }
}

impl SecretStore for FailingSecretStore {
    fn get_secret(&self, _service: &str, _account: &str) -> Result<Option<String>, String> {
        Err(self.err())
    }

    fn set_secret(&self, _service: &str, _account: &str, _value: &str) -> Result<(), String> {
        Err(self.err())
    }

    fn delete_secret(&self, _service: &str, _account: &str) -> Result<(), String> {
        Err(self.err())
    }

    fn is_persistent_backend(&self) -> bool {
        false
    }
}

/// 测试替身记录的一条本地通知（便于无 `AppHandle` 单测精确断言）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecordedNotification {
    pub title: String,
    pub body: String,
    pub payload: Option<String>,
}

/// 记录宿主回调调用明细的空操作桥接替身（便于单测断言通知/事件/外链/小组件触发）。
#[derive(Debug, Clone, Default)]
pub struct NoopHostBridge {
    opened_urls: Arc<Mutex<Vec<String>>>,
    notifications: Arc<Mutex<Vec<RecordedNotification>>>,
    scheduled_notifications: Arc<Mutex<Vec<String>>>,
    widget_snapshots: Arc<Mutex<Vec<(String, String)>>>,
    emitted_events: Arc<Mutex<Vec<(String, String)>>>,
}

impl NoopHostBridge {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn opened_urls(&self) -> Vec<String> {
        self.opened_urls
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    pub fn notifications(&self) -> Vec<RecordedNotification> {
        self.notifications
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    pub fn scheduled_notifications(&self) -> Vec<String> {
        self.scheduled_notifications
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    pub fn widget_snapshots(&self) -> Vec<(String, String)> {
        self.widget_snapshots
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    pub fn emitted_events(&self) -> Vec<(String, String)> {
        self.emitted_events
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }
}

impl HostBridge for NoopHostBridge {
    fn open_external_url(&self, url: &str) -> Result<(), String> {
        self.opened_urls
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .push(url.to_string());
        Ok(())
    }

    fn send_local_notification(
        &self,
        title: &str,
        body: &str,
        payload: Option<&str>,
    ) -> Result<(), String> {
        self.notifications
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .push(RecordedNotification {
                title: title.to_string(),
                body: body.to_string(),
                payload: payload.map(str::to_string),
            });
        Ok(())
    }

    fn schedule_local_notification(&self, req_json: &str) -> Result<(), String> {
        self.scheduled_notifications
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .push(req_json.to_string());
        Ok(())
    }

    fn write_widget_snapshot(&self, kind: &str, payload_json: &str) -> Result<(), String> {
        self.widget_snapshots
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .push((kind.to_string(), payload_json.to_string()));
        Ok(())
    }

    fn emit_event(&self, event: &str, payload_json: &str) -> Result<(), String> {
        self.emitted_events
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .push((event.to_string(), payload_json.to_string()));
        Ok(())
    }
}

/// 静态模块缓存根目录替身（用于脱离 `AppHandle` 测试 `module_bundle` 与本地桥接）。
#[derive(Debug, Clone)]
pub struct StaticModuleHost {
    cache_root: PathBuf,
}

impl StaticModuleHost {
    pub fn new<P: AsRef<Path>>(cache_root: P) -> Self {
        Self {
            cache_root: cache_root.as_ref().to_path_buf(),
        }
    }
}

impl ModuleHost for StaticModuleHost {
    fn module_cache_root(&self) -> Result<PathBuf, String> {
        std::fs::create_dir_all(&self.cache_root)
            .map_err(|e| format!("创建模块缓存根目录失败: {e}"))?;
        Ok(self.cache_root.clone())
    }
}

impl CorePorts {
    /// 一键构建用于无 Tauri 测试的隔离 `CorePorts` 聚合实例。
    pub fn for_testing<P: AsRef<Path>>(root: P) -> Self {
        let root_path = root.as_ref().to_path_buf();
        let paths = Arc::new(TempDirRuntimePaths::new(&root_path));
        let secrets = Arc::new(InMemorySecretStore::new());
        let host = Arc::new(NoopHostBridge::new());
        let modules = Arc::new(StaticModuleHost::new(
            root_path.join("cache").join("more_modules"),
        ));
        Self::new(paths, secrets, host, modules)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_temp_root(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        std::env::temp_dir().join(format!(
            "mini_hbut_ports_{label}_{}_{nanos}",
            std::process::id()
        ))
    }

    #[test]
    fn testing_ports_bundle_operates_without_tauri() {
        let root = unique_temp_root("bundle");
        let ports = CorePorts::for_testing(&root);

        let data_dir = ports.paths.app_data_dir().expect("data dir");
        let cache_dir = ports.paths.app_cache_dir().expect("cache dir");
        let db_path = ports.paths.db_path().expect("db path");
        let export_dir = ports.paths.export_dir().expect("export dir");
        let mod_root = ports
            .modules
            .module_cache_root()
            .expect("module cache root");

        assert!(data_dir.is_dir());
        assert!(cache_dir.is_dir());
        assert_eq!(db_path, data_dir.join("grades.db"));
        assert!(export_dir.is_dir());
        assert!(mod_root.is_dir());

        assert!(ports.secrets.is_persistent_backend());
        assert_eq!(ports.secrets.get_secret("svc", "acct").unwrap(), None);
        ports.secrets.set_secret("svc", "acct", "val-1").unwrap();
        assert_eq!(
            ports.secrets.get_secret("svc", "acct").unwrap().as_deref(),
            Some("val-1")
        );
        ports.secrets.delete_secret("svc", "acct").unwrap();
        assert_eq!(ports.secrets.get_secret("svc", "acct").unwrap(), None);

        ports.host.open_external_url("https://hbut.edu.cn").unwrap();
        ports
            .host
            .send_local_notification("标题", "内容", Some("{\"tab\":\"grades\"}"))
            .unwrap();
        ports
            .host
            .schedule_local_notification("{\"id\":1}")
            .unwrap();
        ports
            .host
            .write_widget_snapshot("schedule", "{\"courses\":[]}")
            .unwrap();
        ports.host.emit_event("sync-done", "{\"ok\":true}").unwrap();

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn failing_secret_store_is_fail_closed() {
        let store = FailingSecretStore::new("模拟密钥库锁定");
        assert!(!store.is_persistent_backend());
        assert!(store.get_secret("s", "a").is_err());
        assert!(store.set_secret("s", "a", "v").is_err());
        assert!(store.delete_secret("s", "a").is_err());
    }
}
