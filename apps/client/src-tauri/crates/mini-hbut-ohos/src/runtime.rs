//! OHOS 全局共享 Tokio 异步运行时、活跃核心会话与非阻塞任务派发器（#1499）。

use std::panic::AssertUnwindSafe;
use std::path::PathBuf;
use std::sync::{Arc, OnceLock, RwLock};

use futures::FutureExt;
use mini_hbut_core::dispatch::CoreDispatcher;
use mini_hbut_core::identity::models::current_platform;
use mini_hbut_core::ports::{
    clear_custom_secret_store, set_custom_secret_store, CorePorts, HostBridge, SecretStore,
};
use mini_hbut_core::scheme_bridge::{InMemorySchemeBridge, SchemeRequest, SchemeResponse};
use serde::{Deserialize, Serialize};
use tokio::runtime::{Builder as RuntimeBuilder, Runtime};

use crate::host::{
    DynamicOhosHostBridge, DynamicOhosSecretStore, OhosHostBridgePlaceholder,
    OhosMemorySecretStore, OhosModuleHost, OhosRuntimePaths,
};
use crate::telemetry_queue;

/// OHOS 宿主初始化配置（支持 `snake_case` 与 `camelCase`，显式传入沙箱路径，零环境变量耦合）。
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct OhosInitConfig {
    #[serde(alias = "dataDir")]
    pub data_dir: String,
    #[serde(alias = "cacheDir")]
    pub cache_dir: String,
    #[serde(default, alias = "extraTrustedOrigins")]
    pub extra_trusted_origins: Vec<String>,
}

/// 初始化成功返回的结构化状态摘要。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OhosInitStatus {
    pub ready: bool,
    pub platform: &'static str,
    pub db_path: String,
    pub secret_store_persistent: bool,
    pub scheme_bridge_ready: bool,
    pub supported_commands: Vec<String>,
}

struct ActiveOhosCore {
    dispatcher: Arc<CoreDispatcher>,
    scheme_bridge: Arc<InMemorySchemeBridge>,
}

static SHARED_RUNTIME: OnceLock<Result<Runtime, String>> = OnceLock::new();
static ACTIVE_CORE: OnceLock<RwLock<Option<Arc<ActiveOhosCore>>>> = OnceLock::new();
static GLOBAL_SECRET_STORE: OnceLock<Arc<DynamicOhosSecretStore>> = OnceLock::new();
static GLOBAL_HOST_BRIDGE: OnceLock<Arc<DynamicOhosHostBridge>> = OnceLock::new();

pub(crate) fn runtime() -> Result<&'static Runtime, String> {
    match SHARED_RUNTIME.get_or_init(|| {
        let workers = std::thread::available_parallelism()
            .map(|n| n.get().clamp(4, 6))
            .unwrap_or(4);
        RuntimeBuilder::new_multi_thread()
            .worker_threads(workers)
            .enable_all()
            .thread_name("mini-hbut-ohos")
            .build()
            .map_err(|e| format!("创建 OHOS 异步运行时失败: {e}"))
    }) {
        Ok(rt) => Ok(rt),
        Err(err) => Err(err.clone()),
    }
}

fn core_slot() -> &'static RwLock<Option<Arc<ActiveOhosCore>>> {
    ACTIVE_CORE.get_or_init(|| RwLock::new(None))
}

fn global_secret_store() -> &'static Arc<DynamicOhosSecretStore> {
    GLOBAL_SECRET_STORE.get_or_init(|| {
        Arc::new(DynamicOhosSecretStore::new(Arc::new(
            OhosMemorySecretStore::new(),
        )))
    })
}

fn global_host_bridge() -> &'static Arc<DynamicOhosHostBridge> {
    GLOBAL_HOST_BRIDGE.get_or_init(|| {
        Arc::new(DynamicOhosHostBridge::new(Arc::new(
            OhosHostBridgePlaceholder,
        )))
    })
}

/// 动态注册或替换 OHOS 安全凭据后端（支持在 `init_core` 前或后热注册，立即对核心与底层凭据生效）。
pub fn register_secret_store(store: Arc<dyn SecretStore>) {
    let dynamic = global_secret_store();
    dynamic.replace(store);
    set_custom_secret_store(Arc::clone(dynamic) as Arc<dyn SecretStore>);
}

/// 恢复默认非持久化内存凭据存储并清除核心自定义存储（用于注销或测试隔离）。
pub fn clear_registered_secret_store() {
    global_secret_store().replace(Arc::new(OhosMemorySecretStore::new()));
    clear_custom_secret_store();
}

