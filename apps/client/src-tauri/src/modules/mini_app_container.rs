//! 湖工游乐场受控容器（#1536 基础，#1545 移动端全屏与登录闭环重构）。
//!
//! 安全模型与架构：
//! 1. 容器绝不注入 Tauri API（`__TAURI__` / `invoke`），也不在 `capabilities` 白名单中。
//! 2. 容器网页作为标准同源 HTTPS 页面直接访问 BFF（`/auth/*`、`/api/game-platform/*`），
//!    会话 Cookie 由平台原生 Cookie 存储管理（iOS WKWebsiteDataStore / Android CookieManager /
//!    桌面 WebView2 profile），彻底避免跨上下文 Cookie 拷贝失败与自定义 JS 桥超时。
//! 3. 顶层导航仅放行两个精确 HTTPS origin：游乐场域名与身份服务 `mini.hbut.site`；
//!    `minihbut://` 深链被拦截后转发主窗口弹出原生确认卡。
//! 4. 移动端（iOS / Android）容器由原生代码挂在主窗口顶层 View 上（全屏铺满、右上角液态玻璃胶囊、
//!    左缘侧滑 / 返回键）；桌面保持 `1180×780` 独立窗口。
//! 5. 授权闭环：容器跳授权页（带 `MiniHBUT-AppCenter/1.0` UA，服务端自动拉起深链）→ 拦截
//!    `minihbut://school-login` → 移动端隐藏容器避免遮挡主 App 确认卡 → 主 App 确认/拒绝/关闭时
//!    通过 `mini_app_school_login_feedback` 通知容器立即轮询 → 容器授权页自己携带 Cookie 跳
//!    `/auth/callback` 写入 HttpOnly Cookie 并进入总面板。

#[path = "mini_app_container_android.rs"]
pub mod android;
#[path = "mini_app_container_ios.rs"]
pub mod ios;

use serde::{Deserialize, Serialize};
use serde_json::json;
#[cfg(test)]
use serde_json::Value;
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Listener, Manager, WebviewWindow};
#[cfg(not(mobile))]
use tauri::{WebviewUrl, WebviewWindowBuilder};
use url::Url;

use super::app_center_window::extract_school_login_deeplink;
#[cfg(not(mobile))]
use super::app_center_window::APP_CENTER_CONTAINER_UA_TOKEN;

pub const MINI_APP_CONTAINER_WINDOW_LABEL: &str = "mini-app-playground";
#[cfg(windows)]
const WARM_RUNTIME: &str = "playground-blank-runtime";
#[cfg(windows)]
static WARM_EPOCH: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
#[cfg(not(mobile))]
static LIFECYCLE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
pub const PLAYGROUND_APP_ID: &str = "mini-hbut-playground";
pub const PLAYGROUND_DISPLAY_NAME: &str = "湖工游乐场";
pub const PLAYGROUND_ORIGIN: &str = "https://playground.xn--vhq74jc2fzpchter27a.com";
pub const AUTH_ISSUER_ORIGIN: &str = "https://mini.hbut.site";
pub const APP_CENTER_SCHOOL_LOGIN_EVENT: &str = "app-center://school-login-request";
pub const MINI_APP_DEEP_LINK_EVENT: &str = "mini-app://deep-link";
pub const MINI_APP_AUTH_FEEDBACK_EVENT: &str = "mini-app://school-login-feedback";

const ALLOWED_ORIGINS: [&str; 2] = [PLAYGROUND_ORIGIN, AUTH_ISSUER_ORIGIN];

#[cfg(any(windows, target_os = "linux"))]
fn container_profile(root: std::path::PathBuf, student: &str) -> std::path::PathBuf {
    root.join("mini-app-playground-profile").join(
        super::app_center_window::compute_student_profile_hash(student),
    )
}

#[cfg(all(test, any(windows, target_os = "linux")))]
#[test]
fn different_accounts_never_reuse_the_same_profile() {
    let path = |sid| container_profile("fixture".into(), sid);
    assert_ne!(path("0000000001"), path("0000000002"));
    assert_eq!(path("0000000001"), path("0000000001"));
    assert!(!path("0000000001").to_string_lossy().contains("0000000001"));
}

/// Windows 最后一个 WebView 关闭后再创建环境有明显延迟。只保留无权限的空白页，
/// 不预取任何远端页面、身份或数据。实际容器仍需从已审核目录发起并重新检查会话。
#[cfg(windows)]
pub(crate) fn warm_windows_runtime(app: AppHandle) {
    use std::sync::atomic::{AtomicBool, Ordering};
    static BUILDING: AtomicBool = AtomicBool::new(false);
    let generation = WARM_EPOCH.load(Ordering::Acquire);
    if app.get_webview_window(WARM_RUNTIME).is_some() || BUILDING.swap(true, Ordering::AcqRel) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let owner = tokio::task::spawn_blocking(|| {
            crate::db::repositories::latest_student_identity(crate::DB_FILENAME)
        })
        .await
        .ok()
        .and_then(Result::ok)
        .flatten();
        let guard = LIFECYCLE.lock().await;
        let result = (|| {
            if generation != WARM_EPOCH.load(Ordering::Acquire) {
                return None;
            }
            let main = app.get_webview_window("main")?;
            let profile = container_profile(app.path().app_data_dir().ok()?, owner.as_deref()?);
            let blank = Url::parse("about:blank").ok()?;
            WebviewWindowBuilder::new(&app, WARM_RUNTIME, WebviewUrl::External(blank))
                .title("Mini-HBUT")
                .visible(false)
                .focused(false)
                .skip_taskbar(true)
                .parent(&main)
                .ok()?
                .data_directory(profile)
                .on_navigation(|url| url.as_str() == "about:blank")
                .build()
                .ok()
        })();
        BUILDING.store(false, Ordering::Release);
        drop(guard);
        if let Some(blank) = result {
            // 限制空闲资源占用。销毁旧对象，绝不根据标签误关后续创建的实例。
            tokio::time::sleep(Duration::from_secs(300)).await;
            let _guard = LIFECYCLE.lock().await;
            if generation == WARM_EPOCH.load(Ordering::Acquire) {
                let _ = blank.destroy();
            }
        }
    });
}

