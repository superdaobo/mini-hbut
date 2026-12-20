//! 用户凭证安全存储：密码写入系统密钥环，SQLite 仅保留占位标记。
//!
//! 移动端若密钥环不可用，密码不落库，依赖 cookie 会话恢复。

#[cfg(not(test))]
const SERVICE: &str = "mini-hbut";
#[cfg(test)]
const SERVICE: &str = "mini-hbut-ci-integration-probe";

// 普通单测绝不读取或写入系统账号。只有显式 OS 探针走真实后端，
// 且使用独立服务名。线程局部隔离并行测试，不更改 keyring 全局实现。
#[cfg(test)]
pub(crate) mod test_store {
    use std::cell::RefCell;
    use std::collections::BTreeMap;

    type Secrets = BTreeMap<String, String>;
    thread_local! {
        static MEMORY: RefCell<Option<Secrets>> = const { RefCell::new(Some(BTreeMap::new())) };
    }

    pub(super) fn local<T>(op: impl FnOnce(&mut Secrets) -> T) -> Option<T> {
        MEMORY.with_borrow_mut(|store| store.as_mut().map(op))
    }

    pub(crate) struct PlatformProbe(Option<Secrets>);
    pub(crate) fn platform_probe() -> PlatformProbe {
        PlatformProbe(MEMORY.replace(None))
    }

    impl Drop for PlatformProbe {
        fn drop(&mut self) {
            MEMORY.set(self.0.take());
        }
    }
}
const SECRET_KEY_PREFIX: &str = "secret-envelope:";

/// SQLite `encrypted_password` 列中标识「密码在密钥环」的占位值。
pub const KEYRING_MARKER: &str = "__keyring__";

// Only these private helpers work with fully qualified vault slots. Password
// commands can never request, overwrite or delete a session-encryption key.
fn write_entry(slot: &str, value: &str) -> Result<(), String> {
    #[cfg(test)]
    if test_store::local(|s| s.insert(slot.to_string(), value.to_string())).is_some() {
        return Ok(());
    }
    keyring::Entry::new(SERVICE, slot)
        .and_then(|entry| entry.set_password(value))
        .map_err(|e| e.to_string())
}

fn read_entry(slot: &str) -> Result<Option<String>, String> {
    #[cfg(test)]
    if let Some(value) = test_store::local(|s| s.get(slot).cloned()) {
        return Ok(value);
    }
    match keyring::Entry::new(SERVICE, slot).and_then(|entry| entry.get_password()) {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(err) => Err(err.to_string()),
    }
}

fn remove_entry(slot: &str) -> Result<(), String> {
    #[cfg(test)]
    if test_store::local(|s| s.remove(slot)).is_some() {
        return Ok(());
    }
    match keyring::Entry::new(SERVICE, slot).and_then(|entry| entry.delete_credential()) {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(err) => Err(err.to_string()),
    }
}

fn account_id(raw: &str) -> Result<&str, String> {
    let sid = raw.trim();
    if sid.is_empty() || sid.len() > 128 || sid.contains(':') || sid.chars().any(char::is_control) {
        return Err("账号格式无效".into());
    }
    Ok(sid)
}

pub fn save_password(student_id: &str, password: &str) -> Result<(), String> {
    if password.is_empty() {
        return Ok(());
    }
    write_entry(account_id(student_id)?, password)
}

pub fn load_password(student_id: &str) -> Option<String> {
    read_entry(account_id(student_id).ok()?).ok().flatten()
}

pub fn delete_password(student_id: &str) {
    if let Ok(sid) = account_id(student_id) {
        let _ = remove_entry(sid);
    }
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

/// 返回账户级敏感字段主密钥。密钥只保存在系统密钥环，SQLite 不保存副本。
pub fn load_or_create_secret_key(student_id: &str) -> Result<[u8; 32], String> {
    use base64::{engine::general_purpose, Engine as _};
    use rand::RngCore;

    let sid = account_id(student_id)?;
    let account = format!("{SECRET_KEY_PREFIX}{sid}");
    // A transient read failure must not replace a key needed for existing encrypted rows.
    let _guard = KEY_CREATION.lock().unwrap_or_else(|err| err.into_inner());
    if let Some(encoded) = read_entry(&account)? {
        return decode_key(&encoded);
    }
    let mut key = [0u8; 32];
    rand::rngs::OsRng
        .try_fill_bytes(&mut key)
        .map_err(|_| "无法生成会话密钥")?;
    write_entry(&account, &general_purpose::STANDARD.encode(key))?;
    let stored = read_entry(&account)?.ok_or("敏感字段主密钥写入后无法读取")?;
    if decode_key(&stored)? != key {
        return Err("会话密钥回读不一致".into());
    }
    Ok(key)
}

pub fn load_secret_key(student_id: &str) -> Option<[u8; 32]> {
    let sid = account_id(student_id).ok()?;
    let stored = read_entry(&format!("{SECRET_KEY_PREFIX}{sid}")).ok()??;
    decode_key(&stored).ok()
}

/// 仅在忘记账号时移除该账号的会话密钥。取消记住密码保留已保存的会话。
pub fn delete_secret_key(student_id: &str) {
    if let Ok(sid) = account_id(student_id) {
        let _guard = KEY_CREATION.lock().unwrap_or_else(|err| err.into_inner());
        let _ = remove_entry(&format!("{SECRET_KEY_PREFIX}{sid}"));
    }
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

/// 将「记住密码」凭据写入密钥环（Web 路径由前端本地加密兜底）。
pub fn save_remembered_credential(account_key: &str, password: &str) -> Result<(), String> {
    validate_account_key(account_key)?;
    if password.is_empty() {
        return forget_password(account_key);
    }
    write_entry(account_key.trim(), password)
}

/// 从密钥环读取「记住密码」凭据。
/// 若 `hbut:` 键不存在，回退读取 DB 会话使用的纯学号键。
pub fn load_remembered_credential(account_key: &str) -> Option<String> {
    try_load_remembered_credential(account_key).ok().flatten()
}

pub(crate) fn try_load_remembered_credential(account_key: &str) -> Result<Option<String>, String> {
    let account_key = account_key.trim();
    validate_account_key(account_key)?;
    match read_entry(account_key)? {
        Some(password) => Ok(Some(password)),
        None => match account_key.strip_prefix("hbut:") {
            Some(sid) => read_entry(sid),
            None => Ok(None),
        },
    }
}

/// 清除密钥环中的「记住密码」凭据。
pub fn delete_remembered_credential(account_key: &str) {
    if validate_account_key(account_key).is_err() {
        return;
    }
    let _ = remove_entry(account_key.trim());
}

pub(crate) fn forget_password(account_key: &str) -> Result<(), String> {
    let key = account_key.trim();
    validate_account_key(key)?;
    let result = remove_entry(key);
    if let Some(sid) = key.strip_prefix("hbut:") {
        remove_entry(sid)?;
    }
    result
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

    fn uuid_placeholder() -> String {
        use std::time::{SystemTime, UNIX_EPOCH};
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos().to_string())
            .unwrap_or_else(|_| "0".to_string())
    }
}
