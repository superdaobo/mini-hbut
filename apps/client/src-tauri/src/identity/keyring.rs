//! 设备私钥的 Keyring 存取抽象（#622）。
//!
//! - 复用项目既有 keyring = "3" 基础，但 Identity 定义独立接口（可测试注入）；
//! - 逻辑 key：service = `mini-hbut-identity` / account = `device-ed25519-v1`；
//! - 私钥只允许存 OS secure storage；keyring 任何错误都必须向上传播（fail closed）。

use std::sync::Arc;

use sha2::{Digest, Sha256};

use crate::identity::device_key::{KEYRING_ACCOUNT, KEYRING_SERVICE};

/// Windows Credential Manager 单条目硬上限为 `CRED_MAX_CREDENTIAL_BLOB_SIZE = 2560` 字节，
/// `keyring-rs` 在 Windows 上以 UTF-16LE 写入（2 字节 / UTF-16 码元，上限 1280 码元）。
/// 按 900 个 UTF-16 码元（≤ 1800 字节）安全分片，为平台元数据留足余量。
pub(crate) const MAX_KEYRING_CHUNK_UTF16_UNITS: usize = 900;

/// 单条逻辑凭据允许的最大分片数（防损坏清单引发 DoS，覆盖 >14KB 令牌集合）。
pub(crate) const MAX_KEYRING_CHUNKS: usize = 16;

/// Keyring 最小操作接口（生产实现包装 keyring crate，测试可注入 fake）。
pub trait KeyringLike: Send + Sync {
    /// 读取 secret；条目不存在返回 Ok(None)；其余错误返回 Err（fail closed）。
    fn get_secret(&self) -> Result<Option<String>, String>;
    /// 写入 secret；失败返回 Err（fail closed）。
    fn set_secret(&self, value: &str) -> Result<(), String>;
    /// 删除 secret；条目不存在视为成功。
    fn delete_secret(&self) -> Result<(), String>;
}

/// 生产实现：包装 `keyring::Entry`（Windows Credential Manager / macOS Keychain / Linux Secret Service）。
pub struct RealKeyring {
    service: String,
    account: String,
}

impl RealKeyring {
    /// 创建生产 Keyring 包装（默认使用 #622 规定的逻辑 key）。
    pub fn new() -> Self {
        Self::with_account(KEYRING_SERVICE, KEYRING_ACCOUNT)
    }

    /// 测试/扩展用：指定 service/account。
    pub fn with_account(service: &str, account: &str) -> Self {
        Self {
            service: service.to_string(),
            account: account.to_string(),
        }
    }

    /// 创建支持透明分片的生产 Keyring（规避 Windows Credential Manager 2560 字节单条目上限）。
    pub fn chunked(service: &str, account: &str) -> ChunkedKeyring {
        let svc = service.to_string();
        ChunkedKeyring::new(
            account.to_string(),
            MAX_KEYRING_CHUNK_UTF16_UNITS,
            Arc::new(move |acct: &str| Box::new(RealKeyring::with_account(&svc, acct))),
        )
    }

    fn entry(&self) -> Result<keyring::Entry, String> {
        open_platform_entry(&self.service, &self.account)
    }
}

/// 分片存储清单（写入主 account 条目，约 100 字节，远低于各 OS 单条目上限）。
#[derive(serde::Serialize, serde::Deserialize)]
struct ChunkedManifest {
    #[serde(rename = "__mini_hbut_chunked_v1")]
    chunked_v1: bool,
    count: usize,
    sha256: String,
}