/// 容器内只设置顶栏避让标记，绝不暴露任何 JS 原生接口或 Tauri IPC。
pub fn build_container_marker_script() -> String {
    format!(
        "(() => {{ try {{ if (location.origin === {origin}) document.documentElement.dataset.miniappContainer = '1'; }} catch (_) {{}} }})();",
        origin = serde_json::to_string(PLAYGROUND_ORIGIN).unwrap_or_default()
    )
}

/// 唤醒容器授权页立即轮询（授权页脚本监听了 `minihbut:poll-now` / `visibilitychange` / `focus`）。
const POLL_WAKEUP_SCRIPT: &str = "window.dispatchEvent(new Event('minihbut:poll-now'));document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'));";

/// 授权成功后的纯 JS 过渡遮罩：通过原生 eval 注入，不依赖页面 CSP 放行内联脚本。
///
/// 只在授权页、回调页或游乐场未登录展示态出现，并内置 URL 变化、登录态变化与 8 秒超时保护，
/// 确保遮罩绝不会长期盖住已经加载好的页面。
const AUTH_TRANSITION_OVERLAY_SCRIPT: &str = r##"
(function () {
  try {
    var PLAYGROUND_ORIGIN = 'https://playground.xn--vhq74jc2fzpchter27a.com';
    var OVERLAY_ID = 'mhbut-auth-transition';
    var existing = document.getElementById(OVERLAY_ID);
    if (existing) {
      if (typeof window.__mhbutAuthTransitionReset === 'function') {
        window.__mhbutAuthTransitionReset();
      }
      return;
    }

    var search = String(location.search || '');
    var hash = String(location.hash || '');
    var urlTail = search + hash;
    var deniedPattern = /(?:[?&#])auth=(?:denied|deny|cancelled|canceled|closed|error)(?:[&#]|$)/i;
    if (deniedPattern.test(urlTail)) return;

    var isPlaygroundOrigin = location.origin === PLAYGROUND_ORIGIN;
    var loginNode = document.getElementById('login');
    function isLoginHidden(node) {
      if (!node) return false;
      if (node.hidden === true) return true;
      if (node.classList && node.classList.contains('hidden')) return true;
      try {
        var computed = window.getComputedStyle(node);
        return !!computed && (computed.display === 'none' || computed.visibility === 'hidden');
      } catch (_) {
        return false;
      }
    }

    var loginVisible = !!loginNode && !isLoginHidden(loginNode);
    var isContainerUrl = urlTail.indexOf('container=miniapp') !== -1;
    var hasAuthCallbackInUrl =
      location.pathname === '/auth/callback' ||
      /(?:[?&#])(?:auth|code|state)=/.test(urlTail) ||
      hash.indexOf('/auth/') !== -1;
    var showNotLoggedInPlayground =
      isPlaygroundOrigin && loginVisible && (isContainerUrl || hasAuthCallbackInUrl);
    var shouldShow =
      !isPlaygroundOrigin ||
      location.pathname === '/auth/callback' ||
      showNotLoggedInPlayground;
    if (!shouldShow) return;
    if (isPlaygroundOrigin && location.pathname !== '/auth/callback' && loginNode && isLoginHidden(loginNode)) {
      return;
    }

    var mount = document.body || document.documentElement;
    if (!mount) return;

    var overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.setAttribute('role', 'status');
    overlay.setAttribute('aria-live', 'polite');
    overlay.style.position = 'fixed';
    overlay.style.inset = '0';
    overlay.style.zIndex = '2147483647';
    overlay.style.display = 'flex';
    overlay.style.alignItems = 'center';
    overlay.style.justifyContent = 'center';
    overlay.style.padding = '24px';
    overlay.style.boxSizing = 'border-box';
    overlay.style.background =
      'radial-gradient(circle at 20% 20%, rgba(72,160,120,0.28), rgba(8,18,16,0.78) 58%, rgba(4,10,9,0.94)), linear-gradient(145deg, rgba(10,24,20,0.84), rgba(4,10,9,0.94))';
    overlay.style.backdropFilter = 'blur(18px)';
    overlay.style.webkitBackdropFilter = 'blur(18px)';
    overlay.style.opacity = '0';
    overlay.style.transition = 'opacity 180ms ease-out';

    var card = document.createElement('div');
    card.style.width = 'min(320px, 86vw)';
    card.style.padding = '28px 24px';
    card.style.borderRadius = '24px';
    card.style.boxSizing = 'border-box';
    card.style.textAlign = 'center';
    card.style.background = 'linear-gradient(145deg, rgba(255,255,255,0.16), rgba(255,255,255,0.06))';
    card.style.border = '1px solid rgba(255,255,255,0.22)';
    card.style.boxShadow = '0 24px 64px rgba(0,0,0,0.32), inset 0 1px 0 rgba(255,255,255,0.18)';
    card.style.backdropFilter = 'blur(22px)';
    card.style.webkitBackdropFilter = 'blur(22px)';
    card.style.color = '#f8faf9';
    card.style.fontFamily = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif';

    var spinner = document.createElement('div');
    spinner.style.width = '48px';
    spinner.style.height = '48px';
    spinner.style.margin = '0 auto 18px';
    spinner.style.boxSizing = 'border-box';
    spinner.style.borderRadius = '50%';
    spinner.style.border = '3px solid rgba(255,255,255,0.18)';
    spinner.style.borderTopColor = '#7ce2b0';
    spinner.style.borderRightColor = 'rgba(124,226,176,0.55)';
    spinner.style.willChange = 'transform';
    if (typeof spinner.animate === 'function') {
      try {
        spinner.animate(
          [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
          { duration: 820, iterations: Infinity, easing: 'linear' }
        );
      } catch (_) {}
    }

    var title = document.createElement('div');
    title.style.fontSize = '18px';
    title.style.fontWeight = '600';
    title.style.lineHeight = '1.4';
    title.style.letterSpacing = '0.01em';
    title.textContent = isPlaygroundOrigin ? '授权成功，正在登录' : '授权成功，正在返回游乐场';

    var subtitle = document.createElement('div');
    subtitle.style.marginTop = '8px';
    subtitle.style.fontSize = '13px';
    subtitle.style.lineHeight = '1.6';
    subtitle.style.color = 'rgba(248,250,249,0.76)';
    subtitle.textContent = '正在同步校园身份与游戏数据…';

    card.appendChild(spinner);
    card.appendChild(title);
    card.appendChild(subtitle);
    overlay.appendChild(card);
    mount.appendChild(overlay);

    var removed = false;
    var timeoutId = 0;
    var intervalId = 0;
    var observer = null;
    var startUrl = String(location.href || '');

    function isLoggedInPlaygroundHome() {
      if (location.origin !== PLAYGROUND_ORIGIN) return false;
      if (location.pathname !== '/' && location.pathname !== '') return false;
      var login = document.getElementById('login');
      return !!login && isLoginHidden(login);
    }

    function cleanup() {
      if (removed) return;
      removed = true;
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = 0;
      }
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = 0;
      }
      if (observer) {
        try {
          observer.disconnect();
        } catch (_) {}
        observer = null;
      }
      window.removeEventListener('hashchange', check);
      window.removeEventListener('popstate', check);
      document.removeEventListener('visibilitychange', check);
      try {
        if (typeof overlay.remove === 'function') {
          overlay.remove();
        } else if (overlay.parentNode) {
          overlay.parentNode.removeChild(overlay);
        }
      } catch (_) {
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      }
      try {
        delete window.__mhbutAuthTransitionReset;
      } catch (_) {
        window.__mhbutAuthTransitionReset = undefined;
      }
    }

    function check() {
      if (removed) return;
      if (isLoggedInPlaygroundHome()) {
        cleanup();
        return;
      }
      // 一旦页面从授权/回调页切到游乐场普通路由，立即移除遮罩，绝不覆盖已加载页面。
      if (
        location.href !== startUrl &&
        location.origin === PLAYGROUND_ORIGIN &&
        location.pathname !== '/auth/callback'
      ) {
        cleanup();
      }
    }

    function resetTimeout() {
      if (removed) return;
      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = setTimeout(cleanup, 8000);
    }

    window.__mhbutAuthTransitionReset = resetTimeout;
    resetTimeout();
    intervalId = setInterval(check, 300);
    window.addEventListener('hashchange', check);
    window.addEventListener('popstate', check);
    document.addEventListener('visibilitychange', check);
    if (loginNode && typeof MutationObserver === 'function') {
      try {
        observer = new MutationObserver(check);
        observer.observe(loginNode, { attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
      } catch (_) {}
    }
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(function () {
        overlay.style.opacity = '1';
      });
    } else {
      overlay.style.opacity = '1';
    }
    check();
  } catch (_) {}
})();
"##;

#[derive(Debug, Clone, Deserialize)]
pub struct MiniAppOpenRequest {
    pub app_id: String,
    pub title: Option<String>,
    pub launch_url: String,
    pub allowed_origins: Vec<String>,
    pub student_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MiniAppOpenResult {
    pub ok: bool,
    pub window_label: String,
    pub reused: bool,
}

/// 进程内容器状态。
#[derive(Default)]
pub struct MiniAppContainerState {
    pub student_scope: Mutex<Option<String>>,
    pub inner: Mutex<ContainerRuntimeState>,
}

#[derive(Default)]
pub struct ContainerRuntimeState {
    pub auth_session: Option<AuthSession>,
    // 仅保存目录启动的游戏位置，绝不接收授权页指定的回跳地址。
    cancel_target: Option<Url>,
    pub feedback_listener_installed: bool,
}

pub struct AuthSession {
    pub started_at: Instant,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ContainerNavigationDecision {
    Allow,
    ForwardSchoolLogin { canonical_url: String },
    ForwardDeepLink { url: String },
    OpenExternal { url: String },
    Block,
}

/// 校验单个 origin 是否为精确白名单内的裸 HTTPS origin。
pub fn is_exact_allowed_https_origin(raw: &str) -> bool {
    let trimmed = raw.trim();
    let Ok(parsed) = Url::parse(trimmed) else {
        return false;
    };
    if parsed.scheme() != "https"
        || parsed.port().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return false;
    }
    if parsed.path() != "/" && !parsed.path().is_empty() {
        return false;
    }
    ALLOWED_ORIGINS.contains(&parsed.origin().ascii_serialization().as_str())
}

/// 校验容器启动参数：固定游乐场 app_id、HTTPS 且 origin 精确等于游乐场域名。
pub fn validate_container_open_request(req: &MiniAppOpenRequest) -> Result<Url, String> {
    if req.app_id != PLAYGROUND_APP_ID {
        return Err("仅支持湖工游乐场使用原生受控容器".to_string());
    }
    let target =
        Url::parse(req.launch_url.trim()).map_err(|_| "启动地址不是合法 URL".to_string())?;
    if target.scheme() != "https"
        || target.port().is_some()
        || !target.username().is_empty()
        || target.password().is_some()
    {
        return Err("游乐场容器只允许精确 HTTPS 安全连接".to_string());
    }
    if target.origin().ascii_serialization() != PLAYGROUND_ORIGIN {
        return Err("游乐场启动地址 origin 不在白名单内".to_string());
    }
    for allowed in &req.allowed_origins {
        if !is_exact_allowed_https_origin(allowed) {
            return Err(format!(
                "allowedOrigins 包含非白名单或非 HTTPS 来源: {allowed}"
            ));
        }
    }
    Ok(target)
}

/// 容器首页 URL：追加 `?container=miniapp` 供网页顶栏为右上角胶囊留出空间。
fn container_start_url(mut url: Url) -> Url {
    // 保留目录已校验的目标子页，容器展示参数由宿主统一设置，不能作为授权依据。
    let params: Vec<_> = url
        .query_pairs()
        .filter(|(key, _)| key != "container")
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    url.set_query(None);
    url.query_pairs_mut().extend_pairs(params);
    url.query_pairs_mut().append_pair("container", "miniapp");
    url
}

/// 顶层导航分类：白名单 HTTPS 放行，`minihbut://` 拦截转发，其它 https 外部浏览器打开。
pub fn classify_container_navigation(url: &Url) -> ContainerNavigationDecision {
    if url.scheme() == "minihbut" {
        if let Some(link) = extract_school_login_deeplink(url.as_str()) {
            return ContainerNavigationDecision::ForwardSchoolLogin {
                canonical_url: link.canonical_url,
            };
        }
        return ContainerNavigationDecision::ForwardDeepLink {
            url: url.as_str().to_string(),
        };
    }
    if url.scheme() == "about" {
        return ContainerNavigationDecision::Allow;
    }
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return ContainerNavigationDecision::Block;
    }
    let origin = url.origin().ascii_serialization();
    if ALLOWED_ORIGINS.contains(&origin.as_str()) {
        ContainerNavigationDecision::Allow
    } else {
        ContainerNavigationDecision::OpenExternal {
            url: url.as_str().to_string(),
        }
    }
}

fn is_playground_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.origin().ascii_serialization() == PLAYGROUND_ORIGIN
}

fn ensure_main_caller(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅主窗口可以管理游乐场容器".to_string());
    }
    Ok(())
}

pub fn build_container_initialization_script() -> String {
    build_container_marker_script()
}

fn focus_main_window(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        #[cfg(not(mobile))]
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

fn set_mobile_container_visible(app: &AppHandle, visible: bool) {
    let _ = (app, visible);
    #[cfg(target_os = "ios")]
    {
        let _ = ios::set_visible(visible);
    }
    #[cfg(target_os = "android")]
    {
        if let Some(main) = app.get_webview_window("main") {
            let _ = android::set_visible(&main, visible);
        }
    }
}

fn close_native_container_view(app: &AppHandle) {
    let _ = app;
    #[cfg(target_os = "ios")]
    {
        let _ = ios::close();
    }
    #[cfg(target_os = "android")]
    {
        if let Some(main) = app.get_webview_window("main") {
            let _ = android::close(&main);
        }
    }
}

fn clear_mobile_playground_cookies(app: &AppHandle) {
    let _ = app;
    #[cfg(target_os = "ios")]
    {
        let _ = ios::clear_cookies();
    }
    #[cfg(target_os = "android")]
    {
        if let Some(main) = app.get_webview_window("main") {
            let _ = android::clear_cookies(&main);
        }
    }
}

fn eval_container_js(app: &AppHandle, script: &str) {
    #[cfg(target_os = "ios")]
    {
        let _ = ios::eval_js(script);
    }
    #[cfg(target_os = "android")]
    {
        if let Some(main) = app.get_webview_window("main") {
            let _ = android::eval_js(&main, script);
        }
    }
    #[cfg(not(mobile))]
    {
        if let Some(webview) = app.get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL) {
            let _ = webview.eval(script.to_string());
        }
    }
}

/// 授权会话结束（回跳游乐场首页或收到明确反馈）：恢复容器显示并唤醒轮询。
fn finish_auth_session(app: &AppHandle, show_container: bool) {
    finish_auth_session_with_options(app, show_container, true);
}

/// 与 `finish_auth_session` 相同，但可控制是否注入「授权成功」过渡遮罩；
/// 拒绝、取消、错误与超时兜底只恢复容器并唤醒轮询，避免误报成功。
fn finish_auth_session_with_options(
    app: &AppHandle,
    show_container: bool,
    show_auth_transition: bool,
) {
    {
        let state = app.state::<Arc<MiniAppContainerState>>();
        if let Ok(mut inner) = state.inner.lock() {
            inner.auth_session = None;
        }
        let _ = state;
    }
    if show_container {
        set_mobile_container_visible(app, true);
        eval_container_js(app, POLL_WAKEUP_SCRIPT);
        if show_auth_transition {
            eval_container_js(app, AUTH_TRANSITION_OVERLAY_SCRIPT);
        }
        if let Some(w) = app.get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL) {
            let _ = w.show();
        }
    }
}

fn begin_auth_session(app: &AppHandle) {
    let started_at = Instant::now();
    {
        let state = app.state::<Arc<MiniAppContainerState>>();
        if let Ok(mut inner) = state.inner.lock() {
            inner.auth_session = Some(AuthSession { started_at });
        }
        let _ = state;
    }
    // 拦截深链时立即隐藏移动端容器，避免盖住主 App 的「确认登录 / 拒绝」弹窗。
    set_mobile_container_visible(app, false);
    focus_main_window(app);

    // 授权期间保持容器隐藏，绝不中途抢屏盖住确认弹窗；仅在前 3 秒补发唤醒让授权页轮询就绪，
    // 120 秒无任何反馈才兜底恢复显示（用户也可随时重新点击应用图标立即恢复显示）。
    let app_clone = app.clone();
    tauri::async_runtime::spawn(async move {
        for _ in 0..3u32 {
            tokio::time::sleep(Duration::from_secs(1)).await;
            let still_pending = app_clone
                .state::<Arc<MiniAppContainerState>>()
                .inner
                .lock()
                .map(|inner| {
                    inner
                        .auth_session
                        .as_ref()
                        .is_some_and(|s| s.started_at == started_at)
                })
                .unwrap_or(false);
            if !still_pending {
                return;
            }
            eval_container_js(&app_clone, POLL_WAKEUP_SCRIPT);
        }
        tokio::time::sleep(Duration::from_secs(120)).await;
        // 过期的定时器不得重新打开已关闭的容器或盖住下一次确认。
        let state = app_clone.state::<Arc<MiniAppContainerState>>();
        let expired = state.inner.lock().is_ok_and(|mut inner| {
            inner
                .auth_session
                .take_if(|s| s.started_at == started_at)
                .is_some()
        });
        if expired {
            set_mobile_container_visible(&app_clone, true);
            eval_container_js(&app_clone, POLL_WAKEUP_SCRIPT);
        }
    });
}

fn handle_container_navigation(app: &AppHandle, url: &Url) -> bool {
    match classify_container_navigation(url) {
        ContainerNavigationDecision::Allow => {
            if is_playground_url(url) {
                let query = url.query().unwrap_or("");
                let is_home = url.path() == "/" || url.path().is_empty();
                let has_active_session = app
                    .state::<Arc<MiniAppContainerState>>()
                    .inner
                    .lock()
                    .map(|i| i.auth_session.is_some())
                    .unwrap_or(false);
                if query.contains("auth=") || (is_home && has_active_session) {
                    finish_auth_session(app, true);
                }
            }
            true
        }
        ContainerNavigationDecision::ForwardSchoolLogin { canonical_url } => {
            begin_auth_session(app);
            emit_school_login_to_main(app, &canonical_url, true);
            false
        }
        ContainerNavigationDecision::ForwardDeepLink { url } => {
            begin_auth_session(app);
            let _ = app.emit_to("main", MINI_APP_DEEP_LINK_EVENT, json!({ "url": url }));
            false
        }
        ContainerNavigationDecision::OpenExternal { url } => {
            let _ = crate::transport::tauri::system::open_external_url_impl(app, &url);
            false
        }
        ContainerNavigationDecision::Block => false,
    }
}

pub fn resolve_auth_feedback_effect(outcome: &str) -> bool {
    // 批准成功：立即唤醒轮询并恢复容器可见（容器会立刻轮询到 redirect_url 跳回回调页）。
    // 拒绝/取消/出错：同样恢复容器可见并唤醒轮询，让容器授权页展示拒绝结果与「返回应用」链接。
    !outcome.is_empty()
}

fn emit_school_login_to_main(app: &AppHandle, canonical_url: &str, controlled: bool) {
    let _ = app.emit_to(
        "main",
        APP_CENTER_SCHOOL_LOGIN_EVENT,
        json!({
            "appId": PLAYGROUND_APP_ID,
            "appName": PLAYGROUND_DISPLAY_NAME,
            "catalogNavigation": controlled,
            "url": canonical_url,
        }),
    );
}

static GLOBAL_APP: OnceLock<RwLock<Option<AppHandle>>> = OnceLock::new();

fn set_global_app_handle(app: AppHandle) {
    if let Ok(mut guard) = GLOBAL_APP.get_or_init(|| RwLock::new(None)).write() {
        *guard = Some(app);
    }
}

/// 原生容器按钮/手势/深链回调（iOS / Android 共用，非阻塞）。
#[cfg(mobile)]
pub(crate) fn on_mobile_container_event(action: &str, detail: &str) {
    let Some(app) = (|| {
        GLOBAL_APP
            .get_or_init(|| RwLock::new(None))
            .read()
            .ok()
            .and_then(|guard| guard.clone())
    })() else {
        return;
    };
    let detail_owned = detail.to_string();
    let action_owned = action.to_string();
    tauri::async_runtime::spawn(async move {
        match action_owned.as_str() {
            "close" | "back" => {
                let _ = finish_auth_session(&app, false);
                close_native_container_view(&app);
            }
            "logout" => {
                perform_container_logout(&app);
            }
            "school_login_deeplink" | "school_login_manual" => {
                if let Some(link) = extract_school_login_deeplink(&detail_owned) {
                    begin_auth_session(&app);
                    emit_school_login_to_main(
                        &app,
                        &link.canonical_url,
                        action_owned == "school_login_deeplink",
                    );
                }
            }
            "page_changed" => {
                if let Ok(url) = Url::parse(&detail_owned) {
                    if is_playground_url(&url) {
                        let active = app
                            .state::<Arc<MiniAppContainerState>>()
                            .inner
                            .lock()
                            .map(|i| i.auth_session.is_some())
                            .unwrap_or(false);
                        if active
                            && (url.path() == "/" || url.path().is_empty() || url.query().is_some())
                        {
                            finish_auth_session(&app, true);
                        }
                    }
                }
            }
            _ => {}
        }
    });
}

/// 通过容器内同源 JS 请求 BFF 登出并回到游乐场首页（Cookie 由容器自带，服务端会话一并销毁）。
#[cfg(mobile)]
fn perform_container_logout(app: &AppHandle) {
    if let Ok(mut inner) = app.state::<Arc<MiniAppContainerState>>().inner.lock() {
        inner.auth_session = None;
    }
    // 本地先清除游乐场域名 Cookie 再跳回游乐场首页，避免当前停留在 mini.hbut.site 授权页时
    // 相对路径 '/auth/logout' 误请求到身份服务器域名；服务端无 Cookie 后无法继续访问，闲置自动回收。
    clear_mobile_playground_cookies(app);
    let home_url = format!("{PLAYGROUND_ORIGIN}/?container=miniapp");
    #[cfg(target_os = "ios")]
    {
        let _ = ios::set_visible(true);
        let _ = ios::navigate(&home_url);
    }
    #[cfg(target_os = "android")]
    {
        if let Some(main) = app.get_webview_window("main") {
            let _ = android::set_visible(&main, true);
            let _ = android::navigate(&main, &home_url);
        }
    }
}

fn install_feedback_listener(app: &AppHandle) {
    let state = app.state::<Arc<MiniAppContainerState>>();
    {
        let Ok(mut inner) = state.inner.lock() else {
            return;
        };
        if inner.feedback_listener_installed {
            return;
        }
        inner.feedback_listener_installed = true;
    }
    let handle = app.clone();
    app.listen(MINI_APP_AUTH_FEEDBACK_EVENT, move |_event| {
        finish_auth_session(&handle, true);
    });
}

/// 仅主窗口可调用的命令：主 App 登录确认框完成/拒绝/关闭时通知游乐场容器恢复显示并立即轮询。
#[tauri::command]
pub async fn mini_app_school_login_feedback(
    window: WebviewWindow,
    outcome: String,
) -> Result<bool, String> {
    ensure_main_caller(&window)?;
    if !resolve_auth_feedback_effect(&outcome) {
        return Ok(false);
    }
    let app = window.app_handle().clone();
    set_global_app_handle(app.clone());
    let is_rejected = matches!(outcome.as_str(), "denied" | "closed" | "error");
    if is_rejected {
        navigate_container_to_denied(&app);
    }
    finish_auth_session_with_options(&app, true, !is_rejected);
    #[cfg(not(mobile))]
    if let Some(container) = app.get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL) {
        let _ = container.set_focus();
    }
    Ok(true)
}

