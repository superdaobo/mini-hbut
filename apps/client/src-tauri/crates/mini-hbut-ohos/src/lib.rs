//! Mini-HBUT HarmonyOS NEXT（OHOS）极薄原生桥接骨架（#1484 · Phase 1）。
//!
//! ## 职责边界
//! - 严格零 `tauri` / `tauri-plugin-*` 依赖，仅复用 `mini-hbut-core` 与统一非 Tauri 分发器
//!   [`mini_hbut_core::dispatch::CoreDispatcher`]；
//! - 提供 `init_core` 与 `invoke_command` 两个最小宿主契约（以及对应 `extern "C"` `cdylib` 导出符号），
//!   供 Phase 1 验证 `aarch64-unknown-linux-ohos` 目标交叉编译、宿主机无 Tauri 冒烟测试，
//!   并在 Phase 2 无缝承接 ArkTS NAPI / HUKS 硬件密钥库与 `WebSchemeHandler` 宿主集成。

use std::collections::BTreeMap;
use std::ffi::{CStr, CString};
use std::os::raw::c_char;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock, RwLock};

use mini_hbut_core::dispatch::CoreDispatcher;
use mini_hbut_core::identity::models::current_platform;
use mini_hbut_core::ports::{CorePorts, HostBridge, ModuleHost, RuntimePaths, SecretStore};
use serde::{Deserialize, Serialize};
use tokio::runtime::{Builder as RuntimeBuilder, Runtime};

/// OHOS 宿主初始化配置（由 ArkTS / 宿主机测试显式传入隔离目录，绝不隐式读取全局环境变量）。
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct OhosInitConfig {
    pub data_dir: String,
    pub cache_dir: String,
}

/// 初始化成功返回的结构化状态摘要。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OhosInitStatus {
    pub ready: bool,
    pub platform: &'static str,
    pub db_path: String,
    pub secret_store_persistent: bool,
    pub supported_commands: Vec<String>,
}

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

/// Phase 1 内存占位 `SecretStore`（待 Phase 2 接入 HarmonyOS HUKS 原生硬件密钥库）。
///
/// 诚实将 [`SecretStore::is_persistent_backend`] 报告为 `false`，绝不伪装成已接入硬件持久化存储。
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

/// Phase 1 OHOS 宿主桥接占位实现（待 Phase 2 接入 ArkTS Want / Notification / FormKit）。
#[derive(Debug, Default)]
pub struct OhosHostBridgePlaceholder;

impl HostBridge for OhosHostBridgePlaceholder {
    fn open_external_url(&self, _url: &str) -> Result<(), String> {
        Err("OHOS 外部浏览器桥接将在 Phase 2 ArkTS 宿主中接入".to_string())
    }

    fn send_local_notification(
        &self,
        _title: &str,
        _body: &str,
        _extra_json: Option<&str>,
    ) -> Result<(), String> {
        Err("OHOS 本地通知桥接将在 Phase 2 ArkTS 宿主中接入".to_string())
    }

    fn schedule_local_notification(&self, _payload_json: &str) -> Result<(), String> {
        Err("OHOS 定时通知桥接将在 Phase 2 ArkTS 宿主中接入".to_string())
    }

    fn write_widget_snapshot(&self, _kind: &str, _payload_json: &str) -> Result<(), String> {
        Err("OHOS 桌面卡片桥接将在 Phase 2 ArkTS 宿主中接入".to_string())
    }

    fn emit_event(&self, _event_name: &str, _payload_json: &str) -> Result<(), String> {
        Ok(())
    }
}

static SHARED_RUNTIME: OnceLock<Result<Runtime, String>> = OnceLock::new();
static ACTIVE_DISPATCHER: OnceLock<RwLock<Option<Arc<CoreDispatcher>>>> = OnceLock::new();

fn runtime() -> Result<&'static Runtime, String> {
    match SHARED_RUNTIME.get_or_init(|| {
        RuntimeBuilder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .thread_name("mini-hbut-ohos")
            .build()
            .map_err(|e| format!("创建 OHOS 异步运行时失败: {e}"))
    }) {
        Ok(rt) => Ok(rt),
        Err(err) => Err(err.clone()),
    }
}

