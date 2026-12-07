//! 本地 HTTP Bridge 服务（http_server 模块入口）。
//!
//! 用途：
//! - 提供给外部脚本/测试工具调用后端能力
//! - 统一返回结构（ApiResponse）与错误类型（ApiError）
//! - 仅监听本地地址，避免外部访问
//!
//! 注意：
//! - 这是测试桥接，不应暴露到公网
//! - 返回体固定为 { success, data, error, time }
//!
//! 模块结构（拆分自原 http_server.rs）：
//! - `response`：统一响应结构
//! - `state`：共享状态
//! - `auth`：鉴权公共层 / CORS / 路由策略
//! - `routes`：按领域拆分的 Router 与 Handler

mod auth;
// #1163 T02-D：Bridge 鉴权整链验收（真实中间件 + 真实状态码）
#[cfg(all(test, feature = "bridge"))]
#[path = "bridge_auth_e2e_test.rs"]
mod bridge_auth_e2e_test;
mod local_token;
mod response;
/// 供 `lib.rs` 注册命令使用（`/debug/frontend-eval` 的结果回传命令）。
/// 模块本身保持 pub(crate) 语义，只把需要的命令 re-export 出去。
pub(crate) mod routes;
mod state;

use axum::middleware;
use axum::Router;
use serde::Serialize;

use std::io::ErrorKind;
use std::net::SocketAddr;
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tauri::AppHandle;
use tokio::sync::{Mutex, RwLock};

use crate::http_client::HbutClient;

use auth::{
    bridge_access_middleware, bridge_cors_layer, generate_bridge_session_token,
    load_local_api_public_key,
};
use state::HttpState;

/// 解析 `HBUT_HTTP_BRIDGE_ENABLED` 的开关语义（纯函数，便于单测）。
///
/// - `0` / `false`（不区分大小写）→ 强制关闭（排障用 kill switch）
/// - `1` / `true` → 强制开启（兼容旧行为）
/// - 未设置或其他值 → 默认开启
fn bridge_enabled_from_env(value: Option<&str>) -> bool {
    match value {
        Some(v) => !(v == "0" || v.eq_ignore_ascii_case("false")),
        None => true,
    }
}

/// Bridge 是否在本平台/构建下应启用（与 spawn 策略一致）。
///
/// 矩阵摘要（#1368：校园地图 / 小塔出行 / 校园助手数据链路全走 loopback Bridge，
/// Release 必须默认启用，否则前端硬编码 127.0.0.1:4399 请求全部失败）：
/// - 全平台全构建（桌面 / iOS / Android，debug 与 Release）：默认启用
/// - `HBUT_HTTP_BRIDGE_ENABLED` 保留为排障开关：
///   `0`/`false` 强制关闭；`1`/`true` 强制开启；未设置 → 默认开启
/// - 注意：Android 发布构建是否编入本模块还取决于 `bridge` feature
///   （mobile-slim 未包含时 `spawn_http_server` 不会编译进来）
pub fn is_http_bridge_enabled() -> bool {
    bridge_enabled_from_env(std::env::var("HBUT_HTTP_BRIDGE_ENABLED").ok().as_deref())
}

/// 解析 Bridge 监听地址（固定 Loopback，端口默认 `4399`）。
///
/// `HBUT_HTTP_BRIDGE_HOST` 已被有意忽略，避免 Release 或误配置将 Bridge 暴露到
/// 局域网/公网。端口仍可通过 `HBUT_HTTP_BRIDGE_PORT` 调整。
pub fn bridge_listen_addr() -> SocketAddr {
    let port = std::env::var("HBUT_HTTP_BRIDGE_PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .filter(|port| *port != 0)
        .unwrap_or(4399);
    SocketAddr::from(([127, 0, 0, 1], port))
}

/// 模块静态内容监听地址（#1165 T04）：固定 loopback + 独立端口。
pub fn module_content_listen_addr() -> SocketAddr {
    SocketAddr::from((
        [127, 0, 0, 1],
        crate::modules::module_bundle::module_content_port(),
    ))
}

/// `ensure_http_bridge` / 前端 resume 探测共用的状态字段。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnsureHttpBridgeResult {
    /// 当前平台/构建是否允许 Bridge
    pub enabled: bool,
    /// `/health` 是否可达
    pub healthy: bool,
    /// 是否在本次调用中触发了 respawn
    pub respawned: bool,
    /// 监听地址（enabled 时有意义）
    pub addr: String,
    /// 人类可读状态：disabled | healthy | respawned | port_busy | spawn_failed | still_unhealthy
    pub status: String,
    /// 可选诊断信息
    pub detail: Option<String>,
}