/// 查询当前 OHOS 活跃 `SecretStore` 是否已绑定真实跨实例持久化硬件后端（如 Asset Store Kit / HUKS）。
pub fn is_secret_store_persistent() -> bool {
    global_secret_store().is_persistent_backend()
}

/// 动态注册或替换 OHOS 原生宿主桥接（外链、通知、定时提醒、桌面卡片与事件派发）。
pub fn register_host_bridge(bridge: Arc<dyn HostBridge>) {
    global_host_bridge().replace(bridge);
}

/// 恢复默认未注册占位宿主桥接（用于注销或测试隔离）。
pub fn clear_registered_host_bridge() {
    global_host_bridge().replace(Arc::new(OhosHostBridgePlaceholder));
}

/// 使用指定 `SecretStore` 与 `HostBridge` 初始化 OHOS 核心与进程内内存态 Scheme 桥接。
pub fn init_core_with_ports(
    config: OhosInitConfig,
    secret_store: Option<Arc<dyn SecretStore>>,
    host_bridge: Option<Arc<dyn HostBridge>>,
) -> Result<OhosInitStatus, String> {
    let data_dir = config.data_dir.trim();
    let cache_dir = config.cache_dir.trim();
    if data_dir.is_empty() || cache_dir.is_empty() {
        return Err("data_dir 和 cache_dir 不能为空".to_string());
    }

    let _ = runtime()?;
    if let Some(store) = secret_store {
        register_secret_store(store);
    } else {
        // 确保底层 credential_store / identity 也通过 OHOS 动态委托层寻址，不误触桌面 OS keyring
        set_custom_secret_store(Arc::clone(global_secret_store()) as Arc<dyn SecretStore>);
    }
    if let Some(bridge) = host_bridge {
        register_host_bridge(bridge);
    }

    let data_path = PathBuf::from(data_dir);
    let cache_path = PathBuf::from(cache_dir);
    let ports = Arc::new(CorePorts::new(
        Arc::new(OhosRuntimePaths::new(data_path, cache_path.clone())),
        Arc::clone(global_secret_store()) as Arc<dyn SecretStore>,
        Arc::clone(global_host_bridge()) as Arc<dyn HostBridge>,
        Arc::new(OhosModuleHost::new(cache_path.join("more_modules"))),
    ));

    let dispatcher = Arc::new(CoreDispatcher::new(Arc::clone(&ports))?);
    let scheme_bridge = Arc::new(InMemorySchemeBridge::new(
        dispatcher.client_handle(),
        ports,
        config.extra_trusted_origins,
    ));
    dispatcher.set_bridge_session_token(scheme_bridge.bridge_token());

    let status = OhosInitStatus {
        ready: true,
        platform: current_platform(),
        db_path: dispatcher.context().db_path().to_string_lossy().to_string(),
        secret_store_persistent: dispatcher.context().ports().secrets.is_persistent_backend(),
        scheme_bridge_ready: true,
        supported_commands: CoreDispatcher::supported_commands()
            .iter()
            .map(|cmd| (*cmd).to_string())
            .collect(),
    };

    let mut slot = core_slot()
        .write()
        .map_err(|e| format!("更新 OHOS 核心分发器锁异常: {e}"))?;
    *slot = Some(Arc::new(ActiveOhosCore {
        dispatcher,
        scheme_bridge,
    }));
    Ok(status)
}

/// 使用自定义 `SecretStore` 初始化 OHOS 核心（兼容 Phase 1 签名）。
pub fn init_core_with_secret_store(
    config: OhosInitConfig,
    secret_store: Arc<dyn SecretStore>,
) -> Result<OhosInitStatus, String> {
    init_core_with_ports(config, Some(secret_store), None)
}

/// 初始化 OHOS 核心上下文与进程内内存态 Scheme 桥接（使用当前已注册宿主桥或默认安全回退）。
pub fn init_core(config: OhosInitConfig) -> Result<OhosInitStatus, String> {
    init_core_with_ports(config, None, None)
}

/// 重置全局核心分发器实例（主要用于测试隔离或宿主注销清理）。
pub fn reset_core() {
    // 必须先排空并释放后台统计单连接，避免清理临时数据库目录或切换沙箱时占用文件句柄
    telemetry_queue::release_connection();
    if let Ok(mut slot) = core_slot().write() {
        *slot = None;
    }
}

