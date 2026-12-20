//! 用户凭证安全存储：通过统一的 `ports::SecretStore` 边界读写密码与会话主密钥，
//! SQLite 仅保留占位标记。
//!
//! 移动端若安全存储不可用，密码不落库，依赖 cookie 会话恢复。

use std::sync::Arc;

use crate::ports::{default_credential_secret_store, SecretStore};

#[cfg(not(test))]
const SERVICE: &str = "mini-hbut";
#[cfg(test)]
const SERVICE: &str = "mini-hbut-ci-integration-probe";

// 普通单测绝不读取或写入系统账号。只有显式 OS 探针走真实后端，
// 且使用独立服务名。线程局部隔离并行测试，不更改全局默认实现。
// 非 #[cfg(test)] 构建（生产与 Android 探针）默认不启用线程局部内存覆写，直接走真实安全存储。
#[doc(hidden)]
pub mod test_store {
    use std::cell::RefCell;
    use std::sync::Arc;

    use crate::ports::testing::InMemorySecretStore;
    use crate::ports::SecretStore;

    thread_local! {
        static LOCAL_STORE: RefCell<Option<Arc<InMemorySecretStore>>> = RefCell::new(
            if cfg!(test) {
                Some(Arc::new(InMemorySecretStore::new()))
            } else {
                None
            },
        );
    }

    pub(super) fn current_override() -> Option<Arc<dyn SecretStore>> {
        LOCAL_STORE.with_borrow(|store| {
            store
                .as_ref()
                .map(|s| Arc::clone(s) as Arc<dyn SecretStore>)
        })
    }

    pub struct PlatformProbe(Option<Arc<InMemorySecretStore>>);

    /// 临时关闭线程局部内存替身，走真实平台 OS 密钥环后端（供 `#670` 实盘探针测试使用）。
    pub fn platform_probe() -> PlatformProbe {
        PlatformProbe(LOCAL_STORE.replace(None))
    }

    /// 临时在当前测试线程启用独立内存 `SecretStore`，防止跨 crate 单元测试触碰真实系统凭据库。
    pub fn isolated_memory_scope() -> PlatformProbe {
        PlatformProbe(LOCAL_STORE.replace(Some(Arc::new(InMemorySecretStore::new()))))
    }

    /// 将当前测试线程切换为全新隔离内存 `SecretStore`（用于跨 crate 单测初始化辅助函数）。
    pub fn use_isolated_memory_on_this_thread() {
        LOCAL_STORE.set(Some(Arc::new(InMemorySecretStore::new())));
    }

    impl Drop for PlatformProbe {
        fn drop(&mut self) {
            LOCAL_STORE.set(self.0.take());
        }
    }
}

fn active_secret_store() -> Arc<dyn SecretStore> {
    if let Some(store) = test_store::current_override() {
        return store;
    }
    default_credential_secret_store()
}

const SECRET_KEY_PREFIX: &str = "secret-envelope:";

/// SQLite `encrypted_password` 列中标识「密码在密钥环」的占位值。
pub const KEYRING_MARKER: &str = "__keyring__";

// Only these private helpers work with fully qualified vault slots. Password
// commands can never request, overwrite or delete a session-encryption key.
fn write_entry_in(store: &dyn SecretStore, slot: &str, value: &str) -> Result<(), String> {
    store.set_secret(SERVICE, slot, value)
}

fn read_entry_in(store: &dyn SecretStore, slot: &str) -> Result<Option<String>, String> {
    store.get_secret(SERVICE, slot)
}

fn remove_entry_in(store: &dyn SecretStore, slot: &str) -> Result<(), String> {
    store.delete_secret(SERVICE, slot)
}

#[cfg(test)]
fn write_entry(slot: &str, value: &str) -> Result<(), String> {
    let store = active_secret_store();
    write_entry_in(store.as_ref(), slot, value)
}

#[cfg(test)]
fn read_entry(slot: &str) -> Result<Option<String>, String> {
    let store = active_secret_store();
    read_entry_in(store.as_ref(), slot)
}

fn account_id(raw: &str) -> Result<&str, String> {
    let sid = raw.trim();
    if sid.is_empty() || sid.len() > 128 || sid.contains(':') || sid.chars().any(char::is_control) {
        return Err("账号格式无效".into());
    }
    Ok(sid)
}

pub fn save_password_with_store(
    store: &dyn SecretStore,
    student_id: &str,
    password: &str,
) -> Result<(), String> {
    if password.is_empty() {
        return Ok(());
    }
    write_entry_in(store, account_id(student_id)?, password)
}