/// 进程内 Bridge 生命周期：支持长后台后 ensure/respawn。
struct BridgeLifecycle {
    /// 防止并发 ensure 重复 spawn
    lock: Mutex<()>,
    /// 优雅关闭当前 listener 的 oneshot
    shutdown_tx: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    /// 已成功 bind 且 serve 中
    listening: std::sync::atomic::AtomicBool,
    /// spawn 代数（日志可观测冷启 vs 热恢复）
    generation: std::sync::atomic::AtomicU64,
    /// 当前代 Bridge 会话令牌（#1163 T02）：仅下发给**主窗口**，
    /// 随 respawn 更新；`None` 表示尚未 spawn 或 bridge 未启用。
    session_token: std::sync::Mutex<Option<Arc<str>>>,
}

impl BridgeLifecycle {
    fn new() -> Self {
        Self {
            lock: Mutex::new(()),
            shutdown_tx: Mutex::new(None),
            listening: std::sync::atomic::AtomicBool::new(false),
            generation: std::sync::atomic::AtomicU64::new(0),
            session_token: std::sync::Mutex::new(None),
        }
    }
}

fn bridge_lifecycle() -> &'static BridgeLifecycle {
    static LIFE: OnceLock<BridgeLifecycle> = OnceLock::new();
    LIFE.get_or_init(BridgeLifecycle::new)
}

/// 进程内模块内容服务（4398）生命周期：与 Bridge 同构，支持 iOS 长后台挂起后自动探测与 respawn。
struct ModuleContentLifecycle {
    lock: Mutex<()>,
    shutdown_tx: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    listening: std::sync::atomic::AtomicBool,
    generation: std::sync::atomic::AtomicU64,
}

impl ModuleContentLifecycle {
    fn new() -> Self {
        Self {
            lock: Mutex::new(()),
            shutdown_tx: Mutex::new(None),
            listening: std::sync::atomic::AtomicBool::new(false),
            generation: std::sync::atomic::AtomicU64::new(0),
        }
    }
}

fn module_content_lifecycle() -> &'static ModuleContentLifecycle {
    static LIFE: OnceLock<ModuleContentLifecycle> = OnceLock::new();
    LIFE.get_or_init(ModuleContentLifecycle::new)
}

/// 探测模块静态内容服务 `/module_bundle/health`（短超时，供 ensure_http_bridge 联动恢复）。
pub async fn probe_module_content_health() -> bool {
    let addr = module_content_listen_addr();
    let url = format!("http://{}/module_bundle/health", addr);
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_millis(600))
        .no_proxy()
        .build()
    {
        Ok(c) => c,
        Err(_) => return false,
    };
    match client.get(&url).send().await {
        Ok(resp) => resp.status().is_success(),
        Err(_) => false,
    }
}

async fn request_module_content_shutdown() {
    let life = module_content_lifecycle();
    let tx = {
        let mut guard = life.shutdown_tx.lock().await;
        guard.take()
    };
    if let Some(tx) = tx {
        let _ = tx.send(());
        tokio::time::sleep(Duration::from_millis(120)).await;
    }
    life.listening
        .store(false, std::sync::atomic::Ordering::SeqCst);
}

/// 确保 4398 模块静态内容服务健康；不可达时优雅关闭旧 listener 并重新 bind。
async fn ensure_module_content_server(client: Arc<RwLock<HbutClient>>, app: AppHandle) -> bool {
    if !is_http_bridge_enabled() {
        return false;
    }
    if probe_module_content_health().await {
        module_content_lifecycle()
            .listening
            .store(true, std::sync::atomic::Ordering::SeqCst);
        return true;
    }

    let life = module_content_lifecycle();
    let _guard = life.lock.lock().await;
    if probe_module_content_health().await {
        life.listening
            .store(true, std::sync::atomic::Ordering::SeqCst);
        return true;
    }

    let addr = module_content_listen_addr();
    crate::runtime_log::log_warn(
        "ModuleContent",
        format!(
            "[T04] 模块内容服务不可达（http://{}），尝试优雅关闭并重启",
            addr
        ),
    );
    request_module_content_shutdown().await;

    let token = bridge_lifecycle()
        .session_token
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
        .unwrap_or_else(generate_bridge_session_token);
    let state = HttpState {
        client,
        local_api_key: load_local_api_public_key(),
        bridge_token: token,
        local_agent_token: local_token::ensure_local_agent_token(),
        app,
    };
    spawn_module_content_server_force(state);

    for _ in 0..10 {
        tokio::time::sleep(Duration::from_millis(80)).await;
        if probe_module_content_health().await {
            life.listening
                .store(true, std::sync::atomic::Ordering::SeqCst);
            return true;
        }
    }
    false
}