fn cancel_target(launch: &Url) -> Option<Url> {
    let mut target = Url::parse(PLAYGROUND_ORIGIN).ok()?;
    if is_playground_url(launch) && !launch.path().starts_with("/auth") {
        // 只带回游戏定位参数，避免重复提交授权或沿用回调信息。
        target.set_path(launch.path());
        for (key, value) in launch.query_pairs() {
            if matches!(key.as_ref(), "game" | "id") {
                target.query_pairs_mut().append_pair(&key, &value);
            }
        }
    }
    target.query_pairs_mut().append_pair("auth", "denied");
    Some(target)
}

/// 用户拒绝/取消后仅在仍停留于授权页时回到原目录目标的取消态。
fn navigate_container_to_denied(app: &AppHandle) {
    let denied_url = app
        .state::<Arc<MiniAppContainerState>>()
        .inner
        .lock()
        .ok()
        .and_then(|inner| inner.cancel_target.as_ref().map(Url::to_string))
        .unwrap_or_else(|| format!("{PLAYGROUND_ORIGIN}/?auth=denied"));
    #[cfg(target_os = "ios")]
    {
        let current_is_playground = ios::current_url()
            .and_then(|u| Url::parse(&u).ok())
            .is_some_and(|u| is_playground_url(&u));
        if !current_is_playground {
            let _ = ios::navigate(&denied_url);
        }
    }
    #[cfg(target_os = "android")]
    {
        if let Some(main) = app.get_webview_window("main") {
            let current_is_playground = android::current_url(&main)
                .and_then(|u| Url::parse(&u).ok())
                .is_some_and(|u| is_playground_url(&u));
            if !current_is_playground {
                let _ = android::navigate(&main, &denied_url);
            }
        }
    }
    #[cfg(not(mobile))]
    {
        if let Some(webview) = app.get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL) {
            let current_is_playground = webview.url().ok().is_some_and(|u| is_playground_url(&u));
            if !current_is_playground {
                if let Ok(target) = Url::parse(&denied_url) {
                    let _ = webview.navigate(target);
                }
            }
        }
    }
}