pub fn save_password(student_id: &str, password: &str) -> Result<(), String> {
    let store = active_secret_store();
    save_password_with_store(store.as_ref(), student_id, password)
}

pub fn load_password_with_store(store: &dyn SecretStore, student_id: &str) -> Option<String> {
    read_entry_in(store, account_id(student_id).ok()?)
        .ok()
        .flatten()
}

pub fn load_password(student_id: &str) -> Option<String> {
    let store = active_secret_store();
    load_password_with_store(store.as_ref(), student_id)
}

pub fn delete_password_with_store(store: &dyn SecretStore, student_id: &str) {
    if let Ok(sid) = account_id(student_id) {
        let _ = remove_entry_in(store, sid);
    }
}

pub fn delete_password(student_id: &str) {
    let store = active_secret_store();
    delete_password_with_store(store.as_ref(), student_id);
}

static KEY_CREATION: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn decode_key(encoded: &str) -> Result<[u8; 32], String> {
    use base64::{engine::general_purpose, Engine as _};
    general_purpose::STANDARD
        .decode(encoded)
        .ok()
        .and_then(|bytes| bytes.try_into().ok())
        .ok_or_else(|| "密钥环中的敏感字段主密钥格式无效".to_string())
}

/// 返回账户级敏感字段主密钥（通过显式注入的 `SecretStore` 边界读写）。
pub fn load_or_create_secret_key_with_store(
    store: &dyn SecretStore,
    student_id: &str,
) -> Result<[u8; 32], String> {
    use base64::{engine::general_purpose, Engine as _};
    use rand::RngCore;

    let sid = account_id(student_id)?;
    let account = format!("{SECRET_KEY_PREFIX}{sid}");
    // A transient read failure must not replace a key needed for existing encrypted rows.
    let _guard = KEY_CREATION.lock().unwrap_or_else(|err| err.into_inner());
    if let Some(encoded) = read_entry_in(store, &account)? {
        return decode_key(&encoded);
    }
    let mut key = [0u8; 32];
    rand::rngs::OsRng
        .try_fill_bytes(&mut key)
        .map_err(|_| "无法生成会话密钥")?;
    write_entry_in(store, &account, &general_purpose::STANDARD.encode(key))?;
    let stored = read_entry_in(store, &account)?.ok_or("敏感字段主密钥写入后无法读取")?;
    if decode_key(&stored)? != key {
        return Err("会话密钥回读不一致".into());
    }
    Ok(key)
}

/// 返回账户级敏感字段主密钥。密钥只保存在系统密钥环，SQLite 不保存副本。
pub fn load_or_create_secret_key(student_id: &str) -> Result<[u8; 32], String> {
    let store = active_secret_store();
    load_or_create_secret_key_with_store(store.as_ref(), student_id)
}

pub fn load_secret_key_with_store(store: &dyn SecretStore, student_id: &str) -> Option<[u8; 32]> {
    let sid = account_id(student_id).ok()?;
    let stored = read_entry_in(store, &format!("{SECRET_KEY_PREFIX}{sid}")).ok()??;
    decode_key(&stored).ok()
}

pub fn load_secret_key(student_id: &str) -> Option<[u8; 32]> {
    let store = active_secret_store();
    load_secret_key_with_store(store.as_ref(), student_id)
}

pub fn delete_secret_key_with_store(store: &dyn SecretStore, student_id: &str) {
    if let Ok(sid) = account_id(student_id) {
        let _guard = KEY_CREATION.lock().unwrap_or_else(|err| err.into_inner());
        let _ = remove_entry_in(store, &format!("{SECRET_KEY_PREFIX}{sid}"));
    }
}

/// 仅在忘记账号时移除该账号的会话密钥。取消记住密码保留已保存的会话。
pub fn delete_secret_key(student_id: &str) {
    let store = active_secret_store();
    delete_secret_key_with_store(store.as_ref(), student_id);
}

/// 校验前端「记住密码」账户键（`hbut:` 学号 / `cx:` 学习通 / `campus:` 校园网 / `forum:` 论坛）。
fn validate_account_key(account_key: &str) -> Result<(), String> {
    let key = account_key.trim();
    if key.is_empty() || key.len() > 128 {
        return Err("账户键无效".to_string());
    }
    let Some(("hbut" | "cx" | "campus" | "forum", id)) = key.split_once(':') else {
        return Err("账户键格式无效".to_string());
    };
    if id.is_empty()
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | '@'))
    {
        return Err("账户键包含非法字符".to_string());
    }
    Ok(())
}