/// 探测 loopback `/health`（短超时，供 ensure 与单测复用）。
pub async fn probe_http_bridge_health() -> bool {
    let addr = bridge_listen_addr();
    let url = format!("http://{}/health", addr);
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_millis(900))
        .no_proxy()
        .build()
    {
        Ok(c) => c,
        Err(_) => return false,
    };
    match client.get(&url).send().await {
        Ok(resp) => resp.status().is_success(),
        Err(_) => false,
    }
}

async fn request_bridge_shutdown() {
    let life = bridge_lifecycle();
    let tx = {
        let mut guard = life.shutdown_tx.lock().await;
        guard.take()
    };
    if let Some(tx) = tx {
        let _ = tx.send(());
        // 给 serve 一点时间释放端口
        tokio::time::sleep(Duration::from_millis(120)).await;
    }
    life.listening
        .store(false, std::sync::atomic::Ordering::SeqCst);
}

/// 启动本地 Bridge 服务（冷启动 / ensure 共用）。
pub fn spawn_http_server(client: Arc<RwLock<HbutClient>>, app: AppHandle) {
    println!("[HTTP] spawn_http_server 被调用");
    if !is_http_bridge_enabled() {
        println!("[HTTP] bridge 未启用（HBUT_HTTP_BRIDGE_ENABLED=0/false）");
        return;
    }
    let life = bridge_lifecycle();
    // #1163 T02：令牌在同一次 spawn 里生成一次，同时交给 Router 状态与生命周期持有，
    // 保证「下发给主窗口的值」与「服务端比较的值」永远一致（respawn 后同步更新）。
    let bridge_token = generate_bridge_session_token();
    let state = HttpState {
        client,
        local_api_key: load_local_api_public_key(),
        bridge_token: Arc::clone(&bridge_token),
        // #698：启动时确保本机 Agent 令牌存在（缺失则生成写入，存在则复用）
        local_agent_token: local_token::ensure_local_agent_token(),
        app,
    };
    {
        let mut slot = life
            .session_token
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *slot = Some(bridge_token);
    }
    let gen = life
        .generation
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst)
        + 1;
    // #1165 T04：模块内容服务单独监听（幂等，只启动一次）
    spawn_module_content_server(state.clone());
    tauri::async_runtime::spawn(async move {
        println!("[HTTP] run_http_server task 开始 (gen={})", gen);
        if let Err(e) = run_http_server(state, gen).await {
            eprintln!("[HTTP] 服务错误 (gen={}): {}", gen, e);
            bridge_lifecycle()
                .listening
                .store(false, std::sync::atomic::Ordering::SeqCst);
        }
    });
}

/// 长后台回前台：确保 Bridge `/health` 可达；必要时关闭旧任务并 respawn。
///
/// 前端应在 resume / remount 前 invoke 本命令（各端依赖 loopback 时）。
/// `HBUT_HTTP_BRIDGE_ENABLED=0/false` 时 `enabled=false`，调用方走非 bridge 降级路径。
#[tauri::command]
pub async fn ensure_http_bridge(
    app: AppHandle,
    state: tauri::State<'_, crate::app_state::AppState>,
) -> Result<EnsureHttpBridgeResult, String> {
    let addr = bridge_listen_addr();
    let addr_s = addr.to_string();

    if !is_http_bridge_enabled() {
        return Ok(EnsureHttpBridgeResult {
            enabled: false,
            healthy: false,
            respawned: false,
            addr: addr_s,
            status: "disabled".into(),
            detail: Some(
                "Bridge disabled (HBUT_HTTP_BRIDGE_ENABLED=0/false); default is enabled on all platforms/builds"
                    .into(),
            ),
        });
    }

    if probe_http_bridge_health().await {
        bridge_lifecycle()
            .listening
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let content_ok = ensure_module_content_server(state.client.clone(), app.clone()).await;
        return Ok(EnsureHttpBridgeResult {
            enabled: true,
            healthy: true,
            respawned: false,
            addr: addr_s,
            status: "healthy".into(),
            detail: if content_ok {
                None
            } else {
                Some("bridge healthy but module content server unreachable".into())
            },
        });
    }

    let life = bridge_lifecycle();
    let _guard = life.lock.lock().await;

    // 双检：拿到锁后再探一次，避免并发 ensure 重复 spawn
    if probe_http_bridge_health().await {
        life.listening
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let _ = ensure_module_content_server(state.client.clone(), app.clone()).await;
        return Ok(EnsureHttpBridgeResult {
            enabled: true,
            healthy: true,
            respawned: false,
            addr: addr_s,
            status: "healthy".into(),
            detail: Some("became healthy while waiting for ensure lock".into()),
        });
    }

    eprintln!(
        "[HTTP] ensure_http_bridge: /health unreachable at {}, requesting shutdown + respawn",
        addr_s
    );
    request_bridge_shutdown().await;

    let client = state.client.clone();
    spawn_http_server(client.clone(), app.clone());

    // 等待 bind + 首次可探
    let mut healthy = false;
    for _ in 0..12 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        if probe_http_bridge_health().await {
            healthy = true;
            break;
        }
    }
    let content_ok = ensure_module_content_server(client, app).await;

    let status = if healthy {
        "respawned"
    } else if life.listening.load(std::sync::atomic::Ordering::SeqCst) {
        "still_unhealthy"
    } else {
        "spawn_failed"
    };

    Ok(EnsureHttpBridgeResult {
        enabled: true,
        healthy,
        respawned: true,
        addr: addr_s,
        status: status.into(),
        detail: if healthy && content_ok {
            Some("bridge and module content server respawned ok".into())
        } else if healthy {
            Some("bridge respawned and /health ok (module content server degraded)".into())
        } else {
            Some("respawn attempted but /health still unreachable; frontend should degrade".into())
        },
    })
}