/// 重置全部核心与宿主回调注册状态（供完整注销或隔离单测清理）。
pub fn reset_all() {
    reset_core();
    clear_registered_secret_store();
    clear_registered_host_bridge();
}

/// 读取当前进程内内存态 Scheme Bridge 的随机高熵会话令牌（未初始化返回 `None`）。
pub fn get_bridge_session_token() -> Option<String> {
    core_slot().read().ok().and_then(|guard| {
        guard
            .as_ref()
            .map(|core| core.scheme_bridge.bridge_token().to_string())
    })
}

fn active_core() -> Result<Arc<ActiveOhosCore>, String> {
    let guard = core_slot().read().map_err(|err| {
        serde_json::json!({
            "ok": false,
            "code": "RUNTIME_ERROR",
            "error": format!("读取 OHOS 核心分发器锁失败: {err}")
        })
        .to_string()
    })?;
    guard.clone().ok_or_else(|| {
        serde_json::json!({
            "ok": false,
            "code": "NOT_INITIALIZED",
            "error": "OHOS 核心尚未初始化，请先调用 init_core"
        })
        .to_string()
    })
}

/// 尝试在调用线程以零跨线程排队快路径完成高频后台写入与纯内存只读查询（#1523）。
///
/// 覆盖命令：
/// - `push_runtime_log` / `usage_stats_record_event` / `usage_stats_end_session`：
///   就地完成严格参数校验并投递至独立的 `mini-hbut-ohos-bg` 单连接队列，调用侧立即确认；
/// - `bridge_session_token` / `ensure_http_bridge`：纯内存状态读取，无需占用 Tokio 业务池。
///
/// 返回 `Some(result_json)` 表示已完整结算（含 `NOT_INITIALIZED` / `INVALID_JSON_ARGS` / `INVALID_PARAMS`）；
/// 返回 `None` 表示需交由 Tokio 异步业务池正常执行。
pub fn try_invoke_command_fast(command: &str, args_json: &str) -> Option<String> {
    let is_fast_candidate = matches!(
        command,
        "push_runtime_log"
            | "usage_stats_record_event"
            | "usage_stats_end_session"
            | "bridge_session_token"
            | "ensure_http_bridge"
    );
    if !is_fast_candidate {
        return None;
    }
    let core = match active_core() {
        Ok(core) => core,
        Err(envelope) => return Some(envelope),
    };
    if let Some(handled) = telemetry_queue::try_handle_fast_write(
        command,
        args_json,
        core.dispatcher.context().db_path(),
    ) {
        return Some(handled);
    }
    match command {
        "bridge_session_token" => Some(
            serde_json::json!({
                "ok": true,
                "data": core.scheme_bridge.bridge_token()
            })
            .to_string(),
        ),
        "ensure_http_bridge" => Some(
            serde_json::json!({
                "ok": true,
                "data": {
                    "enabled": true,
                    "healthy": true,
                    "respawned": false,
                    "addr": "minihbut-app://localhost/bridge",
                    "status": "in-memory-scheme-bridge"
                }
            })
            .to_string(),
        ),
        _ => None,
    }
}

/// 异步分发核心命令（自带 `catch_unwind` panic 边界防护，永不向宿主传播未捕获异常）。
pub async fn invoke_command_async(command: String, args_json: String) -> String {
    if let Some(fast_json) = try_invoke_command_fast(&command, &args_json) {
        return fast_json;
    }

    let core = match active_core() {
        Ok(core) => core,
        Err(envelope) => return envelope,
    };

    // 读/改日志与使用统计或数据库热备前通过栅栏保证强因果一致与无锁冲突
    if telemetry_queue::needs_release_before(&command) {
        let _ = tokio::task::spawn_blocking(telemetry_queue::release_connection).await;
    } else if telemetry_queue::needs_flush_before(&command) {
        let _ = tokio::task::spawn_blocking(telemetry_queue::flush).await;
    }

    match AssertUnwindSafe(core.dispatcher.invoke_json(&command, &args_json))
        .catch_unwind()
        .await
    {
        Ok(json) => json,
        Err(_) => serde_json::json!({
            "ok": false,
            "code": "PANIC",
            "error": format!("命令 '{command}' 执行期间发生未捕获异常")
        })
        .to_string(),
    }
}