fn dispatcher_slot() -> &'static RwLock<Option<Arc<CoreDispatcher>>> {
    ACTIVE_DISPATCHER.get_or_init(|| RwLock::new(None))
}

/// 使用自定义 `SecretStore` 初始化 OHOS 核心分发器（供 Phase 2 HUKS 注入与单测复用）。
pub fn init_core_with_secret_store(
    config: OhosInitConfig,
    secret_store: Arc<dyn SecretStore>,
) -> Result<OhosInitStatus, String> {
    let data_dir = config.data_dir.trim();
    let cache_dir = config.cache_dir.trim();
    if data_dir.is_empty() || cache_dir.is_empty() {
        return Err("data_dir 和 cache_dir 不能为空".to_string());
    }

    let _ = runtime()?;
    let data_path = PathBuf::from(data_dir);
    let cache_path = PathBuf::from(cache_dir);
    let ports = Arc::new(CorePorts::new(
        Arc::new(OhosRuntimePaths::new(data_path, cache_path.clone())),
        secret_store,
        Arc::new(OhosHostBridgePlaceholder),
        Arc::new(OhosModuleHost::new(cache_path.join("more_modules"))),
    ));

    let dispatcher = Arc::new(CoreDispatcher::new(ports)?);
    let status = OhosInitStatus {
        ready: true,
        platform: current_platform(),
        db_path: dispatcher.context().db_path().to_string_lossy().to_string(),
        secret_store_persistent: dispatcher.context().ports().secrets.is_persistent_backend(),
        supported_commands: CoreDispatcher::supported_commands()
            .iter()
            .map(|cmd| (*cmd).to_string())
            .collect(),
    };

    let mut slot = dispatcher_slot()
        .write()
        .map_err(|e| format!("更新 OHOS 核心分发器锁异常: {e}"))?;
    *slot = Some(dispatcher);
    Ok(status)
}

/// 初始化 OHOS 核心上下文与主 SQLite 数据库（使用 Phase 1 默认占位安全存储）。
pub fn init_core(config: OhosInitConfig) -> Result<OhosInitStatus, String> {
    init_core_with_secret_store(config, Arc::new(OhosMemorySecretStore::new()))
}

/// 重置全局核心分发器实例（主要用于测试隔离或宿主注销清理）。
pub fn reset_core() {
    if let Ok(mut slot) = dispatcher_slot().write() {
        *slot = None;
    }
}

/// 经全局共享 Tokio 运行时同步转发核心命令（始终返回标准 JSON 信封）。
pub fn invoke_command(command: &str, args_json: &str) -> String {
    let dispatcher = match dispatcher_slot().read() {
        Ok(guard) => guard.clone(),
        Err(err) => {
            return serde_json::json!({
                "ok": false,
                "code": "RUNTIME_ERROR",
                "error": format!("读取 OHOS 核心分发器锁失败: {err}")
            })
            .to_string();
        }
    };

    let Some(dispatcher) = dispatcher else {
        return serde_json::json!({
            "ok": false,
            "code": "NOT_INITIALIZED",
            "error": "OHOS 核心尚未初始化，请先调用 init_core"
        })
        .to_string();
    };

    let rt = match runtime() {
        Ok(rt) => rt,
        Err(err) => {
            return serde_json::json!({
                "ok": false,
                "code": "RUNTIME_ERROR",
                "error": err
            })
            .to_string();
        }
    };

    rt.block_on(dispatcher.invoke_json(command, args_json))
}