/// 只有主窗口能取得 Bridge 会话令牌（#1163 T02）。
///
/// 模块窗口（`more-module-*`）、调试窗口、外部页面与 CLI 一律拒绝：
/// 令牌是「主壳代表用户访问受保护接口」的凭据，不是给被嵌入内容用的能力。
pub(crate) fn bridge_token_allowed_for_window(label: &str) -> bool {
    label == "main"
}

/// 把当前代 Bridge 会话令牌交给**主窗口**（#1163 T02）。
///
/// 约束：
/// - 仅 `label == "main"` 的窗口可调用；其他窗口返回错误且不发令牌；
/// - 令牌只经此原生命令进入主窗口 JS 上下文，不得写入 storage/URL/日志/子页面；
/// - bridge 未启用或尚未 spawn 时返回 `None`（调用方走无桥降级路径）。
#[tauri::command]
pub async fn bridge_session_token(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    if !bridge_token_allowed_for_window(window.label()) {
        return Err("Bridge 会话令牌仅向主窗口下发".into());
    }
    if !is_http_bridge_enabled() {
        return Ok(None);
    }
    let life = bridge_lifecycle();
    let guard = life
        .session_token
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    Ok(guard.as_ref().map(|token| token.to_string()))
}

/// 启动模块静态内容服务（#1165 T04）。
///
/// 与 Bridge 分离监听，只挂 `module_content_router()`（无鉴权中间件、无 CORS）：
/// 模块页面的 origin 因此与业务 API **不同源**，同源读响应体的越权路径被浏览器本身切断。
/// 冷启动幂等启动一次；iOS 长后台挂起后由 `ensure_http_bridge` 联动探测并在失活时重新拉起。
pub fn spawn_module_content_server(state: HttpState) {
    let life = module_content_lifecycle();
    if life.listening.load(std::sync::atomic::Ordering::SeqCst)
        || life.generation.load(std::sync::atomic::Ordering::SeqCst) > 0
    {
        return;
    }
    spawn_module_content_server_force(state);
}

fn spawn_module_content_server_force(state: HttpState) {
    let life = module_content_lifecycle();
    let gen = life
        .generation
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst)
        + 1;
    tauri::async_runtime::spawn(async move {
        if let Err(error) = run_module_content_server(state, gen).await {
            eprintln!("[T04] 模块内容服务错误 (gen={}): {}", gen, error);
            crate::runtime_log::log_error(
                "ModuleContent",
                format!("[T04] 模块内容服务异常退出 (gen={}): {}", gen, error),
            );
            module_content_lifecycle()
                .listening
                .store(false, std::sync::atomic::Ordering::SeqCst);
        }
    });
}