/// iOS Objective-C 回调符号（由 `PlaygroundContainer.m` 链接）。
#[cfg(target_os = "ios")]
#[no_mangle]
pub extern "C" fn hbut_playground_ios_on_event(
    action: *const std::ffi::c_char,
    detail: *const std::ffi::c_char,
) {
    if action.is_null() {
        return;
    }
    let action_str = unsafe { std::ffi::CStr::from_ptr(action) }
        .to_string_lossy()
        .to_string();
    let detail_str = if detail.is_null() {
        String::new()
    } else {
        unsafe { std::ffi::CStr::from_ptr(detail) }
            .to_string_lossy()
            .to_string()
    };
    on_mobile_container_event(&action_str, &detail_str);
}

/// iOS 保留符号（当前为纯 HTTPS 会话，不调用原生桥；保留符号以兼容 .m 声明）。
#[cfg(target_os = "ios")]
#[no_mangle]
pub extern "C" fn hbut_playground_ios_on_bridge_message(_json_body: *const std::ffi::c_char) {}

/// 清理容器会话 Cookie 并销毁容器（切号、主 App 登出时调用，不阻塞调用方）。
pub fn clear_and_destroy_container(app: &AppHandle) {
    #[cfg(windows)]
    WARM_EPOCH.fetch_add(1, std::sync::atomic::Ordering::AcqRel);
    if let Ok(mut inner) = app.state::<Arc<MiniAppContainerState>>().inner.lock() {
        inner.auth_session = None;
        inner.cancel_target = None;
    }
    close_native_container_view(app);
    clear_mobile_playground_cookies(app);

    #[cfg(windows)]
    if let Some(blank) = app.get_webview_window(WARM_RUNTIME) {
        // 用户可能刚刚关闭了实际窗口，此时仍需清理同一独立资料目录。
        if app
            .get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL)
            .is_none()
        {
            let _ = blank.clear_all_browsing_data();
        }
        let _ = blank.destroy();
    }

    if let Some(webview) = app.get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL) {
        let _ = webview.hide();
        if let Ok(url) = Url::parse(PLAYGROUND_ORIGIN) {
            if let Ok(cookies) = webview.cookies_for_url(url) {
                for cookie in cookies {
                    let _ = webview.delete_cookie(cookie);
                }
            }
        }
        let _ = webview.clear_all_browsing_data();
        // 直接销毁刚才核对的窗口，不按标签延迟查找，以免误关下一账号。
        let _ = webview.destroy();
    }
}

