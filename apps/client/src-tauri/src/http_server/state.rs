//! HTTP Bridge 共享状态（#1483：零 `tauri::AppHandle` 依赖）。

use jsonwebtoken::DecodingKey;
use std::sync::Arc;
use tokio::sync::RwLock;

use crate::http_client::HbutClient;
use crate::ports::CorePorts;

use super::auth::sanitize_extra_trusted_origins;
#[cfg(debug_assertions)]
use super::host::DebugBridgeHost;
use super::host::ModuleWindowHost;

/// Bridge 路由共享状态（完全脱离 Tauri，可在任意无头/非 Tauri 宿主中直接构造）。
#[derive(Clone)]
pub(crate) struct HttpState {
    pub(crate) client: Arc<RwLock<HbutClient>>,
    pub(crate) local_api_key: Option<DecodingKey>,
    pub(crate) bridge_token: Arc<str>,
    /// 本机 Agent 令牌（#698）：`/local/*` 只读端点族门禁；
    /// None 表示令牌文件初始化失败，端点一律拒绝（fail closed）。
    pub(crate) local_agent_token: Option<Arc<str>>,
    /// 平台无关的核心运行时边界（路径 / 密钥 / 宿主桥 / 模块缓存根目录）。
    pub(crate) ports: Arc<CorePorts>,
    /// 额外注入的安全宿主 Origin 白名单（例如纯血鸿蒙 `minihbut-app://localhost`）。
    /// 始终经过 [`sanitize_extra_trusted_origins`] 校验过滤，严禁注入非法/通配/高危来源。
    pub(crate) extra_trusted_origins: Arc<Vec<String>>,
    /// 可选桌面独立模块窗口打开器（无头/移动端/OHOS 宿主为 `None`）。
    pub(crate) module_window_host: Option<Arc<dyn ModuleWindowHost>>,
    /// 可选调试桥宿主（仅 debug 构建编入；非 Tauri 宿主为 `None` 时安全降级）。
    #[cfg(debug_assertions)]
    pub(crate) debug_host: Option<Arc<dyn DebugBridgeHost>>,
}

impl HttpState {
    /// 构造无 Tauri 依赖的共享状态（供非 Tauri 宿主与无 `AppHandle` 集成测试直接使用）。
    pub(crate) fn new(
        client: Arc<RwLock<HbutClient>>,
        local_api_key: Option<DecodingKey>,
        bridge_token: Arc<str>,
        local_agent_token: Option<Arc<str>>,
        ports: Arc<CorePorts>,
        extra_trusted_origins: Vec<String>,
    ) -> Self {
        Self {
            client,
            local_api_key,
            bridge_token,
            local_agent_token,
            ports,
            extra_trusted_origins: Arc::new(sanitize_extra_trusted_origins(&extra_trusted_origins)),
            module_window_host: None,
            #[cfg(debug_assertions)]
            debug_host: None,
        }
    }

    pub(crate) fn with_module_window_host(mut self, host: Arc<dyn ModuleWindowHost>) -> Self {
        self.module_window_host = Some(host);
        self
    }

    #[cfg(debug_assertions)]
    pub(crate) fn with_debug_host(mut self, host: Arc<dyn DebugBridgeHost>) -> Self {
        self.debug_host = Some(host);
        self
    }
}