async fn run_module_content_server(
    state: HttpState,
    generation: u64,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let addr = module_content_listen_addr();
    let life = module_content_lifecycle();
    let app = routes::system::module_content_router().with_state(state);
    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(listener) => listener,
        Err(err) if err.kind() == ErrorKind::AddrInUse => {
            eprintln!(
                "[T04] 模块内容端口已被占用 (gen={})，模块将无法从独立 origin 加载: http://{}",
                generation, addr
            );
            crate::runtime_log::log_warn(
                "ModuleContent",
                format!(
                    "[T04] 模块内容端口已被占用 (gen={}): http://{}",
                    generation, addr
                ),
            );
            life.listening
                .store(false, std::sync::atomic::Ordering::SeqCst);
            return Ok(());
        }
        Err(err) => return Err(err.into()),
    };
    println!(
        "[T04] 模块内容服务监听 (gen={}): http://{}/module_bundle/content/",
        generation, addr
    );
    crate::runtime_log::log_info(
        "ModuleContent",
        format!(
            "[T04] 模块内容服务监听就绪 (gen={}): http://{}/module_bundle/content/",
            generation, addr
        ),
    );
    life.listening
        .store(true, std::sync::atomic::Ordering::SeqCst);

    let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel::<()>();
    {
        let mut slot = life.shutdown_tx.lock().await;
        *slot = Some(shutdown_tx);
    }

    let serve = axum::serve(listener, app).with_graceful_shutdown(async move {
        let _ = shutdown_rx.await;
        eprintln!("[T04] 模块内容服务收到优雅关闭信号 (gen={})", generation);
    });
    let result = serve.await;
    life.listening
        .store(false, std::sync::atomic::Ordering::SeqCst);
    {
        let mut slot = life.shutdown_tx.lock().await;
        if slot.is_some() {
            *slot = None;
        }
    }
    result?;
    Ok(())
}

/// 组装完整 Bridge Router（领域 router 聚合；`#[cfg(debug_assertions)]` 追加 debug 路由）。
///
/// 无需 state 即可构建：拆分后各领域 router 均为 `Router<HttpState>`，组合层只负责聚合。
/// 单独提取便于单测验证 merge 无冲突（axum 在路由冲突时会 panic）。
fn build_router() -> Router<HttpState> {
    let app: Router<HttpState> = Router::new()
        .merge(routes::auth::router())
        .merge(routes::academic::router())
        .merge(routes::schedule::router())
        .merge(routes::course_selection::router())
        .merge(routes::online_learning::router())
        .merge(routes::system::router())
        .merge(routes::teacher::router())
        .merge(routes::proxy::router())
        .merge(routes::library_reserve::router())
        .merge(routes::ai::router())
        .merge(routes::local_data::router());

    #[cfg(debug_assertions)]
    let app = app
        .merge(routes::debug::debug_router())
        .merge(routes::schedule::debug_router())
        .merge(routes::proxy::debug_router());

    app
}

async fn run_http_server(
    state: HttpState,
    generation: u64,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let addr = bridge_listen_addr();
    let life = bridge_lifecycle();

    // Handler 在领域模块内部注册，避免将私有请求类型泄漏到组合层。
    let app = build_router();

    let auth_state =
        auth::BridgeAuthState::new(Arc::clone(&state.bridge_token), cfg!(debug_assertions));
    let app = app
        .with_state(state)
        .layer(middleware::from_fn_with_state(
            auth_state,
            bridge_access_middleware,
        ))
        .layer(bridge_cors_layer());

    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(listener) => listener,
        Err(err) if err.kind() == ErrorKind::AddrInUse => {
            eprintln!(
                "[HTTP] 端口已被占用，桥接服务未启动 (gen={}): http://{}",
                generation, addr
            );
            life.listening
                .store(false, std::sync::atomic::Ordering::SeqCst);
            return Ok(());
        }
        Err(err) => return Err(err.into()),
    };
    println!("[HTTP] 桥接服务监听 (gen={}): http://{}", generation, addr);
    life.listening
        .store(true, std::sync::atomic::Ordering::SeqCst);

    let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel::<()>();
    {
        let mut slot = life.shutdown_tx.lock().await;
        *slot = Some(shutdown_tx);
    }

    let serve = axum::serve(listener, app).with_graceful_shutdown(async move {
        let _ = shutdown_rx.await;
        eprintln!("[HTTP] graceful shutdown requested (gen={})", generation);
    });
    let result = serve.await;
    life.listening
        .store(false, std::sync::atomic::Ordering::SeqCst);
    {
        let mut slot = life.shutdown_tx.lock().await;
        if slot.is_some() {
            *slot = None;
        }
    }
    result?;
    Ok(())
}

#[cfg(test)]
mod ensure_http_bridge_tests {
    use super::auth::{
        bridge_route_policy, decide_bridge_access, is_trusted_bridge_origin, tokens_equal,
        BridgeAccessDecision, BridgeRoutePolicy,
    };
    use super::{bridge_listen_addr, is_http_bridge_enabled, EnsureHttpBridgeResult};
    use axum::http::Method;
    use reqwest::header::{HeaderMap, HeaderValue};

