//! 基于 `keyring` v3 的原生安全存储实现（零 Tauri 依赖）。
//!
//! 覆盖平台：
//! - Windows：Credential Manager（`windows-native`）
//! - macOS / iOS：Keychain（`apple-native`）
//! - 桌面 Linux：Secret Service D-Bus（`sync-secret-service`）
//! - Android：通过 `android_keyring::install()` 注册的 `AndroidVault`（Keystore）

use std::sync::OnceLock;

use super::SecretStore;

/// 原生 OS 密钥环 `SecretStore` 实现。
///
/// 通过 `windows_qualified_target` 精确保留两套历史 Windows Credential Manager 寻址兼容：
/// - `credential_store` 使用 `Entry::new(service, account)`（老用户密码与主密钥零迁移损失）；
/// - `identity` 使用 `Entry::new_with_target("{account}.{service}", service, account)`
///   （保留 `#668/#669` 既有的设备私钥与 OIDC 会话寻址方式）。
#[derive(Debug, Clone, Copy, Default)]
pub struct OsKeyringSecretStore {
    windows_qualified_target: bool,
}

impl OsKeyringSecretStore {
    /// 标准寻址模式（用于 `credential_store`）。
    pub const fn standard() -> Self {
        Self {
            windows_qualified_target: false,
        }
    }

    /// Windows 显式 `{account}.{service}` target 模式（用于 `identity` 设备私钥与 OIDC 会话）。
    pub const fn with_windows_qualified_target() -> Self {
        Self {
            windows_qualified_target: true,
        }
    }

    /// 按当前实例模式打开底层 `keyring::Entry`。
    pub(crate) fn open_entry(
        &self,
        service: &str,
        account: &str,
    ) -> Result<keyring::Entry, String> {
        #[cfg(target_os = "windows")]
        if self.windows_qualified_target {
            let target = format!("{account}.{service}");
            return keyring::Entry::new_with_target(&target, service, account)
                .map_err(|e| e.to_string());
        }
        let _ = self.windows_qualified_target;
        keyring::Entry::new(service, account).map_err(|e| e.to_string())
    }
}

/// 双实例探测当前 `keyring` 默认存储是否为「零持久化 mock」（#668/#669/#670）：
/// 实例 A 写入成功后，全新实例 B 读回 `NoEntry` 即判定为 mock；结果进程内缓存。
fn probe_persistence_once(store: OsKeyringSecretStore) -> bool {
    const PROBE_SERVICE: &str = "mini-hbut-identity-probe";
    const PROBE_ACCOUNT: &str = "backend-probe";
    let probe_value = format!(
        "probe-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    // 任意一步初始化/写入报错都保守按「非 mock」处理，由上层按 KeyringUnavailable 明确 fail closed，
    // 避免把无 Secret Service 守护进程的运行环境误判为缺平台 feature 的构建事故。
    let Ok(entry_a) = store.open_entry(PROBE_SERVICE, PROBE_ACCOUNT) else {
        return true;
    };
    if entry_a.set_password(&probe_value).is_err() {
        return true;
    }
    let persistent = match store.open_entry(PROBE_SERVICE, PROBE_ACCOUNT) {
        Ok(entry_b) => !matches!(entry_b.get_password(), Err(keyring::Error::NoEntry)),
        Err(_) => true,
    };
    if let Ok(entry) = store.open_entry(PROBE_SERVICE, PROBE_ACCOUNT) {
        let _ = entry.delete_credential();
    }
    persistent
}

impl SecretStore for OsKeyringSecretStore {
    fn get_secret(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        let entry = self.open_entry(service, account)?;
        match entry.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(err) => Err(err.to_string()),
        }
    }

    fn set_secret(&self, service: &str, account: &str, value: &str) -> Result<(), String> {
        let entry = self.open_entry(service, account)?;
        entry.set_password(value).map_err(|e| e.to_string())
    }

    fn delete_secret(&self, service: &str, account: &str) -> Result<(), String> {
        let entry = self.open_entry(service, account)?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(err.to_string()),
        }
    }

    fn is_persistent_backend(&self) -> bool {
        if self.windows_qualified_target {
            static PERSISTENT_QUALIFIED: OnceLock<bool> = OnceLock::new();
            *PERSISTENT_QUALIFIED.get_or_init(|| probe_persistence_once(*self))
        } else {
            static PERSISTENT_STANDARD: OnceLock<bool> = OnceLock::new();
            *PERSISTENT_STANDARD.get_or_init(|| probe_persistence_once(*self))
        }
    }
}