#[tauri::command]
pub async fn mini_app_open(
    window: WebviewWindow,
    app_id: String,
    title: Option<String>,
    launch_url: String,
    allowed_origins: Vec<String>,
    student_id: Option<String>,
) -> Result<MiniAppOpenResult, String> {
    ensure_main_caller(&window)?;
    let req = MiniAppOpenRequest {
        app_id,
        title,
        launch_url,
        allowed_origins,
        student_id,
    };
    let target = validate_container_open_request(&req)?;
    #[cfg(not(mobile))]
    let _guard = LIFECYCLE.lock().await;
    let app = window.app_handle().clone();
    set_global_app_handle(app.clone());
    install_feedback_listener(&app);

    let state: Arc<MiniAppContainerState> =
        app.state::<Arc<MiniAppContainerState>>().inner().clone();
    let next_scope = req
        .student_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let has_window = app
        .get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL)
        .is_some();
    let scope_changed = {
        let scope = state.student_scope.lock().map_err(|_| "容器状态不可用")?;
        scope.as_deref() != next_scope && (scope.is_some() || has_window)
    };
    if scope_changed {
        clear_and_destroy_container(&app);
        #[cfg(not(mobile))]
        if app
            .get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL)
            .is_some()
        {
            return Err("旧账号窗口正在关闭，请重新打开应用".into());
        }
    }
    *state.student_scope.lock().map_err(|_| "容器状态不可用")? = next_scope.map(str::to_string);

    if let Ok(mut inner) = state.inner.lock() {
        inner.cancel_target = cancel_target(&target);
    }
    let start_url = container_start_url(target);

    // ── 移动端：主窗口顶层原生视图容器 ─────────────────────────────────────
    #[cfg(target_os = "ios")]
    {
        if let Ok(mut inner) = state.inner.lock() {
            inner.auth_session = None;
        }
        if ios::is_open() {
            let _ = ios::set_visible(true);
            return Ok(MiniAppOpenResult {
                ok: true,
                window_label: MINI_APP_CONTAINER_WINDOW_LABEL.to_string(),
                reused: true,
            });
        }
        ios::open(start_url.as_str(), &build_container_marker_script())?;
        return Ok(MiniAppOpenResult {
            ok: true,
            window_label: MINI_APP_CONTAINER_WINDOW_LABEL.to_string(),
            reused: false,
        });
    }
    #[cfg(target_os = "android")]
    {
        if let Ok(mut inner) = state.inner.lock() {
            inner.auth_session = None;
        }
        if android::is_open(&window) {
            let _ = android::set_visible(&window, true);
            return Ok(MiniAppOpenResult {
                ok: true,
                window_label: MINI_APP_CONTAINER_WINDOW_LABEL.to_string(),
                reused: true,
            });
        }
        android::open(
            &window,
            start_url.as_str(),
            &build_container_marker_script(),
        )?;
        return Ok(MiniAppOpenResult {
            ok: true,
            window_label: MINI_APP_CONTAINER_WINDOW_LABEL.to_string(),
            reused: false,
        });
    }

    // ── 桌面端：独立窗口（系统原生标题栏、关闭按钮、缩放） ─────────────────
    #[cfg(not(mobile))]
    {
        if let Some(existing) = app.get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL) {
            let _ = existing.unminimize();
            let _ = existing.show();
            let _ = existing.set_focus();
            return Ok(MiniAppOpenResult {
                ok: true,
                window_label: MINI_APP_CONTAINER_WINDOW_LABEL.to_string(),
                reused: true,
            });
        }

        let nav_app = app.clone();
        let title_text = req
            .title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(PLAYGROUND_DISPLAY_NAME)
            .chars()
            .take(60)
            .collect::<String>();

        let builder = WebviewWindowBuilder::new(
            &app,
            MINI_APP_CONTAINER_WINDOW_LABEL,
            WebviewUrl::External(start_url),
        )
        .title(format!("{title_text} - Mini-HBUT"))
        .inner_size(1180.0, 780.0)
        .min_inner_size(360.0, 480.0)
        .resizable(true)
        .user_agent(&format!(
            "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 {APP_CENTER_CONTAINER_UA_TOKEN}"
        ))
        .initialization_script(build_container_marker_script())
        .on_navigation(move |nav_url| handle_container_navigation(&nav_app, nav_url));

        #[cfg(any(
            target_os = "windows",
            all(target_os = "linux", not(target_env = "ohos"))
        ))]
        let builder = match (app.path().app_data_dir(), next_scope) {
            (Ok(root), Some(sid)) => builder.data_directory(container_profile(root, sid)),
            _ => builder.incognito(true),
        };

        let created = builder
            .build()
            .map_err(|e| format!("创建游乐场受控容器失败: {e}"))?;
        #[cfg(windows)]
        warm_windows_runtime(app.clone());
        let _ = created.set_focus();
        Ok(MiniAppOpenResult {
            ok: true,
            window_label: MINI_APP_CONTAINER_WINDOW_LABEL.to_string(),
            reused: false,
        })
    }
}