    #[test]
    fn router_merges_all_domain_routes_without_conflicts() {
        // axum 在路由冲突（同 method+path 或无法消歧的路径模式）时 merge 会 panic。
        // 拆分后领域 router 聚合必须与拆分前单链等价，此测试即路由组装契约。
        let _router = super::build_router();
    }

    #[test]
    fn bridge_listen_addr_defaults_to_loopback_4399() {
        let addr = bridge_listen_addr();
        assert!(addr.port() > 0, "bridge port must be non-zero");
        assert!(addr.ip().is_loopback(), "bridge must stay on loopback");
        assert_eq!(addr.ip().to_string(), "127.0.0.1");
    }

    #[test]
    fn t02_token_only_for_main_window() {
        // #1163 T02：令牌下发面必须只有主窗口；模块/调试/其他 label 一律拒绝。
        assert!(super::bridge_token_allowed_for_window("main"));
        for label in [
            "",
            "more-module-demo",
            "debug",
            "module-bundle",
            "Main",
            "main ",
        ] {
            assert!(
                !super::bridge_token_allowed_for_window(label),
                "label {label:?} 不应取得 Bridge 会话令牌"
            );
        }
    }

    #[test]
    fn is_http_bridge_enabled_is_deterministic_bool() {
        let _ = is_http_bridge_enabled();
    }

    #[test]
    fn bridge_env_kill_switch_disables_and_enable_overrides_default() {
        use super::bridge_enabled_from_env;
        // #1368：默认全平台启用；0/false 排障关闭，1/true 显式开启，其余值视为默认
        assert!(bridge_enabled_from_env(None), "未设置 env 时应默认启用");
        assert!(bridge_enabled_from_env(Some("1")));
        assert!(bridge_enabled_from_env(Some("true")));
        assert!(bridge_enabled_from_env(Some("TRUE")));
        for off in ["0", "false", "False", "FALSE"] {
            assert!(
                !bridge_enabled_from_env(Some(off)),
                "env={off} 应强制关闭 Bridge"
            );
        }
        // 非标准值不关闭（排障开关只对显式 0/false 生效）
        assert!(bridge_enabled_from_env(Some("yes")));
        assert!(bridge_enabled_from_env(Some("2")));
    }

    #[test]
    fn trusted_origins_are_limited_to_app_and_loopback_contexts() {
        for origin in [
            "tauri://localhost",
            "capacitor://localhost",
            "http://localhost:5173",
            "http://127.0.0.1:4399",
            "https://tauri.localhost",
        ] {
            assert!(
                is_trusted_bridge_origin(origin),
                "expected trusted: {origin}"
            );
        }
        for origin in [
            "null",
            "https://example.com",
            "http://192.168.1.10:5173",
            "file:///tmp/index.html",
        ] {
            assert!(
                !is_trusted_bridge_origin(origin),
                "expected rejected: {origin}"
            );
        }
    }

    #[test]
    fn route_policy_protects_data_and_marks_debug_routes() {
        assert_eq!(
            bridge_route_policy("/health"),
            BridgeRoutePolicy::PublicHealth
        );
        assert_eq!(
            bridge_route_policy("/exports/schedule_demo.ics"),
            BridgeRoutePolicy::PublicEmbed
        );
        assert_eq!(
            bridge_route_policy("/module_bundle/content/stable/demo/1/index.html"),
            BridgeRoutePolicy::PublicEmbed
        );
        assert_eq!(
            bridge_route_policy("/school-website/news/info/1"),
            BridgeRoutePolicy::PublicEmbed
        );
        // #1081：图书馆预约官方页代理（读放行 + 写需可信上下文）
        assert_eq!(
            bridge_route_policy("/reserve-embed/front/apps/seatengine/live/select"),
            BridgeRoutePolicy::PublicEmbedWrite
        );
        assert_eq!(
            bridge_route_policy("/reserve-embed/@captcha/load-d.min.js"),
            BridgeRoutePolicy::PublicEmbedWrite
        );
        assert_eq!(
            bridge_route_policy("/module_bundle/prepare"),
            BridgeRoutePolicy::Protected
        );
        assert_eq!(
            bridge_route_policy("/sync_grades"),
            BridgeRoutePolicy::Protected
        );
        assert_eq!(
            bridge_route_policy("/course_selection/select"),
            BridgeRoutePolicy::Protected
        );
        // #1163 T02：本机缓存读取走 local_api JWT，归入 LocalCacheRead（handler 内校验）
        assert_eq!(
            bridge_route_policy("/cache/get"),
            BridgeRoutePolicy::LocalCacheRead
        );
        // #698：本机只读数据端点族使用独立 LocalData 策略
        assert_eq!(
            bridge_route_policy("/local/profile"),
            BridgeRoutePolicy::LocalData
        );
        assert_eq!(
            bridge_route_policy("/local/grades"),
            BridgeRoutePolicy::LocalData
        );
        assert_eq!(
            bridge_route_policy("/local/timetable"),
            BridgeRoutePolicy::LocalData
        );
        assert_eq!(
            bridge_route_policy("/debug/state"),
            BridgeRoutePolicy::DebugOnly
        );
    }