fn to_c_string(text: String) -> *mut c_char {
    let sanitized = text.replace('\0', "");
    match CString::new(sanitized) {
        Ok(cstr) => cstr.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

/// C ABI 导出：使用 JSON 配置初始化 OHOS 核心，返回须由 [`mini_hbut_ohos_free_string`] 释放的 JSON 字符串。
///
/// # Safety
/// `config_json` 必须为有效 NUL 结尾 UTF-8 字符串指针或空指针。
#[no_mangle]
pub unsafe extern "C" fn mini_hbut_ohos_init_core(config_json: *const c_char) -> *mut c_char {
    let result = std::panic::catch_unwind(|| {
        if config_json.is_null() {
            return serde_json::json!({
                "ok": false,
                "code": "INVALID_PARAMS",
                "error": "config_json 不能为空指针"
            })
            .to_string();
        }
        // SAFETY: 调用方满足非空有效 NUL 结尾 C 字符串前提。
        let raw = match unsafe { CStr::from_ptr(config_json) }.to_str() {
            Ok(text) => text,
            Err(err) => {
                return serde_json::json!({
                    "ok": false,
                    "code": "INVALID_JSON_ARGS",
                    "error": format!("config_json 不是有效 UTF-8: {err}")
                })
                .to_string();
            }
        };
        let config: OhosInitConfig = match serde_json::from_str(raw) {
            Ok(cfg) => cfg,
            Err(err) => {
                return serde_json::json!({
                    "ok": false,
                    "code": "INVALID_JSON_ARGS",
                    "error": format!("解析初始化配置失败: {err}")
                })
                .to_string();
            }
        };
        match init_core(config) {
            Ok(status) => serde_json::json!({ "ok": true, "data": status }).to_string(),
            Err(err) => serde_json::json!({
                "ok": false,
                "code": "INIT_FAILED",
                "error": err
            })
            .to_string(),
        }
    });

    match result {
        Ok(json) => to_c_string(json),
        Err(_) => to_c_string(
            r#"{"ok":false,"code":"PANIC","error":"mini_hbut_ohos_init_core 发生未捕获异常"}"#
                .to_string(),
        ),
    }
}

/// C ABI 导出：分发核心命令并返回须由 [`mini_hbut_ohos_free_string`] 释放的标准 JSON 信封。
///
/// # Safety
/// `command` 与 `args_json` 必须为有效 NUL 结尾 UTF-8 字符串指针（`args_json` 允许为空指针视为 `{}`）。
#[no_mangle]
pub unsafe extern "C" fn mini_hbut_ohos_invoke_command(
    command: *const c_char,
    args_json: *const c_char,
) -> *mut c_char {
    let result = std::panic::catch_unwind(|| {
        if command.is_null() {
            return serde_json::json!({
                "ok": false,
                "code": "INVALID_PARAMS",
                "error": "command 不能为空指针"
            })
            .to_string();
        }
        // SAFETY: 调用方满足非空有效 NUL 结尾 C 字符串前提。
        let cmd = match unsafe { CStr::from_ptr(command) }.to_str() {
            Ok(text) => text,
            Err(err) => {
                return serde_json::json!({
                    "ok": false,
                    "code": "INVALID_PARAMS",
                    "error": format!("command 不是有效 UTF-8: {err}")
                })
                .to_string();
            }
        };
        let args = if args_json.is_null() {
            "{}"
        } else {
            // SAFETY: 调用方满足非空有效 NUL 结尾 C 字符串前提。
            match unsafe { CStr::from_ptr(args_json) }.to_str() {
                Ok(text) => text,
                Err(err) => {
                    return serde_json::json!({
                        "ok": false,
                        "code": "INVALID_JSON_ARGS",
                        "error": format!("args_json 不是有效 UTF-8: {err}")
                    })
                    .to_string();
                }
            }
        };
        invoke_command(cmd, args)
    });

    match result {
        Ok(json) => to_c_string(json),
        Err(_) => to_c_string(
            r#"{"ok":false,"code":"PANIC","error":"mini_hbut_ohos_invoke_command 发生未捕获异常"}"#
                .to_string(),
        ),
    }
}

/// C ABI 导出：释放由本 crate 返回的 C 字符串指针（空指针安全忽略）。
///
/// # Safety
/// `ptr` 必须为空指针，或由本 crate 的 `mini_hbut_ohos_*` 函数返回且尚未释放过的指针。
#[no_mangle]
pub unsafe extern "C" fn mini_hbut_ohos_free_string(ptr: *mut c_char) {
    if ptr.is_null() {
        return;
    }
    // SAFETY: 指针由 `CString::into_raw` 分配且仅释放一次。
    let _ = unsafe { CString::from_raw(ptr) };
}

#[cfg(test)]
mod smoke_tests {
    use super::*;
    use serde_json::Value;

    /// 串行保护全局 `ACTIVE_DISPATCHER` 的测试锁，防止并发单测互相 reset。
    static TEST_GUARD: OnceLock<Mutex<()>> = OnceLock::new();

    fn lock_test() -> std::sync::MutexGuard<'static, ()> {
        TEST_GUARD
            .get_or_init(|| Mutex::new(()))
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    #[test]
    fn host_smoke_covers_uninitialized_init_dispatch_cache_credentials_and_errors() {
        let _guard = lock_test();
        reset_core();

        // 1. 未初始化时返回 NOT_INITIALIZED
        let uninit: Value =
            serde_json::from_str(&invoke_command("core_health", "{}")).expect("合法 JSON");
        assert_eq!(uninit["ok"], Value::Bool(false));
        assert_eq!(uninit["code"], "NOT_INITIALIZED");

        // 2. 在独立临时目录完成初始化（无 Tauri、无全局环境变量）
        let temp = tempfile::tempdir().expect("tempdir");
        let data_dir = temp.path().join("sandbox_data");
        let cache_dir = temp.path().join("sandbox_cache");
        let status = init_core(OhosInitConfig {
            data_dir: data_dir.to_string_lossy().to_string(),
            cache_dir: cache_dir.to_string_lossy().to_string(),
        })
        .expect("init_core 应成功");
        assert!(status.ready);
        assert!(
            !status.secret_store_persistent,
            "Phase 1 占位存储应诚实声明非持久化"
        );
        assert!(PathBuf::from(&status.db_path).is_file());

        // 3. 只读状态与学期目录命令
        let health: Value =
            serde_json::from_str(&invoke_command("core_health", "{}")).expect("health json");
        assert_eq!(health["ok"], Value::Bool(true));
        assert_eq!(health["data"]["ready"], Value::Bool(true));

        let catalog: Value = serde_json::from_str(&invoke_command("get_semester_catalog", ""))
            .expect("catalog json");
        assert_eq!(catalog["ok"], Value::Bool(true));
        assert!(catalog["data"]["semesters"]
            .as_array()
            .is_some_and(|arr| !arr.is_empty()));

        // 4. SQLite 缓存读写与非法表拦截
        let set_resp: Value = serde_json::from_str(&invoke_command(
            "set_local_cache",
            r#"{"table":"schedule_cache","key":"2024001484","data":{"courses":["高数"]}}"#,
        ))
        .expect("set json");
        assert_eq!(set_resp["ok"], Value::Bool(true));

        let get_resp: Value = serde_json::from_str(&invoke_command(
            "get_local_cache",
            r#"{"table":"schedule_cache","key":"2024001484"}"#,
        ))
        .expect("get json");
        assert_eq!(get_resp["ok"], Value::Bool(true));
        assert_eq!(get_resp["data"]["found"], Value::Bool(true));
        assert_eq!(get_resp["data"]["data"]["courses"][0], "高数");

        let bad_table: Value = serde_json::from_str(&invoke_command(
            "get_local_cache",
            r#"{"table":"users","key":"2024001484"}"#,
        ))
        .expect("bad table json");
        assert_eq!(bad_table["ok"], Value::Bool(false));
        assert_eq!(bad_table["code"], "INVALID_PARAMS");

        // 5. 安全凭据往返（仅经 OHOS SecretStore，不触碰 OS keyring；使用真实 hbut: 账户键契约）
        let saved: Value = serde_json::from_str(&invoke_command(
            "save_saved_credential",
            r#"{"account_key":"hbut:2024001484","password":"ohos-smoke-password"}"#,
        ))
        .expect("save cred json");
        assert_eq!(saved["ok"], Value::Bool(true));

        let loaded: Value = serde_json::from_str(&invoke_command(
            "load_saved_credential",
            r#"{"account_key":"hbut:2024001484"}"#,
        ))
        .expect("load cred json");
        assert_eq!(loaded["ok"], Value::Bool(true));
        assert_eq!(loaded["data"]["password"], "ohos-smoke-password");

        let cleared: Value = serde_json::from_str(&invoke_command(
            "clear_saved_credential",
            r#"{"account_key":"hbut:2024001484"}"#,
        ))
        .expect("clear cred json");
        assert_eq!(cleared["ok"], Value::Bool(true));

        let after_clear: Value = serde_json::from_str(&invoke_command(
            "load_saved_credential",
            r#"{"account_key":"hbut:2024001484"}"#,
        ))
        .expect("after clear json");
        assert_eq!(after_clear["data"]["found"], Value::Bool(false));

        // 6. 错误边界：未知命令与非法 JSON
        let unknown: Value =
            serde_json::from_str(&invoke_command("unknown_cmd", "{}")).expect("unknown json");
        assert_eq!(unknown["ok"], Value::Bool(false));
        assert_eq!(unknown["code"], "UNKNOWN_COMMAND");

        let bad_json: Value =
            serde_json::from_str(&invoke_command("core_health", "{broken")).expect("bad json");
        assert_eq!(bad_json["ok"], Value::Bool(false));
        assert_eq!(bad_json["code"], "INVALID_JSON_ARGS");

        reset_core();
    }

    #[test]
    fn c_abi_exports_work_end_to_end_and_guard_null_pointers() {
        let _guard = lock_test();
        reset_core();

        // 空指针防御
        // SAFETY: 传入空指针验证防御逻辑。
        let null_init_ptr = unsafe { mini_hbut_ohos_init_core(std::ptr::null()) };
        assert!(!null_init_ptr.is_null());
        // SAFETY: 读取本 crate 返回的有效 CString 后立即释放。
        let null_init_str = unsafe { CStr::from_ptr(null_init_ptr) }
            .to_str()
            .expect("utf8")
            .to_string();
        // SAFETY: 释放本 crate 分配的字符串。
        unsafe { mini_hbut_ohos_free_string(null_init_ptr) };
        let null_init_json: Value = serde_json::from_str(&null_init_str).expect("json");
        assert_eq!(null_init_json["ok"], Value::Bool(false));
        assert_eq!(null_init_json["code"], "INVALID_PARAMS");

        // 正常 C ABI init + invoke 闭环
        let temp = tempfile::tempdir().expect("tempdir");
        let cfg = serde_json::json!({
            "data_dir": temp.path().join("c_data").to_string_lossy().to_string(),
            "cache_dir": temp.path().join("c_cache").to_string_lossy().to_string(),
        })
        .to_string();
        let c_cfg = CString::new(cfg).expect("cstring");
        // SAFETY: c_cfg 为有效 NUL 结尾 CString。
        let init_ptr = unsafe { mini_hbut_ohos_init_core(c_cfg.as_ptr()) };
        assert!(!init_ptr.is_null());
        // SAFETY: 读取并释放返回字符串。
        let init_str = unsafe { CStr::from_ptr(init_ptr) }
            .to_str()
            .expect("utf8")
            .to_string();
        // SAFETY: 释放本 crate 分配的字符串。
        unsafe { mini_hbut_ohos_free_string(init_ptr) };
        let init_json: Value = serde_json::from_str(&init_str).expect("init json");
        assert_eq!(init_json["ok"], Value::Bool(true));

        let c_cmd = CString::new("get_session_health").expect("cmd cstring");
        // SAFETY: c_cmd 有效，args_json 允许为空指针。
        let resp_ptr = unsafe { mini_hbut_ohos_invoke_command(c_cmd.as_ptr(), std::ptr::null()) };
        assert!(!resp_ptr.is_null());
        // SAFETY: 读取并释放返回字符串。
        let resp_str = unsafe { CStr::from_ptr(resp_ptr) }
            .to_str()
            .expect("utf8")
            .to_string();
        // SAFETY: 释放本 crate 分配的字符串。
        unsafe { mini_hbut_ohos_free_string(resp_ptr) };
        let resp_json: Value = serde_json::from_str(&resp_str).expect("resp json");
        assert_eq!(resp_json["ok"], Value::Bool(true));

        reset_core();
    }
}