#[tauri::command]
pub async fn mini_app_close(
    window: WebviewWindow,
    clear_session: Option<bool>,
) -> Result<bool, String> {
    ensure_main_caller(&window)?;
    #[cfg(not(mobile))]
    let _guard = LIFECYCLE.lock().await;
    let app = window.app_handle().clone();
    if clear_session.unwrap_or(true) {
        clear_and_destroy_container(&app);
    } else {
        close_native_container_view(&app);
        if let Some(w) = app.get_webview_window(MINI_APP_CONTAINER_WINDOW_LABEL) {
            let _ = w.destroy();
        }
    }
    Ok(true)
}

#[tauri::command]
pub async fn mini_app_open_external(window: WebviewWindow) -> Result<bool, String> {
    ensure_main_caller(&window)?;
    crate::transport::tauri::system::open_external_url_impl(
        window.app_handle(),
        PLAYGROUND_ORIGIN,
    )?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn rejects_http_non_playground_and_bad_origins() {
        for bad in [
            "http://playground.xn--vhq74jc2fzpchter27a.com/",
            "https://evil.example.com/",
            "https://playground.xn--vhq74jc2fzpchter27a.com.evil/",
            "https://mini.hbut.site/",
            "javascript:alert(1)",
            "https://user:pw@playground.xn--vhq74jc2fzpchter27a.com/",
            "https://playground.xn--vhq74jc2fzpchter27a.com:8443/",
        ] {
            let req = MiniAppOpenRequest {
                app_id: PLAYGROUND_APP_ID.to_string(),
                title: None,
                launch_url: bad.to_string(),
                allowed_origins: vec![PLAYGROUND_ORIGIN.to_string()],
                student_id: None,
            };
            assert!(
                validate_container_open_request(&req).is_err(),
                "应拒绝 {bad}"
            );
        }
        let good = MiniAppOpenRequest {
            app_id: PLAYGROUND_APP_ID.to_string(),
            title: None,
            launch_url: PLAYGROUND_ORIGIN.to_string(),
            allowed_origins: vec![PLAYGROUND_ORIGIN.to_string()],
            student_id: None,
        };
        assert!(validate_container_open_request(&good).is_ok());
    }

    #[test]
    fn container_label_is_absent_from_capability_windows() {
        let manifest_dir = env!("CARGO_MANIFEST_DIR");
        let cap = fs::read_to_string(format!("{manifest_dir}/capabilities/main.json"))
            .expect("读取 capabilities/main.json");
        let value: Value = serde_json::from_str(&cap).expect("解析 capability JSON");
        let windows = value.get("windows").and_then(Value::as_array).unwrap();
        let labels: Vec<&str> = windows.iter().filter_map(Value::as_str).collect();
        assert!(labels.contains(&"main"));
        assert!(!labels.contains(&MINI_APP_CONTAINER_WINDOW_LABEL));
        assert!(!labels.iter().any(|l| l.starts_with("mini-app")));
    }

    #[test]
    fn start_url_has_container_marker_and_no_js_bridge() {
        let url = container_start_url(Url::parse(PLAYGROUND_ORIGIN).unwrap());
        let game = container_start_url(
            Url::parse(&format!(
                "{PLAYGROUND_ORIGIN}/game?id=7&container=other#play"
            ))
            .unwrap(),
        );
        assert_eq!(game.path(), "/game");
        assert_eq!(game.query(), Some("id=7&container=miniapp"));
        assert_eq!(game.fragment(), Some("play"));
        let cancel = cancel_target(&game).unwrap();
        assert_eq!(cancel.path(), "/game");
        assert_eq!(cancel.query(), Some("id=7&auth=denied"));
        assert_eq!(cancel.fragment(), None);
        let callback = Url::parse(&format!("{PLAYGROUND_ORIGIN}/auth/callback?code=x")).unwrap();
        let fallback = cancel_target(&callback).unwrap();
        assert_eq!(fallback.path(), "/");
        assert_eq!(fallback.query(), Some("auth=denied"));
        assert_eq!(url.origin().ascii_serialization(), PLAYGROUND_ORIGIN);
        assert_eq!(url.query(), Some("container=miniapp"));
        let script = build_container_initialization_script();
        assert!(script.contains("miniappContainer"));
        assert!(!script.contains("miniHbutNative"));
        assert!(!script.contains("__TAURI__"));
        assert!(!script.contains("miniappbridge"));
    }

    #[test]
    fn navigation_guard_allowlist_and_deeplink() {
        let playground_home: Url = format!("{PLAYGROUND_ORIGIN}/?container=miniapp")
            .parse()
            .unwrap();
        assert_eq!(
            classify_container_navigation(&playground_home),
            ContainerNavigationDecision::Allow
        );
        let callback: Url = format!("{PLAYGROUND_ORIGIN}/auth/callback?code=abc&state=def")
            .parse()
            .unwrap();
        assert_eq!(
            classify_container_navigation(&callback),
            ContainerNavigationDecision::Allow
        );
        let issuer: Url = "https://mini.hbut.site/authorize?client_id=playground-fdl"
            .parse()
            .unwrap();
        assert_eq!(
            classify_container_navigation(&issuer),
            ContainerNavigationDecision::Allow
        );
        let foreign: Url = "https://evil.example.com/".parse().unwrap();
        assert!(matches!(
            classify_container_navigation(&foreign),
            ContainerNavigationDecision::OpenExternal { .. }
        ));
        let insecure: Url = "http://mini.hbut.site/authorize".parse().unwrap();
        assert_eq!(
            classify_container_navigation(&insecure),
            ContainerNavigationDecision::Block
        );

        let link = "minihbut://school-login?request_id=slr_AbCdEfGhIjKlMnOpQrStUv&code=AbCdEfGhIjKlMnOpQrStUv";
        let nav = classify_container_navigation(&Url::parse(link).unwrap());
        assert!(matches!(
            nav,
            ContainerNavigationDecision::ForwardSchoolLogin { .. }
        ));
    }

    #[test]
    fn auth_feedback_semantics() {
        assert!(resolve_auth_feedback_effect("approved"));
        assert!(resolve_auth_feedback_effect("denied"));
        assert!(resolve_auth_feedback_effect("closed"));
        assert!(!resolve_auth_feedback_effect(""));
    }

    #[test]
    fn auth_transition_scripts_are_self_contained_and_guarded() {
        assert!(POLL_WAKEUP_SCRIPT.contains("minihbut:poll-now"));
        assert!(AUTH_TRANSITION_OVERLAY_SCRIPT.contains("mhbut-auth-transition"));
        assert!(AUTH_TRANSITION_OVERLAY_SCRIPT.contains("setTimeout(cleanup, 8000)"));
        assert!(AUTH_TRANSITION_OVERLAY_SCRIPT.contains("setInterval(check, 300)"));
        assert!(AUTH_TRANSITION_OVERLAY_SCRIPT.contains("overlay.remove()"));
        assert!(!POLL_WAKEUP_SCRIPT.contains("<script"));
        assert!(!AUTH_TRANSITION_OVERLAY_SCRIPT.contains("<script"));
        assert!(!AUTH_TRANSITION_OVERLAY_SCRIPT.contains("new Function"));
    }

    #[test]
    fn ios_capsule_added_to_hierarchy_before_activating_constraints() {
        // 防止 #1550 闪退回归：对 container 的子视图激活指向 container 的约束前，
        // 必须先 [container addSubview:capsule]，否则 iOS 抛出 NSInvalidArgumentException 崩溃。
        let manifest_dir = env!("CARGO_MANIFEST_DIR");
        let source = fs::read_to_string(format!("{manifest_dir}/mobile/ios/PlaygroundContainer.m"))
            .expect("读取 PlaygroundContainer.m");
        let start = source
            .find("- (void)installCapsuleInView:(UIView *)container")
            .expect("存在 installCapsuleInView:");
        let rest = &source[start..];
        let end = rest.find("\n- (void)onCloseTapped").unwrap_or(rest.len());
        let body = &rest[..end];
        let add_pos = body
            .find("[container addSubview:capsule]")
            .expect("capsule 加入 container");
        let activate_pos = body
            .find("[NSLayoutConstraint activateConstraints:")
            .expect("激活胶囊约束");
        assert!(
            add_pos < activate_pos,
            "必须先 addSubview:capsule 再 activateConstraints，否则跨视图约束会崩溃"
        );
        assert!(
            source.contains(
                "hbut_playground_ios_open(const char *start_url, const char *bridge_script)"
            ) && source.contains("@catch (NSException"),
            "原生容器入口应有异常兜底，避免未捕获 ObjC 异常导致 App 闪退"
        );
    }
}