/// 通过显式 `SecretStore` 写入「记住密码」凭据。
pub fn save_remembered_credential_with_store(
    store: &dyn SecretStore,
    account_key: &str,
    password: &str,
) -> Result<(), String> {
    validate_account_key(account_key)?;
    if password.is_empty() {
        return forget_password_with_store(store, account_key);
    }
    write_entry_in(store, account_key.trim(), password)
}

/// 将「记住密码」凭据写入密钥环（Web 路径由前端本地加密兜底）。
pub fn save_remembered_credential(account_key: &str, password: &str) -> Result<(), String> {
    let store = active_secret_store();
    save_remembered_credential_with_store(store.as_ref(), account_key, password)
}

/// 从密钥环读取「记住密码」凭据。
/// 若 `hbut:` 键不存在，回退读取 DB 会话使用的纯学号键。
pub fn load_remembered_credential(account_key: &str) -> Option<String> {
    try_load_remembered_credential(account_key).ok().flatten()
}

pub fn try_load_remembered_credential_with_store(
    store: &dyn SecretStore,
    account_key: &str,
) -> Result<Option<String>, String> {
    let account_key = account_key.trim();
    validate_account_key(account_key)?;
    match read_entry_in(store, account_key)? {
        Some(password) => Ok(Some(password)),
        None => match account_key.strip_prefix("hbut:") {
            Some(sid) => read_entry_in(store, sid),
            None => Ok(None),
        },
    }
}

pub fn try_load_remembered_credential(account_key: &str) -> Result<Option<String>, String> {
    let store = active_secret_store();
    try_load_remembered_credential_with_store(store.as_ref(), account_key)
}

/// 清除密钥环中的「记住密码」凭据。
pub fn delete_remembered_credential(account_key: &str) {
    if validate_account_key(account_key).is_err() {
        return;
    }
    let store = active_secret_store();
    let _ = remove_entry_in(store.as_ref(), account_key.trim());
}

pub fn forget_password_with_store(
    store: &dyn SecretStore,
    account_key: &str,
) -> Result<(), String> {
    let key = account_key.trim();
    validate_account_key(key)?;
    let result = remove_entry_in(store, key);
    if let Some(sid) = key.strip_prefix("hbut:") {
        remove_entry_in(store, sid)?;
    }
    result
}

pub fn forget_password(account_key: &str) -> Result<(), String> {
    let store = active_secret_store();
    forget_password_with_store(store.as_ref(), account_key)
}