fn sha256_hex_str(value: &str) -> String {
    let digest = Sha256::digest(value.as_bytes());
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn utf16_units_len(value: &str) -> usize {
    value.chars().map(char::len_utf16).sum()
}

fn split_by_utf16_units(value: &str, max_units: usize) -> Vec<String> {
    let cap = max_units.max(2);
    let mut chunks = Vec::new();
    let mut current = String::new();
    let mut units = 0usize;
    for ch in value.chars() {
        let ch_units = ch.len_utf16();
        if !current.is_empty() && units + ch_units > cap {
            chunks.push(std::mem::take(&mut current));
            units = 0;
        }
        current.push(ch);
        units += ch_units;
    }
    if !current.is_empty() || chunks.is_empty() {
        chunks.push(current);
    }
    chunks
}

fn parse_chunked_manifest(raw: &str) -> Option<ChunkedManifest> {
    if !raw.contains("\"__mini_hbut_chunked_v1\"") {
        return None;
    }
    let manifest: ChunkedManifest = serde_json::from_str(raw).ok()?;
    if !manifest.chunked_v1 {
        return None;
    }
    Some(manifest)
}

/// 按 account 工厂创建子条目的透明分片 Keyring：
/// - 短值（≤ max_chunk_utf16_units）直接写主条目，100% 兼容既有单条目格式；
/// - 长值（如真实 Casdoor RS256 AT+RT+id_token 会话 JSON）按 UTF-16 安全上限拆分至
///   `{account}#0..#{N-1}`，主条目写入带 SHA-256 校验的紧凑清单；
/// - 读取遇任意分片丢失/校验不通过即自愈清理并返回 `Ok(None)`；
/// - 删除时原子清理主条目与全部子分片，防止退出登录/切号遗留孤儿分片。
pub struct ChunkedKeyring {
    base_account: String,
    max_chunk_utf16_units: usize,
    factory: Arc<dyn Fn(&str) -> Box<dyn KeyringLike> + Send + Sync>,
}

impl ChunkedKeyring {
    pub fn new(
        base_account: String,
        max_chunk_utf16_units: usize,
        factory: Arc<dyn Fn(&str) -> Box<dyn KeyringLike> + Send + Sync>,
    ) -> Self {
        Self {
            base_account,
            max_chunk_utf16_units: max_chunk_utf16_units.max(2),
            factory,
        }
    }

    fn main_entry(&self) -> Box<dyn KeyringLike> {
        (self.factory)(&self.base_account)
    }

    fn chunk_entry(&self, index: usize) -> Box<dyn KeyringLike> {
        let acct = format!("{}#{}", self.base_account, index);
        (self.factory)(&acct)
    }

    fn previous_chunk_count(&self) -> usize {
        match self.main_entry().get_secret() {
            Ok(Some(raw)) => parse_chunked_manifest(&raw)
                .map(|m| m.count.min(MAX_KEYRING_CHUNKS))
                .unwrap_or(0),
            _ => 0,
        }
    }

    fn cleanup_chunks_best_effort(&self, start: usize, end: usize) {
        for idx in start..end.min(MAX_KEYRING_CHUNKS) {
            let _ = self.chunk_entry(idx).delete_secret();
        }
    }
}

impl KeyringLike for ChunkedKeyring {
    fn get_secret(&self) -> Result<Option<String>, String> {
        let Some(raw) = self.main_entry().get_secret()? else {
            return Ok(None);
        };
        let Some(manifest) = parse_chunked_manifest(&raw) else {
            return Ok(Some(raw));
        };
        if manifest.count == 0 || manifest.count > MAX_KEYRING_CHUNKS || manifest.sha256.len() != 64
        {
            let _ = self.delete_secret();
            return Ok(None);
        }
        let mut assembled = String::new();
        for idx in 0..manifest.count {
            match self.chunk_entry(idx).get_secret()? {
                Some(part) => assembled.push_str(&part),
                None => {
                    // 任一分片缺失 → 自愈清理避免永久脏状态
                    let _ = self.delete_secret();
                    return Ok(None);
                }
            }
        }
        if sha256_hex_str(&assembled) != manifest.sha256 {
            let _ = self.delete_secret();
            return Ok(None);
        }
        Ok(Some(assembled))
    }

    fn set_secret(&self, value: &str) -> Result<(), String> {
        let old_count = self.previous_chunk_count();
        if utf16_units_len(value) <= self.max_chunk_utf16_units {
            self.main_entry().set_secret(value)?;
            if old_count > 0 {
                self.cleanup_chunks_best_effort(0, old_count);
            }
            return Ok(());
        }

        let chunks = split_by_utf16_units(value, self.max_chunk_utf16_units);
        if chunks.len() > MAX_KEYRING_CHUNKS {
            return Err(format!(
                "凭据体积超出安全分片上限（chunks={} > {}）",
                chunks.len(),
                MAX_KEYRING_CHUNKS
            ));
        }

        // 先写全部分片并逐片回读校验，任一失败即回滚清理
        for (idx, chunk) in chunks.iter().enumerate() {
            let entry = self.chunk_entry(idx);
            if let Err(err) = entry.set_secret(chunk) {
                self.cleanup_chunks_best_effort(0, idx + 1);
                return Err(err);
            }
            match entry.get_secret() {
                Ok(Some(stored)) if stored == *chunk => {}
                Ok(_) => {
                    self.cleanup_chunks_best_effort(0, idx + 1);
                    return Err("分片凭据写入后回读校验失败".to_string());
                }
                Err(err) => {
                    self.cleanup_chunks_best_effort(0, idx + 1);
                    return Err(err);
                }
            }
        }

        let manifest = ChunkedManifest {
            chunked_v1: true,
            count: chunks.len(),
            sha256: sha256_hex_str(value),
        };
        let manifest_json =
            serde_json::to_string(&manifest).map_err(|e| format!("分片清单序列化失败：{e}"))?;
        if let Err(err) = self.main_entry().set_secret(&manifest_json) {
            self.cleanup_chunks_best_effort(0, chunks.len());
            return Err(err);
        }

        if old_count > chunks.len() {
            self.cleanup_chunks_best_effort(chunks.len(), old_count);
        }
        Ok(())
    }

    fn delete_secret(&self) -> Result<(), String> {
        // 先读取当前分片数；若清单已损坏或不可解析，则按上限全量清扫防残留孤儿分片
        let sweep_count = match self.main_entry().get_secret() {
            Ok(Some(raw)) => match parse_chunked_manifest(&raw) {
                Some(m) if m.count > 0 && m.count <= MAX_KEYRING_CHUNKS => m.count,
                Some(_) => MAX_KEYRING_CHUNKS,
                None => MAX_KEYRING_CHUNKS,
            },
            Ok(None) => MAX_KEYRING_CHUNKS,
            Err(_) => MAX_KEYRING_CHUNKS,
        };
        let mut first_err: Option<String> = None;
        if let Err(err) = self.main_entry().delete_secret() {
            first_err = Some(err);
        }
        for idx in 0..sweep_count {
            if let Err(err) = self.chunk_entry(idx).delete_secret() {
                if first_err.is_none() {
                    first_err = Some(err);
                }
            }
        }
        match first_err {
            Some(err) => Err(err),
            None => Ok(()),
        }
    }
}

/// 按平台打开 keyring Entry（#668/#669）。
///
/// - Windows：显式 target（`{account}.{service}`），规避部分系统版本上
///   CredWrite 后同 service/account 默认寻址不可见的问题；
/// - 其余平台（macOS/iOS Keychain、Linux Secret Service）：标准 service/account。
///   Apple Security 框架不接受任意自定义 target（报「Attribute target is invalid:
///   … is not User, System, Common, or Dynamic」），必须走默认寻址。
pub(crate) fn open_platform_entry(service: &str, account: &str) -> Result<keyring::Entry, String> {
    #[cfg(target_os = "windows")]
    {
        let target = format!("{}.{}", account, service);
        keyring::Entry::new_with_target(&target, service, account).map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        keyring::Entry::new(service, account).map_err(|e| e.to_string())
    }
}

impl Default for RealKeyring {
    fn default() -> Self {
        Self::new()
    }
}

impl KeyringLike for RealKeyring {
    fn get_secret(&self) -> Result<Option<String>, String> {
        let entry = self.entry()?;
        match entry.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(err) => Err(err.to_string()),
        }
    }

    fn set_secret(&self, value: &str) -> Result<(), String> {
        let entry = self.entry()?;
        entry.set_password(value).map_err(|e| e.to_string())
    }

    fn delete_secret(&self) -> Result<(), String> {
        let entry = self.entry()?;
        match entry.delete_credential() {
            Ok(()) => Ok(()),
            Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(err.to_string()),
        }
    }
}