/// 非阻塞将核心命令投递到 Tokio 后台线程池，完成后回调 `on_complete(result_json)`（绝不阻塞调用线程）。
pub fn spawn_invoke_command<F>(command: String, args_json: String, on_complete: F)
where
    F: FnOnce(String) + Send + 'static,
{
    if let Some(fast_json) = try_invoke_command_fast(&command, &args_json) {
        on_complete(fast_json);
        return;
    }
    let rt = match runtime() {
        Ok(rt) => rt,
        Err(err) => {
            on_complete(
                serde_json::json!({
                    "ok": false,
                    "code": "RUNTIME_ERROR",
                    "error": err
                })
                .to_string(),
            );
            return;
        }
    };
    rt.spawn(async move {
        let output = invoke_command_async(command, args_json).await;
        on_complete(output);
    });
}

/// 同步兼容封装：经全局共享 Tokio 运行时执行核心命令（面向 C ABI 与同步调用方）。
pub fn invoke_command(command: &str, args_json: &str) -> String {
    if let Some(fast_json) = try_invoke_command_fast(command, args_json) {
        return fast_json;
    }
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
    rt.block_on(invoke_command_async(
        command.to_string(),
        args_json.to_string(),
    ))
}

/// 进程内内存态 Scheme/Bridge 原始字节级直通（供 `libohweb.so` 原生 IO 线程直接消费，省去 JSON 封装）。
pub async fn dispatch_scheme_request_raw_async(
    req: SchemeRequest,
) -> Result<SchemeResponse, String> {
    let core = active_core().map_err(|_| "OHOS 核心尚未初始化，请先调用 init_core".to_string())?;
    match AssertUnwindSafe(core.scheme_bridge.dispatch(req))
        .catch_unwind()
        .await
    {
        Ok(res) => res,
        Err(_) => Err("dispatch_scheme_request 执行期间发生未捕获异常".to_string()),
    }
}

/// 异步执行一次进程内内存态 Scheme/Bridge 请求转发（`tower::ServiceExt::oneshot`，零 TCP 端口）。
pub async fn dispatch_scheme_request_async(req_json: String) -> String {
    let core = match active_core() {
        Ok(core) => core,
        Err(envelope) => return envelope,
    };

    let req: SchemeRequest = match serde_json::from_str(&req_json) {
        Ok(parsed) => parsed,
        Err(err) => {
            return serde_json::json!({
                "ok": false,
                "code": "INVALID_JSON_ARGS",
                "error": format!("解析 SchemeRequest JSON 失败: {err}")
            })
            .to_string();
        }
    };

    match AssertUnwindSafe(core.scheme_bridge.dispatch(req))
        .catch_unwind()
        .await
    {
        Ok(Ok(resp)) => serde_json::json!({ "ok": true, "data": resp }).to_string(),
        Ok(Err(err)) => serde_json::json!({
            "ok": false,
            "code": "SCHEME_DISPATCH_ERROR",
            "error": err
        })
        .to_string(),
        Err(_) => serde_json::json!({
            "ok": false,
            "code": "PANIC",
            "error": "dispatch_scheme_request 执行期间发生未捕获异常"
        })
        .to_string(),
    }
}

/// 非阻塞将进程内 Scheme/Bridge 请求投递到 Tokio 后台线程池，完成后回调 `on_complete(result_json)`。
pub fn spawn_dispatch_scheme_request<F>(req_json: String, on_complete: F)
where
    F: FnOnce(String) + Send + 'static,
{
    let rt = match runtime() {
        Ok(rt) => rt,
        Err(err) => {
            on_complete(
                serde_json::json!({
                    "ok": false,
                    "code": "RUNTIME_ERROR",
                    "error": err
                })
                .to_string(),
            );
            return;
        }
    };
    rt.spawn(async move {
        let output = dispatch_scheme_request_async(req_json).await;
        on_complete(output);
    });
}

/// 同步兼容封装：执行一次进程内内存态 Scheme/Bridge 请求转发。
pub fn dispatch_scheme_request(req_json: &str) -> String {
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
    rt.block_on(dispatch_scheme_request_async(req_json.to_string()))
}

/// 异步执行一次 HarmonyOS `WorkSchedulerExtensionAbility` 后台静默巡检（直调核心命令，含 panic 防护）。
pub async fn run_background_silent_check_async(args_json: String) -> String {
    invoke_command_async("run_background_silent_check".to_string(), args_json).await
}

/// 同步兼容封装：执行一次后台静默巡检（面向无头单测与同步宿主调用）。
pub fn run_background_silent_check(args_json: &str) -> String {
    invoke_command("run_background_silent_check", args_json)
}