/// 读取 DB 会话关联的密钥环密码（学号键，无 `hbut:` 前缀）。
pub fn load_session_password(student_id: &str) -> Option<String> {
    load_password(student_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    /// 运行时构造测试密码，避免在测试源码中固化明文密码学值。
    fn test_password(label: &str) -> String {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        format!("{label}-{nanos}")
    }

    /// set 失败是否允许按环境跳过：仅桌面 Linux CI（runner 无 Secret Service 守护进程）允许；
    /// Windows/macOS 的系统凭据管理器始终可用，set 失败必须硬失败（#670）。
    #[cfg(all(target_os = "linux", not(target_env = "ohos")))]
    fn set_error_may_skip_env() -> bool {
        true
    }

    #[cfg(not(all(target_os = "linux", not(target_env = "ohos"))))]
    fn set_error_may_skip_env() -> bool {
        false
    }

    #[test]
    fn roundtrip_password_when_keyring_available() {
        let _probe = test_store::platform_probe();
        // #670 回归护栏：真后端写入后必须可读，任何静默丢失一律 panic。
        // 历史 bug：keyring 缺平台 feature 时静默回退零持久化 mock 存储，
        // 旧版本测试在读写不一致时静默 return，防线全空，bug 存活近两个月。
        let sid = format!("ci-probe-roundtrip-{}", uuid_placeholder());
        let password = test_password("probe-pass");
        if let Err(err) = save_password(&sid, &password) {
            if !set_error_may_skip_env() {
                panic!(
                    "keyring save_password 失败：{err}（当前平台的系统凭据存储应始终可用，不允许跳过）"
                );
            }
            // 仅 Linux CI：无 Secret Service 守护进程，允许按环境跳过
            return;
        }
        // load_password 每次内部新建 Entry 句柄，等价于跨实例/跨进程持久化读取路径；
        // 零持久化的 mock 存储在此必然读不到刚写入的值。
        let loaded = load_password(&sid);
        if loaded.as_deref() != Some(password.as_str()) {
            panic!(
                "keyring 写入后跨实例不可读：疑似 mock 后端或存储异常（读到 {loaded:?}，期望 {password:?}）"
            );
        }
        // 清理本次探测写入的凭据并确认删除生效
        delete_password(&sid);
        assert!(
            load_password(&sid).is_none(),
            "keyring 探测凭据删除后仍可读"
        );
    }

    #[test]
    fn remembered_credential_falls_back_to_student_id_key() {
        let _probe = test_store::platform_probe();
        let sid = format!("test-fallback-{}", uuid_placeholder());
        let password = test_password("fallback-pass");
        if save_password(&sid, &password).is_err() {
            return;
        }
        let account_key = format!("hbut:{}", sid);
        let loaded = load_remembered_credential(&account_key);
        delete_password(&sid);
        delete_password(&account_key);
        assert_eq!(loaded.as_deref(), Some(password.as_str()));
        assert!(load_remembered_credential(&account_key).is_none());
    }

    #[test]
    fn password_names_cannot_address_reserved_slots() {
        let id = "fixture-account";
        let key = load_or_create_secret_key(id).unwrap();
        let reserved = format!("{SECRET_KEY_PREFIX}{id}");
        assert!(load_session_password(&reserved).is_none());
        assert!(save_password(&reserved, "invalid").is_err());
        assert!(forget_password(&format!("hbut:{reserved}")).is_err());
        assert!(validate_account_key("hbut:").is_err());
        assert!(load_secret_key(id).is_some_and(|value| value == key));
    }

    #[test]
    fn forgetting_a_password_preserves_the_database_key_until_account_deletion() {
        let id = "fixture-account";
        let slot = format!("hbut:{id}");
        save_password(id, "fixture").unwrap();
        save_remembered_credential(&slot, "fixture").unwrap();
        let key = load_or_create_secret_key(id).unwrap();
        forget_password(&slot).unwrap();
        assert!(load_session_password(id).is_none());
        assert!(load_remembered_credential(&slot).is_none());
        assert!(load_secret_key(id).is_some_and(|value| value == key));
        delete_secret_key(id);
        assert!(load_secret_key(id).is_none());
    }

    #[test]
    fn invalid_stored_key_is_not_replaced() {
        let slot = format!("{SECRET_KEY_PREFIX}invalid-key");
        write_entry(&slot, "invalid").unwrap();
        assert!(load_or_create_secret_key("invalid-key").is_err());
        assert!(read_entry(&slot).unwrap().is_some_and(|s| s == "invalid"));
    }

    #[test]
    fn campus_account_key_is_valid() {
        assert!(validate_account_key("campus:2024123456").is_ok());
        assert!(validate_account_key("invalid:2024").is_err());
    }

    #[test]
    fn injected_secret_store_drives_credentials_and_master_keys_without_os_keyring() {
        use crate::ports::testing::{FailingSecretStore, InMemorySecretStore};

        let store = InMemorySecretStore::new();
        let sid = "2510239999";
        let slot = format!("hbut:{sid}");

        save_password_with_store(&store, sid, "injected-pass").unwrap();
        assert_eq!(
            load_password_with_store(&store, sid).as_deref(),
            Some("injected-pass")
        );
        // hbut:<sid> 回退读取纯学号键
        assert_eq!(
            try_load_remembered_credential_with_store(&store, &slot)
                .unwrap()
                .as_deref(),
            Some("injected-pass")
        );

        let key1 = load_or_create_secret_key_with_store(&store, sid).unwrap();
        let key2 = load_or_create_secret_key_with_store(&store, sid).unwrap();
        assert_eq!(key1, key2);
        assert_eq!(load_secret_key_with_store(&store, sid), Some(key1));

        forget_password_with_store(&store, &slot).unwrap();
        assert!(load_password_with_store(&store, sid).is_none());
        assert_eq!(load_secret_key_with_store(&store, sid), Some(key1));

        delete_secret_key_with_store(&store, sid);
        assert!(load_secret_key_with_store(&store, sid).is_none());

        // fail-closed 验证：当底层 SecretStore 不可用时绝不静默返回假密钥
        let failing = FailingSecretStore::new("模拟安全存储锁定");
        assert!(save_password_with_store(&failing, sid, "p").is_err());
        assert!(load_or_create_secret_key_with_store(&failing, sid).is_err());
        assert!(try_load_remembered_credential_with_store(&failing, &slot).is_err());
    }

    fn uuid_placeholder() -> String {
        use std::time::{SystemTime, UNIX_EPOCH};
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos().to_string())
            .unwrap_or_else(|_| "0".to_string())
    }
}