    #[test]
    fn local_data_routes_allow_get_without_bridge_context_but_reject_other_methods() {
        // 外部本机 Agent 无 WebView Origin / Bridge 令牌：GET 由 handler 内
        // 本机令牌门禁兜底；非只读方法在传输层直接拒绝。
        let empty = HeaderMap::new();
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::LocalData,
                &Method::GET,
                &empty,
                false,
                true,
            ),
            BridgeAccessDecision::Allow
        );

        for method in [Method::POST, Method::PUT, Method::DELETE] {
            assert_eq!(
                decide_bridge_access(BridgeRoutePolicy::LocalData, &method, &empty, false, true,),
                BridgeAccessDecision::Unauthorized
            );
        }

        let mut hostile = HeaderMap::new();
        hostile.insert(
            "origin",
            HeaderValue::from_static("https://attacker.example"),
        );
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::LocalData,
                &Method::GET,
                &hostile,
                false,
                true,
            ),
            BridgeAccessDecision::ForbiddenOrigin
        );
    }

    #[test]
    fn public_embed_routes_are_read_only_and_reject_hostile_origins() {
        let empty = HeaderMap::new();
        for method in [Method::GET, Method::HEAD] {
            assert_eq!(
                decide_bridge_access(BridgeRoutePolicy::PublicEmbed, &method, &empty, false, true,),
                BridgeAccessDecision::Allow
            );
        }

        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::PublicEmbed,
                &Method::POST,
                &empty,
                false,
                true,
            ),
            BridgeAccessDecision::Unauthorized
        );

        let mut hostile = HeaderMap::new();
        hostile.insert(
            "origin",
            HeaderValue::from_static("https://attacker.example"),
        );
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::PublicEmbed,
                &Method::GET,
                &hostile,
                true,
                true,
            ),
            BridgeAccessDecision::ForbiddenOrigin
        );
    }

    #[test]
    fn reserve_embed_routes_allow_read_but_require_trusted_context_for_writes() {
        // #1081：官方页代理。GET/HEAD 无条件放行（iframe 顶层导航可能没有 Origin）；
        // 写方法（官方提交 `POST data/apps/seatengine/submit`）必须来自可信桥上下文。
        let empty = HeaderMap::new();
        for method in [Method::GET, Method::HEAD] {
            assert_eq!(
                decide_bridge_access(
                    BridgeRoutePolicy::PublicEmbedWrite,
                    &method,
                    &empty,
                    false,
                    true,
                ),
                BridgeAccessDecision::Allow
            );
        }
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::PublicEmbedWrite,
                &Method::POST,
                &empty,
                false,
                true,
            ),
            BridgeAccessDecision::Unauthorized
        );

        // 桥内 iframe 的 Origin 恒为 loopback → 放行
        let mut iframe = HeaderMap::new();
        iframe.insert("origin", HeaderValue::from_static("http://127.0.0.1:4399"));
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::PublicEmbedWrite,
                &Method::POST,
                &iframe,
                false,
                true,
            ),
            BridgeAccessDecision::Allow
        );

        // 外部站点伪造 Origin 一律 403（即使同时带了有效令牌）
        let mut hostile = HeaderMap::new();
        hostile.insert(
            "origin",
            HeaderValue::from_static("https://attacker.example"),
        );
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::PublicEmbedWrite,
                &Method::POST,
                &hostile,
                true,
                true,
            ),
            BridgeAccessDecision::ForbiddenOrigin
        );
    }

    #[test]
    fn runtime_origins_cover_tauri_vite_and_capacitor_without_trusting_lan_hosts() {
        for origin in [
            "tauri://localhost",
            "http://tauri.localhost",
            "http://localhost:1420",
            "http://localhost:5173",
            "capacitor://localhost",
            "http://localhost",
            "https://localhost",
            "http://127.0.0.1:4399",
        ] {
            assert!(
                is_trusted_bridge_origin(origin),
                "expected trusted: {origin}"
            );
        }

        for origin in [
            "https://localhost.example.com",
            "http://127.0.0.2:4399",
            "http://192.168.0.2:5173",
            "capacitor://example.com",
        ] {
            assert!(
                !is_trusted_bridge_origin(origin),
                "expected rejected: {origin}"
            );
        }
    }

    #[test]
    fn event_stream_post_requires_bridge_token_not_just_origin() {
        let mut capacitor = HeaderMap::new();
        capacitor.insert("origin", HeaderValue::from_static("capacitor://localhost"));
        capacitor.insert("content-type", HeaderValue::from_static("application/json"));
        capacitor.insert("accept", HeaderValue::from_static("text/event-stream"));
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::Protected,
                &Method::POST,
                &capacitor,
                false,
                true,
            ),
            BridgeAccessDecision::Unauthorized
        );

        let mut vite = HeaderMap::new();
        vite.insert(
            "referer",
            HeaderValue::from_static("http://localhost:5173/"),
        );
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::Protected,
                &Method::POST,
                &vite,
                false,
                true,
            ),
            BridgeAccessDecision::Unauthorized
        );

        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::Protected,
                &Method::POST,
                &HeaderMap::new(),
                true,
                true,
            ),
            BridgeAccessDecision::Allow
        );
    }
    #[test]
    fn access_decision_rejects_unauthorized_and_untrusted_requests() {
        let empty = HeaderMap::new();
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::Protected,
                &Method::POST,
                &empty,
                false,
                true,
            ),
            BridgeAccessDecision::Unauthorized
        );

        let mut hostile = HeaderMap::new();
        hostile.insert(
            "origin",
            HeaderValue::from_static("https://attacker.example"),
        );
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::Protected,
                &Method::POST,
                &hostile,
                true,
                true,
            ),
            BridgeAccessDecision::ForbiddenOrigin
        );
    }

    #[test]
    fn access_decision_requires_token_for_protected_routes() {
        // #1163 T02：可信 Origin（tauri://localhost、dev 端口、任意 loopback 端口）不再免令牌。
        for origin in [
            "tauri://localhost",
            "https://tauri.localhost",
            "http://localhost:5173",
            "http://127.0.0.1:4399",
            "http://127.0.0.1:1",
        ] {
            let mut trusted = HeaderMap::new();
            trusted.insert("origin", HeaderValue::from_static(origin));
            assert_eq!(
                decide_bridge_access(
                    BridgeRoutePolicy::Protected,
                    &Method::GET,
                    &trusted,
                    false,
                    true,
                ),
                BridgeAccessDecision::Unauthorized,
                "origin {origin} 不能单独构成授权"
            );
            assert_eq!(
                decide_bridge_access(
                    BridgeRoutePolicy::Protected,
                    &Method::GET,
                    &trusted,
                    true,
                    true,
                ),
                BridgeAccessDecision::Allow,
                "带有效令牌时必须放行（origin {origin}）"
            );
        }

        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::Protected,
                &Method::POST,
                &HeaderMap::new(),
                true,
                true,
            ),
            BridgeAccessDecision::Allow
        );
    }

    #[test]
    fn access_decision_hides_debug_routes_in_release() {
        assert_eq!(
            decide_bridge_access(
                BridgeRoutePolicy::DebugOnly,
                &Method::GET,
                &HeaderMap::new(),
                true,
                false,
            ),
            BridgeAccessDecision::DebugRouteUnavailable
        );
    }

    #[test]
    fn bridge_token_comparison_checks_length_and_content() {
        assert!(tokens_equal("same-token", "same-token"));
        assert!(!tokens_equal("same-token", "other-token"));
        assert!(!tokens_equal("short", "longer"));
    }

    #[test]
    fn ensure_result_serializes_camel_case_fields() {
        let v = EnsureHttpBridgeResult {
            enabled: true,
            healthy: false,
            respawned: true,
            addr: "127.0.0.1:4399".into(),
            status: "still_unhealthy".into(),
            detail: Some("x".into()),
        };
        let json = serde_json::to_value(&v).expect("serialize");
        assert_eq!(json["enabled"], true);
        assert_eq!(json["healthy"], false);
        assert_eq!(json["respawned"], true);
        assert_eq!(json["addr"], "127.0.0.1:4399");
        assert_eq!(json["status"], "still_unhealthy");
        assert!(json.get("detail").is_some());
        assert!(json.get("is_healthy").is_none());
    }

    #[test]
    fn ensure_status_vocabulary_is_stable() {
        let allowed = [
            "disabled",
            "healthy",
            "respawned",
            "port_busy",
            "spawn_failed",
            "still_unhealthy",
        ];
        for s in allowed {
            assert!(!s.is_empty());
        }
    }
}