/// 测试 fake：始终失败，模拟系统 Keyring 不可用（fail closed 测试用）。
#[cfg(test)]
pub struct FailingKeyring;

#[cfg(test)]
impl KeyringLike for FailingKeyring {
    fn get_secret(&self) -> Result<Option<String>, String> {
        Err("模拟 keyring 不可用".to_string())
    }
    fn set_secret(&self, _value: &str) -> Result<(), String> {
        Err("模拟 keyring 不可用".to_string())
    }
    fn delete_secret(&self) -> Result<(), String> {
        Err("模拟 keyring 不可用".to_string())
    }
}

/// 测试 fake：内存读写（roundtrip / 多实例隔离测试用）。
#[cfg(test)]
#[derive(Default)]
pub struct MemoryKeyring {
    inner: std::sync::Mutex<Option<String>>,
}

#[cfg(test)]
impl MemoryKeyring {
    pub fn new() -> Self {
        Self::default()
    }
}

#[cfg(test)]
impl KeyringLike for MemoryKeyring {
    fn get_secret(&self) -> Result<Option<String>, String> {
        let guard = self.inner.lock().map_err(|e| e.to_string())?;
        Ok(guard.clone())
    }
    fn set_secret(&self, value: &str) -> Result<(), String> {
        let mut guard = self.inner.lock().map_err(|e| e.to_string())?;
        *guard = Some(value.to_string());
        Ok(())
    }
    fn delete_secret(&self) -> Result<(), String> {
        let mut guard = self.inner.lock().map_err(|e| e.to_string())?;
        *guard = None;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn memory_keyring_roundtrip() {
        let k = MemoryKeyring::new();
        assert!(k.get_secret().unwrap_or(None).is_none());
        let set_ok = k.set_secret("secret-value").is_ok();
        assert!(set_ok);
        assert_eq!(
            k.get_secret().unwrap_or(None).as_deref(),
            Some("secret-value")
        );
        let del_ok = k.delete_secret().is_ok();
        assert!(del_ok);
        assert!(k.get_secret().unwrap_or(None).is_none());
    }

    /// set 失败是否允许按环境跳过：仅桌面 Linux CI（runner 无 Secret Service 守护进程）允许；
    /// Windows/macOS 的系统凭据存储始终可用，set 失败必须硬失败（#670）。
    #[cfg(all(target_os = "linux", not(target_env = "ohos")))]
    fn set_error_may_skip_env() -> bool {
        true
    }

    #[cfg(not(all(target_os = "linux", not(target_env = "ohos"))))]
    fn set_error_may_skip_env() -> bool {
        false
    }

    #[test]
    fn real_keyring_roundtrip_when_available() {
        // #670 回归护栏：keyring 必须走真实平台后端并真正落盘。
        // 历史 bug：keyring 缺平台 feature 时静默回退零持久化 mock 存储，
        // 本测试旧版在 set/get 失败时静默 return，防线全空，bug 存活近两个月。
        // 现改为硬断言：实例 A 写入成功后，独立实例 B 必须读到同值，否则 panic。
        const SERVICE: &str = "mini-hbut-identity-ci-probe";
        let account = format!("roundtrip-probe-{}", std::process::id());

        // 探测值带时间戳，避免历史残留条目干扰断言
        let value = format!(
            "probe-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        );

        // 实例 A：写入探测值
        let writer = RealKeyring::with_account(SERVICE, &account);
        if let Err(err) = writer.set_secret(&value) {
            if !set_error_may_skip_env() {
                panic!(
                    "keyring set_password 失败：{err}（当前平台的系统凭据存储应始终可用，不允许跳过）"
                );
            }
            // 仅 Linux CI：无 Secret Service 守护进程，允许按环境跳过
            return;
        }

        // 实例 B：全新句柄读取（等价于进程重启后的持久化读取路径，mock 存储在此必然失守）
        let reader = RealKeyring::with_account(SERVICE, &account);
        let loaded = match reader.get_secret() {
            Ok(v) => v,
            Err(err) => {
                panic!("keyring 写入后跨实例不可读：疑似 mock 后端或存储异常（读取报错：{err}）")
            }
        };
        if loaded.as_deref() != Some(value.as_str()) {
            panic!(
                "keyring 写入后跨实例不可读：疑似 mock 后端或存储异常（读到 {loaded:?}，期望 {value:?}）"
            );
        }

        // 清理探测条目并确认删除生效，避免污染用户真实凭据库
        writer.delete_secret().expect("清理 keyring 探测条目失败");
        assert!(
            reader.get_secret().ok().flatten().is_none(),
            "keyring 探测条目删除后仍可读"
        );
    }
}
