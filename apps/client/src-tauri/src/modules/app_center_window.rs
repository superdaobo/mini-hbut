//! 应用中心第三方应用独立无权限子窗口（#1251 路线 A / #1409 持久化 SSO 容器）。
//!
//! ## 安全模型
//! 1. **零 IPC 权限**：子窗口 label 固定 `app-center-<app_id>`，永不为 `"main"`；`capabilities/main.json`
//!    仅授权 `"main"`，且本模块命令二次校验调用方窗口必须为 `"main"`（纵深防御）。
//! 2. **按学号物理隔离的持久化 SSO 容器（#1409）**：Windows/Linux 使用独立 `data_directory`
//!    （`app_data_dir/app-center-profiles/<hash32>[-g<gen>]`），macOS 14+ 使用确定性 16 字节
//!    `data_store_identifier`，未登录或 macOS < 14 强制 `.incognito(true)`；磁盘与日志零明文学号；
//!    `ACTIVE_PROFILE_SCOPE` 跨号立即销毁旧窗口；`app_center_clear_profile_data` 代际轮转 + 文件锁兜底清理。
//! 3. **准入与导航守卫**：`allowed_origins` 非空裸 HTTPS 白名单 fail closed；拦截 `minihbut://school-login`
//!    脱敏转发主窗口；拦截 `javascript:`/`file:`/`tauri:`/`data:` 等危险协议。

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fmt::Write as _;
use tauri::{AppHandle, WebviewWindow};
use url::Url;

#[cfg(any(desktop, test))]
use std::{
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
    sync::Mutex,
};

#[cfg(desktop)]
use serde_json::json;
#[cfg(desktop)]
use std::time::Duration;
#[cfg(desktop)]
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

/// 应用中心子窗口固定 label 前缀（保证永远不会等于 `"main"`）。
pub const APP_CENTER_WINDOW_PREFIX: &str = "app-center-";
/// 子窗口拦截到 `minihbut://school-login` 后转发给主窗口的事件名。
pub const APP_CENTER_SCHOOL_LOGIN_EVENT: &str = "app-center://school-login-request";
const ALLOW_LOCAL_ENV: &str = "HBUT_APP_CENTER_ALLOW_LOCAL";
const MAX_DEEPLINK_LEN: usize = 2048;
const PROFILE_HASH_DOMAIN: &str = "mini-hbut-app-center-profile-v1:";
const MACOS_STORE_HASH_DOMAIN: &str = "mini-hbut-app-center-macos-v1";

#[cfg(any(desktop, test))]
const PROFILES_DIR_NAME: &str = "app-center-profiles";
#[cfg(any(desktop, test))]
const GENERATIONS_FILE_NAME: &str = ".generations.json";
#[cfg(any(desktop, test))]
const PENDING_DELETE_FILE_NAME: &str = ".pending-delete.json";
#[cfg(any(desktop, test))]
static PROFILE_METADATA_LOCK: Mutex<()> = Mutex::new(());

#[cfg(desktop)]
static ACTIVE_PROFILE_SCOPE: Mutex<Option<String>> = Mutex::new(None);
#[cfg(desktop)]
const DEFAULT_WINDOW_WIDTH: f64 = 1180.0;
#[cfg(desktop)]
const DEFAULT_WINDOW_HEIGHT: f64 = 780.0;
#[cfg(desktop)]
const MAX_TITLE_CHARS: usize = 80;

/// 打开独立应用窗口的统一返回体。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppCenterOpenWindowResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reused: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fallback: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

/// 清理应用中心持久化登录容器的返回体（#1409）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppCenterClearProfileResult {
    pub ok: bool,
    pub closed_windows: usize,
    pub cleared: bool,
    pub deferred_cleanup: bool,
}

/// 经严格校验的 `minihbut://school-login` 深链结构。
///
/// 安全红线：`code` 与 `canonical_url` 为短期敏感凭据，自定义 `Debug` 强制脱敏，
/// 避免任何日志格式化意外泄露 `code`。
#[derive(Clone, PartialEq, Eq)]
pub struct SchoolLoginDeepLink {
    pub request_id: String,
    pub canonical_url: String,
}

impl SchoolLoginDeepLink {
    /// 仅保留 `request_id` 前 8 位（与 `school_verify::login::short_request_id` 同口径）。
    pub fn short_request_id(&self) -> String {
        crate::school_verify::login::short_request_id(&self.request_id)
    }
}

impl std::fmt::Debug for SchoolLoginDeepLink {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SchoolLoginDeepLink")
            .field("request_id", &self.short_request_id())
            .field("canonical_url", &"<redacted>")
            .finish()
    }
}

/// 子窗口导航拦截决策（纯数据枚举，便于单元测试覆盖全部路径）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NavigationDecision {
    /// 放行正常的 `https://`（或 debug 本地白名单 `http://127.0.0.1:<port>`）导航。
    Allow,
    /// 命中合法 `minihbut://school-login`，拦截子窗口加载并转发至 `"main"` 窗口。
    ForwardSchoolLogin(SchoolLoginDeepLink),
    /// 拦截危险 scheme、带 userinfo 或未授权协议的导航。
    Block,
}

/// 校验第三方应用 ID：仅匹配 `^[a-z0-9][a-z0-9_-]{1,63}$`（2~64 字节 ASCII）。
pub fn validate_app_window_id(app_id: &str) -> Result<String, String> {
    let bytes = app_id.as_bytes();
    if bytes.len() < 2 || bytes.len() > 64 {
        return Err("应用标识长度必须为 2~64 个字符".to_string());
    }
    if !(bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit()) {
        return Err("应用标识必须以小写字母或数字开头".to_string());
    }
    if !bytes[1..]
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_' || *b == b'-')
    {
        return Err("应用标识仅允许小写字母、数字、下划线或连字符".to_string());
    }
    Ok(app_id.to_string())
}

/// 根据校验后的 `app_id` 生成子窗口 label（固定 `app-center-<app_id>`，永远不为 `"main"`）。
pub fn build_app_window_label(app_id: &str) -> Result<String, String> {
    let valid_id = validate_app_window_id(app_id)?;
    let label = format!("{APP_CENTER_WINDOW_PREFIX}{valid_id}");
    if label == "main" || !label.starts_with(APP_CENTER_WINDOW_PREFIX) {
        return Err("非法的应用窗口标识".to_string());
    }
    Ok(label)
}

/// 判断 label 是否属于应用中心独立子窗口（永不匹配 `"main"`）。
pub fn is_app_center_window_label(label: &str) -> bool {
    label != "main" && label.starts_with(APP_CENTER_WINDOW_PREFIX)
}

/// 是否开启 debug 本地联调白名单（仅 debug 构建且 `HBUT_APP_CENTER_ALLOW_LOCAL=1`）。
fn local_dev_origin_allowed() -> bool {
    if !cfg!(debug_assertions) {
        return false;
    }
    std::env::var(ALLOW_LOCAL_ENV)
        .map(|value| value.trim() == "1")
        .unwrap_or(false)
}

/// 检查原始 URL 的 authority 段是否出现 `@`（连空 userinfo 如 `https://@host/` 也拒绝）。
fn raw_authority_contains_at(raw_url: &str) -> bool {
    let Some(pos) = raw_url.find("://") else {
        return false;
    };
    let rest = &raw_url[pos + 3..];
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    rest[..authority_end].contains('@')
}

/// 拆分并校验裸 authority（`host` 或 `host:port`），拒绝路径、query、fragment、通配符与 userinfo。
fn split_raw_authority(authority: &str) -> Result<(&str, Option<u16>), String> {
    if authority.is_empty()
        || authority.contains(['/', '?', '#', '@', '*', '\\'])
        || authority
            .chars()
            .any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("origin 只能包含裸主机名与可选端口".to_string());
    }

    let (raw_host, port_opt) = if authority.starts_with('[') {
        let Some(end) = authority.find(']') else {
            return Err("origin IPv6 主机格式无效".to_string());
        };
        let host = &authority[..=end];
        let rest = &authority[end + 1..];
        if rest.is_empty() {
            (host, None)
        } else if let Some(port_str) = rest.strip_prefix(':') {
            (host, Some(parse_strict_port(port_str)?))
        } else {
            return Err("origin 端口格式无效".to_string());
        }
    } else if let Some((host, port_str)) = authority.split_once(':') {
        if port_str.contains(':') {
            return Err("origin 端口格式无效".to_string());
        }
        (host, Some(parse_strict_port(port_str)?))
    } else {
        (authority, None)
    };

    if raw_host.is_empty() || raw_host.starts_with('.') || raw_host.ends_with('.') {
        return Err("origin 主机名无效".to_string());
    }
    Ok((raw_host, port_opt))
}

fn parse_strict_port(port_str: &str) -> Result<u16, String> {
    if port_str.is_empty()
        || port_str.starts_with('0')
        || !port_str.bytes().all(|b| b.is_ascii_digit())
    {
        return Err("origin 端口必须为有效数字".to_string());
    }
    let port = port_str
        .parse::<u16>()
        .map_err(|_| "origin 端口超出有效范围".to_string())?;
    if port == 0 {
        return Err("origin 端口不能为 0".to_string());
    }
    Ok(port)
}

/// 校验裸 origin（支持通过 `allow_local` 参数进行确定性单测）。
fn validate_bare_https_origin_with_local(
    origin: &str,
    allow_local: bool,
) -> Result<String, String> {
    if origin.is_empty()
        || origin != origin.trim()
        || origin.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("origin 不能为空且不能包含空白或控制字符".to_string());
    }
    if origin.contains(['*', '?', '#', '@', '\\']) {
        return Err("origin 不能包含通配符、userinfo、查询串或锚点".to_string());
    }

    if let Some(authority) = origin.strip_prefix("https://") {
        let (raw_host, _raw_port) = split_raw_authority(authority)?;
        if raw_host.bytes().any(|b| b.is_ascii_uppercase()) {
            return Err("origin 主机名必须为小写".to_string());
        }
        let parsed = Url::parse(origin).map_err(|_| "origin 格式无效".to_string())?;
        if parsed.scheme() != "https"
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.query().is_some()
            || parsed.fragment().is_some()
            || parsed.path() != "/"
        {
            return Err("origin 必须为裸 https://host[:port]".to_string());
        }
        let Some(parsed_host) = parsed.host_str() else {
            return Err("origin 缺少主机名".to_string());
        };
        if raw_host != parsed_host {
            return Err("origin 主机名未规范化或包含非法字符".to_string());
        }
        return Ok(parsed.origin().ascii_serialization());
    }

    if let Some(authority) = origin.strip_prefix("http://") {
        if !allow_local {
            return Err("仅允许裸 https://host[:port] 来源".to_string());
        }
        let (raw_host, raw_port) = split_raw_authority(authority)?;
        if raw_host != "127.0.0.1" || raw_port.is_none() {
            return Err("本地联调来源仅允许 http://127.0.0.1:<port>".to_string());
        }
        let parsed = Url::parse(origin).map_err(|_| "本地 origin 格式无效".to_string())?;
        if parsed.scheme() != "http"
            || parsed.host_str() != Some("127.0.0.1")
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.query().is_some()
            || parsed.fragment().is_some()
            || parsed.path() != "/"
        {
            return Err("本地联调来源必须为裸 http://127.0.0.1:<port>".to_string());
        }
        return Ok(parsed.origin().ascii_serialization());
    }

    Err("origin 必须使用 https:// 协议".to_string())
}

/// 校验裸 HTTPS origin：`https://host[:port]`（小写 host、无 path/query/hash、无 userinfo、无 `*`；
/// 仅 debug 构建 + `HBUT_APP_CENTER_ALLOW_LOCAL=1` 允许 `http://127.0.0.1:<port>`）。
pub fn validate_bare_https_origin(origin: &str) -> Result<String, String> {
    validate_bare_https_origin_with_local(origin, local_dev_origin_allowed())
}

/// 校验启动 URL 并精确匹配非空 `allowed_origins` 白名单（可注入 `allow_local` 供单测）。
fn validate_app_launch_url_with_local(
    launch_url: &str,
    allowed_origins: &[String],
    allow_local: bool,
) -> Result<Url, String> {
    if allowed_origins.is_empty() {
        return Err("allowed_origins 白名单不能为空".to_string());
    }

    let mut normalized_allowlist = Vec::with_capacity(allowed_origins.len());
    for raw_origin in allowed_origins {
        let valid = validate_bare_https_origin_with_local(raw_origin, allow_local)?;
        normalized_allowlist.push(valid);
    }

    if launch_url.chars().any(|c| c.is_control()) {
        return Err("启动地址不能包含控制字符".to_string());
    }
    let raw = launch_url.trim();
    if raw.is_empty() {
        return Err("启动地址不能为空".to_string());
    }
    if raw_authority_contains_at(raw) {
        return Err("启动地址禁止包含 userinfo".to_string());
    }

    let parsed = Url::parse(raw).map_err(|_| "启动地址格式无效".to_string())?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("启动地址禁止包含 userinfo".to_string());
    }

    match parsed.scheme() {
        "https" => {
            if parsed.host_str().unwrap_or("").is_empty() {
                return Err("启动地址缺少主机名".to_string());
            }
        }
        "http" => {
            if !allow_local {
                return Err("启动地址必须使用 https:// 协议".to_string());
            }
            if parsed.host_str() != Some("127.0.0.1") {
                return Err("本地联调启动地址仅允许 http://127.0.0.1:<port>".to_string());
            }
            let after_scheme = raw.get("http://".len()..).unwrap_or("");
            let authority_end = after_scheme
                .find(['/', '?', '#'])
                .unwrap_or(after_scheme.len());
            let (_host, port_opt) = split_raw_authority(&after_scheme[..authority_end])?;
            if port_opt.is_none() {
                return Err("本地联调启动地址必须显式指定端口".to_string());
            }
        }
        _ => {
            return Err("启动地址必须使用 https:// 协议".to_string());
        }
    }

    let origin = parsed.origin().ascii_serialization();
    if !normalized_allowlist
        .iter()
        .any(|allowed| allowed == &origin)
    {
        return Err("启动地址来源不在允许的 origin 白名单内".to_string());
    }

    Ok(parsed)
}

/// 校验第三方应用启动 URL：必须合法 `https://`（无 userinfo），
/// 且提取的 origin 精确命中非空 `allowed_origins` 白名单（空列表一律 fail closed 拒绝）。
pub fn validate_app_launch_url(
    launch_url: &str,
    allowed_origins: &[String],
) -> Result<Url, String> {
    validate_app_launch_url_with_local(launch_url, allowed_origins, local_dev_origin_allowed())
}

/// 识别并校验 `minihbut://school-login?request_id=slr_<22>&code=<22>` 深链。
///
/// - 拒绝超长 URL、控制字符、userinfo、非 `minihbut` scheme、非 `school-login` host、
///   非空/非 `/` 路径、重复参数及形状不符的 `request_id` / `code`；
/// - 返回仅含规范化最小参数的脱敏结构，供转发至 `"main"` 窗口。
pub fn extract_school_login_deeplink(raw_url: &str) -> Option<SchoolLoginDeepLink> {
    if raw_url.is_empty()
        || raw_url.len() > MAX_DEEPLINK_LEN
        || raw_url.chars().any(|c| c.is_control())
    {
        return None;
    }
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_DEEPLINK_LEN || raw_authority_contains_at(trimmed)
    {
        return None;
    }

    let parsed = Url::parse(trimmed).ok()?;
    if parsed.scheme() != "minihbut" {
        return None;
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return None;
    }
    if parsed.host_str() != Some("school-login") || parsed.port().is_some() {
        return None;
    }
    if !matches!(parsed.path(), "" | "/") {
        return None;
    }

    let mut request_id: Option<String> = None;
    let mut code: Option<String> = None;
    for (key, value) in parsed.query_pairs() {
        match key.as_ref() {
            "request_id" => {
                if request_id.is_some() {
                    return None;
                }
                request_id = Some(value.into_owned());
            }
            "code" => {
                if code.is_some() {
                    return None;
                }
                code = Some(value.into_owned());
            }
            _ => {}
        }
    }

    let request_id = request_id?;
    let code = code?;
    if !crate::school_verify::login::is_valid_request_id(&request_id)
        || !crate::school_verify::login::is_valid_code(&code)
    {
        return None;
    }

    let canonical_url = format!("minihbut://school-login?request_id={request_id}&code={code}");
    Some(SchoolLoginDeepLink {
        request_id,
        canonical_url,
    })
}

/// 判定子窗口导航动作：
/// - `minihbut://school-login?...`（校验通过）→ 拦截加载并转发给主窗口；
/// - 正常 `https://`（无 userinfo，含 Casdoor OIDC / `mini.hbut.site/authorize` / 应用回调）→ 放行；
/// - 仅 debug 本地联调且精确命中 `allowed_local_origins` 的 `http://127.0.0.1:<port>` → 放行；
/// - 其余一切协议（`javascript:`、`file:`、`tauri:`、`data:`、明文 `http:`、非法 `minihbut:`）→ 拦截。
pub fn classify_window_navigation(
    nav_url: &Url,
    allowed_local_origins: &[String],
    allow_local: bool,
) -> NavigationDecision {
    match nav_url.scheme() {
        "minihbut" => match extract_school_login_deeplink(nav_url.as_str()) {
            Some(deeplink) => NavigationDecision::ForwardSchoolLogin(deeplink),
            None => NavigationDecision::Block,
        },
        "https" => {
            if !nav_url.username().is_empty()
                || nav_url.password().is_some()
                || nav_url.host_str().unwrap_or("").is_empty()
            {
                NavigationDecision::Block
            } else {
                NavigationDecision::Allow
            }
        }
        "http" => {
            if allow_local
                && nav_url.username().is_empty()
                && nav_url.password().is_none()
                && nav_url.host_str() == Some("127.0.0.1")
                && allowed_local_origins
                    .iter()
                    .any(|allowed| allowed == &nav_url.origin().ascii_serialization())
            {
                NavigationDecision::Allow
            } else {
                NavigationDecision::Block
            }
        }
        _ => NavigationDecision::Block,
    }
}

/// 校验并归一化可选账号标识（#1409）：
/// - `None` 或纯空白字符串返回 `Ok(None)`（由上层回退 `.incognito(true)` 临时模式）；
/// - 非空时必须满足：去首尾空白后长度 `2..=64`，全 ASCII 可打印字符且不含空白或控制字符；
/// - 任何错误消息均不回显原始输入，防敏感标识落入日志。
pub fn normalize_optional_student_id(student_id: Option<&str>) -> Result<Option<String>, String> {
    let Some(raw) = student_id else {
        return Ok(None);
    };
    if raw.chars().any(|c| c.is_control()) {
        return Err("账号标识不能包含控制字符".to_string());
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if !(2..=64).contains(&trimmed.len()) {
        return Err("账号标识长度必须为 2~64 个字符".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii() && !c.is_control() && !c.is_whitespace())
    {
        return Err("账号标识仅允许无空白的 ASCII 可打印字符".to_string());
    }
    Ok(Some(trimmed.to_string()))
}

/// 计算学号对应的不可逆 128-bit（32 位小写十六进制）容器哈希键。
///
/// 公式：`SHA-256("mini-hbut-app-center-profile-v1:" + trimmed_student_id)` 前 16 字节。
pub fn compute_student_profile_hash(trimmed_student_id: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(PROFILE_HASH_DOMAIN.as_bytes());
    hasher.update(trimmed_student_id.as_bytes());
    let digest = hasher.finalize();

    let mut out = String::with_capacity(32);
    for byte in &digest[..16] {
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

/// 校验字符串是否为严格的 32 位小写十六进制哈希。
pub fn is_valid_hash32(value: &str) -> bool {
    value.len() == 32
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// 校验持久化 profile 子目录名白名单：严格匹配 `^[0-9a-f]{32}(?:-g\d+)?$`，
/// 显式拒绝 `..`、`/`、`\` 与任何控制字符，防路径穿越。
pub fn is_valid_profile_folder_name(name: &str) -> bool {
    if name.is_empty()
        || name.contains("..")
        || name.contains('/')
        || name.contains('\\')
        || name.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return false;
    }
    if name.len() == 32 {
        return is_valid_hash32(name);
    }
    let Some((hash_part, gen_part)) = name.split_once("-g") else {
        return false;
    };
    is_valid_hash32(hash_part)
        && !gen_part.is_empty()
        && gen_part.len() <= 20
        && gen_part.bytes().all(|b| b.is_ascii_digit())
}

/// 根据 `<hash32>` 与代际号拼装受控子目录名（`gen == 0` 为 `<hash32>`，`gen > 0` 为 `<hash32>-g<gen>`）。
pub fn format_profile_folder_name(hash32: &str, generation: u64) -> Result<String, String> {
    if !is_valid_hash32(hash32) {
        return Err("非法的容器哈希标识".to_string());
    }
    let folder = if generation == 0 {
        hash32.to_string()
    } else {
        format!("{hash32}-g{generation}")
    };
    if !is_valid_profile_folder_name(&folder) {
        return Err("生成的容器目录名未通过白名单校验".to_string());
    }
    Ok(folder)
}

/// 解析 `sw_vers -productVersion` 输出，判定 macOS 主版本是否 `>= 14`（支持 `WKWebsiteDataStore` 隔离存储）。
/// 任何空串、非数字段或解析失败一律默认返回 `false`（安全回退 `.incognito(true)`）。
pub fn parse_macos_supports_persistent_data_store(product_version: &str) -> bool {
    let trimmed = product_version.trim();
    if trimmed.is_empty() {
        return false;
    }
    let parts: Vec<&str> = trimmed.split('.').collect();
    if parts
        .iter()
        .any(|seg| seg.is_empty() || !seg.bytes().all(|b| b.is_ascii_digit()))
    {
        return false;
    }
    parts
        .first()
        .and_then(|major_str| major_str.parse::<u32>().ok())
        .map(|major| major >= 14)
        .unwrap_or(false)
}

/// 计算 macOS 14+ 确定性 16 字节 `data_store_identifier`（RFC 4122 v5 位布局）。
pub fn compute_macos_data_store_identifier(trimmed_student_id: &str, generation: u64) -> [u8; 16] {
    let mut hasher = Sha256::new();
    hasher
        .update(format!("{MACOS_STORE_HASH_DOMAIN}:{trimmed_student_id}:g{generation}").as_bytes());
    let digest = hasher.finalize();

    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    bytes[6] = (bytes[6] & 0x0f) | 0x50;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    bytes
}

#[cfg(target_os = "macos")]
fn macos_supports_persistent_data_store() -> bool {
    static SUPPORTED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *SUPPORTED.get_or_init(|| {
        std::process::Command::new("sw_vers")
            .arg("-productVersion")
            .output()
            .ok()
            .filter(|out| out.status.success())
            .and_then(|out| String::from_utf8(out.stdout).ok())
            .map(|ver| parse_macos_supports_persistent_data_store(&ver))
            .unwrap_or(false)
    })
}

#[cfg(any(desktop, test))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct PendingCleanupReport {
    purged: usize,
    remaining: usize,
}

#[cfg(any(desktop, test))]
fn extract_folder_hash_and_gen(folder_name: &str) -> Option<(&str, u64)> {
    if !is_valid_profile_folder_name(folder_name) {
        return None;
    }
    if folder_name.len() == 32 {
        return Some((folder_name, 0));
    }
    let (hash_part, gen_part) = folder_name.split_once("-g")?;
    let generation = gen_part.parse::<u64>().ok()?;
    Some((hash_part, generation))
}

#[cfg(any(desktop, test))]
fn atomic_write_json<T: Serialize + ?Sized>(
    profiles_root: &Path,
    file_name: &str,
    value: &T,
) -> Result<(), String> {
    std::fs::create_dir_all(profiles_root)
        .map_err(|e| format!("创建应用中心容器根目录失败: {e}"))?;
    let payload =
        serde_json::to_vec_pretty(value).map_err(|e| format!("序列化容器元数据失败: {e}"))?;
    let target = profiles_root.join(file_name);
    let tmp = profiles_root.join(format!("{file_name}.tmp"));
    if std::fs::write(&tmp, &payload).is_ok() && std::fs::rename(&tmp, &target).is_ok() {
        return Ok(());
    }
    let _ = std::fs::remove_file(&tmp);
    std::fs::write(&target, &payload).map_err(|e| format!("写入容器元数据失败: {e}"))
}

#[cfg(any(desktop, test))]
fn read_generations_unlocked(profiles_root: &Path) -> BTreeMap<String, u64> {
    std::fs::read_to_string(profiles_root.join(GENERATIONS_FILE_NAME))
        .ok()
        .and_then(|raw| serde_json::from_str::<BTreeMap<String, u64>>(&raw).ok())
        .map(|map| {
            map.into_iter()
                .filter(|(k, _)| is_valid_hash32(k))
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(any(desktop, test))]
fn write_generations_unlocked(
    profiles_root: &Path,
    generations: &BTreeMap<String, u64>,
) -> Result<(), String> {
    let filtered: BTreeMap<&String, u64> = generations
        .iter()
        .filter(|(k, _)| is_valid_hash32(k))
        .map(|(k, v)| (k, *v))
        .collect();
    atomic_write_json(profiles_root, GENERATIONS_FILE_NAME, &filtered)
}

#[cfg(any(desktop, test))]
fn read_pending_deletes_unlocked(profiles_root: &Path) -> (BTreeSet<String>, bool) {
    let Ok(raw) = std::fs::read_to_string(profiles_root.join(PENDING_DELETE_FILE_NAME)) else {
        return (BTreeSet::new(), false);
    };
    let Ok(entries) = serde_json::from_str::<Vec<String>>(&raw) else {
        return (BTreeSet::new(), true);
    };
    let mut valid = BTreeSet::new();
    let mut had_invalid = false;
    for item in entries {
        if is_valid_profile_folder_name(&item) {
            valid.insert(item);
        } else {
            had_invalid = true;
        }
    }
    (valid, had_invalid)
}

#[cfg(any(desktop, test))]
fn write_pending_deletes_unlocked(
    profiles_root: &Path,
    pending: &BTreeSet<String>,
) -> Result<(), String> {
    let filtered: Vec<&String> = pending
        .iter()
        .filter(|item| is_valid_profile_folder_name(item))
        .collect();
    let target = profiles_root.join(PENDING_DELETE_FILE_NAME);
    if filtered.is_empty() {
        if target.exists() {
            let _ = std::fs::remove_file(&target);
        }
        return Ok(());
    }
    atomic_write_json(profiles_root, PENDING_DELETE_FILE_NAME, &filtered)
}

#[cfg(any(desktop, test))]
fn lock_metadata() -> std::sync::MutexGuard<'static, ()> {
    PROFILE_METADATA_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[cfg(any(desktop, test))]
fn current_student_generation(app_data_dir: &Path, hash32: &str) -> u64 {
    let _guard = lock_metadata();
    read_generations_unlocked(&app_data_dir.join(PROFILES_DIR_NAME))
        .get(hash32)
        .copied()
        .unwrap_or(0)
}

#[cfg(any(target_os = "windows", target_os = "linux", test))]
fn prepare_persistent_profile_dir(
    app_data_dir: &Path,
    hash32: &str,
    generation: u64,
) -> Result<PathBuf, String> {
    if app_data_dir.as_os_str().is_empty() {
        return Err("应用数据目录路径为空".to_string());
    }
    let folder_name = format_profile_folder_name(hash32, generation)?;
    let profiles_root = app_data_dir.join(PROFILES_DIR_NAME);
    let profile_dir = profiles_root.join(&folder_name);
    if profile_dir.parent() != Some(profiles_root.as_path())
        || profile_dir == app_data_dir
        || profile_dir == profiles_root
    {
        return Err("应用中心隔离目录路径校验未通过".to_string());
    }

    std::fs::create_dir_all(&profile_dir)
        .map_err(|e| format!("创建应用中心隔离数据目录失败: {e}"))?;

    let canon_root = std::fs::canonicalize(&profiles_root)
        .map_err(|e| format!("规范化应用中心隔离根目录失败: {e}"))?;
    let canon_profile = std::fs::canonicalize(&profile_dir)
        .map_err(|e| format!("规范化应用中心隔离目录失败: {e}"))?;
    if !canon_profile.starts_with(&canon_root) || canon_profile == canon_root {
        return Err("应用中心隔离目录越界，拒绝挂载".to_string());
    }
    if let Ok(canon_app_data) = std::fs::canonicalize(app_data_dir) {
        if canon_profile == canon_app_data {
            return Err("应用中心隔离目录禁止与主窗口数据目录重合".to_string());
        }
    }

    Ok(profile_dir)
}

#[cfg(any(desktop, test))]
fn list_existing_valid_profile_folders(profiles_root: &Path) -> Vec<String> {
    let Ok(read_dir) = std::fs::read_dir(profiles_root) else {
        return Vec::new();
    };
    let mut folders = Vec::new();
    for entry in read_dir.flatten() {
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if is_valid_profile_folder_name(&name) {
            folders.push(name);
        }
    }
    folders.sort();
    folders
}

/// 旋转指定学号（或 `None` 时全部已知哈希）的代际号，并返回所有待物理删除的旧子目录名集合。
#[cfg(any(desktop, test))]
fn rotate_profile_generations_for_clear(
    app_data_dir: &Path,
    trimmed_student_id: Option<&str>,
) -> Result<BTreeSet<String>, String> {
    let _guard = lock_metadata();
    let profiles_root = app_data_dir.join(PROFILES_DIR_NAME);
    let mut generations = read_generations_unlocked(&profiles_root);
    let existing_folders = list_existing_valid_profile_folders(&profiles_root);
    let (pending_existing, _) = read_pending_deletes_unlocked(&profiles_root);

    let hashes_to_rotate: BTreeSet<String> = if let Some(sid) = trimmed_student_id {
        BTreeSet::from([compute_student_profile_hash(sid)])
    } else {
        let mut all: BTreeSet<String> = generations.keys().cloned().collect();
        for folder in existing_folders.iter().chain(pending_existing.iter()) {
            if let Some((folder_hash, _)) = extract_folder_hash_and_gen(folder) {
                all.insert(folder_hash.to_string());
            }
        }
        all
    };

    if hashes_to_rotate.is_empty() {
        return Ok(BTreeSet::new());
    }

    let mut targets = BTreeSet::new();
    let mut next_folders = BTreeSet::new();
    for hash32 in hashes_to_rotate {
        let prev_gen = generations.get(&hash32).copied().unwrap_or(0);
        let mut max_seen_gen = prev_gen;
        for folder in existing_folders.iter().chain(pending_existing.iter()) {
            if let Some((folder_hash, folder_gen)) = extract_folder_hash_and_gen(folder) {
                if folder_hash == hash32 {
                    max_seen_gen = max_seen_gen.max(folder_gen);
                    targets.insert(folder.clone());
                }
            }
        }
        if let Ok(prev_folder) = format_profile_folder_name(&hash32, prev_gen) {
            if profiles_root.join(&prev_folder).exists() || pending_existing.contains(&prev_folder)
            {
                targets.insert(prev_folder);
            }
        }
        let next_gen = max_seen_gen.saturating_add(1);
        next_folders.insert(format_profile_folder_name(&hash32, next_gen)?);
        generations.insert(hash32, next_gen);
    }

    for folder in next_folders {
        targets.remove(&folder);
    }
    write_generations_unlocked(&profiles_root, &generations)?;
    Ok(targets)
}

#[cfg(any(desktop, test))]
fn try_remove_validated_profile_child<F>(
    profiles_root: &Path,
    folder_name: &str,
    remove_dir_fn: &mut F,
) -> bool
where
    F: FnMut(&Path) -> std::io::Result<()>,
{
    if !is_valid_profile_folder_name(folder_name) {
        return true;
    }
    let target = profiles_root.join(folder_name);
    if target.parent() != Some(profiles_root) || target == profiles_root {
        return true;
    }
    let meta = match std::fs::symlink_metadata(&target) {
        Ok(meta) => meta,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return true,
        Err(_) => return false,
    };
    if meta.file_type().is_symlink() {
        // 拒绝递归跟随符号链接，仅尝试移除链接本身。
        let _ = std::fs::remove_file(&target).or_else(|_| std::fs::remove_dir(&target));
        return std::fs::symlink_metadata(&target).is_err();
    }
    if remove_dir_fn(&target).is_err() {
        return false;
    }
    std::fs::symlink_metadata(&target).is_err()
}

/// 尝试物理删除 `targets` 中的旧容器目录；若因文件锁残留，则写入 `.pending-delete.json` 标记延迟清理。
#[cfg(any(desktop, test))]
fn purge_or_defer_folders_with<F>(
    app_data_dir: &Path,
    targets: &BTreeSet<String>,
    mut remove_dir_fn: F,
) -> Result<bool, String>
where
    F: FnMut(&Path) -> std::io::Result<()>,
{
    if targets.is_empty() {
        return Ok(false);
    }
    let profiles_root = app_data_dir.join(PROFILES_DIR_NAME);
    let mut still_locked = BTreeSet::new();

    for folder in targets {
        if !is_valid_profile_folder_name(folder) {
            continue;
        }
        if !try_remove_validated_profile_child(&profiles_root, folder, &mut remove_dir_fn) {
            still_locked.insert(folder.clone());
        }
    }

    let _guard = lock_metadata();
    let (mut pending, _) = read_pending_deletes_unlocked(&profiles_root);
    for folder in targets {
        if still_locked.contains(folder) {
            pending.insert(folder.clone());
        } else {
            pending.remove(folder);
        }
    }
    write_pending_deletes_unlocked(&profiles_root, &pending)?;
    Ok(!still_locked.is_empty())
}

/// 扫描并清理 `app_data_dir/app-center-profiles/.pending-delete.json` 中已解锁的残留容器目录。
#[cfg(any(desktop, test))]
fn cleanup_pending_profiles_in_dir(app_data_dir: &Path) -> PendingCleanupReport {
    let profiles_root = app_data_dir.join(PROFILES_DIR_NAME);
    let (candidates, had_invalid) = {
        let _guard = lock_metadata();
        read_pending_deletes_unlocked(&profiles_root)
    };
    if had_invalid {
        log::warn!("app_center_window 忽略 .pending-delete.json 中未通过白名单校验的条目");
    }
    if candidates.is_empty() {
        if had_invalid {
            let _guard = lock_metadata();
            let _ = write_pending_deletes_unlocked(&profiles_root, &BTreeSet::new());
        }
        return PendingCleanupReport {
            purged: 0,
            remaining: 0,
        };
    }

    let mut purged = 0usize;
    let mut remaining_set = BTreeSet::new();
    for folder in &candidates {
        if try_remove_validated_profile_child(&profiles_root, folder, &mut |p| {
            std::fs::remove_dir_all(p)
        }) {
            purged += 1;
        } else {
            remaining_set.insert(folder.clone());
        }
    }

    let _guard = lock_metadata();
    let (mut current_pending, _) = read_pending_deletes_unlocked(&profiles_root);
    current_pending.retain(|item| !candidates.contains(item) || remaining_set.contains(item));
    current_pending.extend(remaining_set.iter().cloned());
    let _ = write_pending_deletes_unlocked(&profiles_root, &current_pending);
    PendingCleanupReport {
        purged,
        remaining: remaining_set.len(),
    }
}

/// 更新活跃容器作用域并返回是否发生了跨账号/跨代际切换（纯状态转移，便于单测验证）。
#[cfg(any(desktop, test))]
fn update_active_scope_slot(slot: &mut Option<String>, requested_scope: &str) -> bool {
    let changed = slot.as_deref() != Some(requested_scope);
    *slot = Some(requested_scope.to_string());
    changed
}

#[cfg(desktop)]
fn reconcile_active_profile_scope(requested_scope: &str) -> bool {
    let mut guard = ACTIVE_PROFILE_SCOPE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    update_active_scope_slot(&mut guard, requested_scope)
}

#[cfg(desktop)]
fn clear_active_profile_scope() {
    let mut guard = ACTIVE_PROFILE_SCOPE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    *guard = None;
}

#[cfg(desktop)]
fn destroy_all_app_center_windows(app: &AppHandle, clear_browsing_data: bool) -> usize {
    let mut closed = 0usize;
    for (label, target) in app.webview_windows() {
        if !is_app_center_window_label(&label) {
            continue;
        }
        if clear_browsing_data {
            let _ = target.clear_all_browsing_data();
        }
        // 使用 destroy 防止恶意页面通过 beforeunload 阻断退出清理。
        if target.destroy().is_ok() {
            closed += 1;
        }
    }
    closed
}

/// 冷启动兜底清理钩子（#1409）：扫描 `.pending-delete.json` 并移除上次因 Windows WebView2 文件锁残留的旧容器目录。
#[cfg(desktop)]
pub fn cleanup_pending_profiles_on_startup(app: &AppHandle) {
    if let Ok(app_data_dir) = app.path().app_data_dir() {
        let report = cleanup_pending_profiles_in_dir(&app_data_dir);
        if report.purged > 0 || report.remaining > 0 {
            log::info!(
                "app_center_window 冷启动清理残留容器完成 purged={} remaining={}",
                report.purged,
                report.remaining
            );
        }
    }
}

/// 非桌面平台冷启动清理空操作。
#[cfg(not(desktop))]
pub fn cleanup_pending_profiles_on_startup(_app: &AppHandle) {}

/// 纵深防御：仅允许主窗口（`"main"`）调用应用中心窗口命令。
fn ensure_main_window_caller(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("APP_CENTER_FORBIDDEN_WINDOW: 仅允许主窗口调用应用中心窗口命令".to_string());
    }
    Ok(())
}

#[cfg(desktop)]
fn sanitize_window_title(title: &str, app_id: &str) -> String {
    let cleaned: String = title
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(MAX_TITLE_CHARS)
        .collect();
    if cleaned.is_empty() {
        format!("{app_id} - Mini-HBUT")
    } else {
        cleaned
    }
}

#[cfg(desktop)]
fn forward_school_login_to_main(app: &AppHandle, app_id: &str, deeplink: &SchoolLoginDeepLink) {
    // 安全红线：日志只记录脱敏后的 request_id 前缀，绝不输出 code 或完整 URL。
    log::info!(
        "app_center_window 拦截并转发 school-login app_id={} request={}",
        app_id,
        deeplink.short_request_id()
    );
    let _ = app.emit_to(
        "main",
        APP_CENTER_SCHOOL_LOGIN_EVENT,
        json!({
            "appId": app_id,
            "url": deeplink.canonical_url,
        }),
    );
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
    } else if let Some(main_win) = app.get_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
    }
}

#[cfg(desktop)]
#[allow(dead_code)]
struct StudentProfileContext {
    app_data_dir: PathBuf,
    hash32: String,
    generation: u64,
}

#[cfg(desktop)]
fn resolve_student_scope(
    app: &AppHandle,
    normalized_sid: Option<&str>,
) -> Result<(String, Option<StudentProfileContext>), String> {
    let Some(sid) = normalized_sid else {
        return Ok(("incognito".to_string(), None));
    };
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("解析应用数据目录失败: {e}"))?;
    let hash32 = compute_student_profile_hash(sid);
    let generation = current_student_generation(&app_data_dir, &hash32);
    Ok((
        format!("{hash32}:g{generation}"),
        Some(StudentProfileContext {
            app_data_dir,
            hash32,
            generation,
        }),
    ))
}

/// 打开经审核第三方应用的桌面独立无权限子窗口（按学号隔离持久化容器 / 匿名回退 `incognito` + 导航拦截）。
#[cfg(desktop)]
#[tauri::command]
pub async fn app_center_open_window(
    window: WebviewWindow,
    app_id: String,
    title: String,
    launch_url: String,
    allowed_origins: Vec<String>,
    student_id: Option<String>,
) -> Result<AppCenterOpenWindowResult, String> {
    ensure_main_window_caller(&window)?;
    let app = window.app_handle().clone();

    let valid_id = validate_app_window_id(&app_id)?;
    let label = build_app_window_label(&valid_id)?;
    let normalized_sid = normalize_optional_student_id(student_id.as_deref())?;
    let allow_local = local_dev_origin_allowed();
    let target_url =
        validate_app_launch_url_with_local(&launch_url, &allowed_origins, allow_local)?;

    // 仅在 debug 本地联调开启时收集白名单内的 `http://127.0.0.1:<port>` origin，
    // 绝不放行任意明文 http（尤其是 4399 本地 Bridge）。
    let allowed_local_origins: Vec<String> = if allow_local {
        allowed_origins
            .iter()
            .filter_map(|origin| validate_bare_https_origin_with_local(origin, true).ok())
            .filter(|origin| origin.starts_with("http://127.0.0.1"))
            .collect()
    } else {
        Vec::new()
    };

    let (requested_scope, student_ctx) = resolve_student_scope(&app, normalized_sid.as_deref())?;

    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let persistent_profile_dir = match student_ctx.as_ref() {
        Some(ctx) => Some(prepare_persistent_profile_dir(
            &ctx.app_data_dir,
            &ctx.hash32,
            ctx.generation,
        )?),
        None => None,
    };

    #[cfg(target_os = "macos")]
    let persistent_macos_store_id = match (normalized_sid.as_deref(), student_ctx.as_ref()) {
        (Some(sid), Some(ctx)) if macos_supports_persistent_data_store() => {
            Some(compute_macos_data_store_identifier(sid, ctx.generation))
        }
        _ => None,
    };

    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    let _ = &student_ctx;

    // 跨账号窗口隔离守卫：若活跃作用域与当前请求不一致，立即销毁全部旧 `app-center-*` 窗口，绝不跨号复用。
    let scope_changed = reconcile_active_profile_scope(&requested_scope);
    if scope_changed {
        let destroyed = destroy_all_app_center_windows(&app, false);
        if destroyed > 0 {
            tokio::time::sleep(Duration::from_millis(120)).await;
        }
    }

    if !scope_changed {
        if let Some(existing) = app.get_webview_window(&label) {
            let _ = existing.unminimize();
            let _ = existing.show();
            if existing.set_focus().is_ok() {
                return Ok(AppCenterOpenWindowResult {
                    ok: true,
                    window_label: Some(label),
                    reused: Some(true),
                    fallback: None,
                    reason: None,
                });
            }
            let _ = existing.destroy();
            tokio::time::sleep(Duration::from_millis(120)).await;
        }
    } else if let Some(lingering) = app.get_webview_window(&label) {
        let _ = lingering.destroy();
        tokio::time::sleep(Duration::from_millis(120)).await;
    }

    let window_title = sanitize_window_title(&title, &valid_id);
    let app_for_nav = app.clone();
    let app_id_for_nav = valid_id.clone();

    let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(target_url))
        .title(window_title)
        .inner_size(DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT)
        .resizable(true);

    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let builder = match persistent_profile_dir {
        Some(profile_dir) => builder.data_directory(profile_dir),
        None => builder.incognito(true),
    };

    #[cfg(target_os = "macos")]
    let builder = match persistent_macos_store_id {
        Some(store_id) => builder.data_store_identifier(store_id),
        // macOS < 14 或未传学号时必须显式开启 incognito(true)，防止 wry 回退主窗口 defaultDataStore！
        None => builder.incognito(true),
    };

    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    let builder = builder.incognito(true);

    let created = builder
        .on_navigation(move |nav_url| {
            match classify_window_navigation(nav_url, &allowed_local_origins, allow_local) {
                NavigationDecision::Allow => true,
                NavigationDecision::ForwardSchoolLogin(deeplink) => {
                    forward_school_login_to_main(&app_for_nav, &app_id_for_nav, &deeplink);
                    false
                }
                NavigationDecision::Block => false,
            }
        })
        .build()
        .map_err(|e| format!("创建应用中心独立窗口失败: {e}"))?;

    let _ = created.set_focus();
    Ok(AppCenterOpenWindowResult {
        ok: true,
        window_label: Some(label),
        reused: Some(false),
        fallback: None,
        reason: None,
    })
}

/// 移动端不支持独立无权限桌面子窗口：校验参数后返回降级指示，由上层走系统隔离浏览器。
#[cfg(not(desktop))]
#[tauri::command]
pub async fn app_center_open_window(
    window: WebviewWindow,
    app_id: String,
    _title: String,
    launch_url: String,
    allowed_origins: Vec<String>,
    student_id: Option<String>,
) -> Result<AppCenterOpenWindowResult, String> {
    ensure_main_window_caller(&window)?;
    let _valid_id = validate_app_window_id(&app_id)?;
    let _normalized_sid = normalize_optional_student_id(student_id.as_deref())?;
    let _url = validate_app_launch_url(&launch_url, &allowed_origins)?;

    Ok(AppCenterOpenWindowResult {
        ok: false,
        window_label: None,
        reused: None,
        fallback: Some("external_browser".to_string()),
        reason: Some("desktop_window_unsupported".to_string()),
    })
}

/// 关闭全部 `app-center-*` 独立窗口并返回关闭数量（供登出 / 切换账号时立即清理第三方会话）。
#[cfg(desktop)]
#[tauri::command]
pub async fn app_center_close_all_windows(window: WebviewWindow) -> Result<usize, String> {
    ensure_main_window_caller(&window)?;
    let app = window.app_handle();
    let closed = destroy_all_app_center_windows(app, false);
    clear_active_profile_scope();
    Ok(closed)
}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn app_center_close_all_windows(window: WebviewWindow) -> Result<usize, String> {
    ensure_main_window_caller(&window)?;
    Ok(0)
}

/// 清空并销毁应用中心子窗口及对应学号（未传或空串时为全部已知账号）的持久化登录容器（#1409）。
#[cfg(desktop)]
#[tauri::command]
pub async fn app_center_clear_profile_data(
    window: WebviewWindow,
    student_id: Option<String>,
) -> Result<AppCenterClearProfileResult, String> {
    ensure_main_window_caller(&window)?;
    let normalized_sid = normalize_optional_student_id(student_id.as_deref())?;
    let app = window.app_handle().clone();

    let closed_windows = destroy_all_app_center_windows(&app, true);
    clear_active_profile_scope();

    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("解析应用数据目录失败: {e}"))?;

    // 先原子递增代际号：即便用户在 WebView2 释放文件锁前立刻重开窗口，也会落入全新 `-g<gen+1>` 目录。
    let targets = rotate_profile_generations_for_clear(&app_data_dir, normalized_sid.as_deref())?;

    tokio::time::sleep(Duration::from_millis(120)).await;

    let deferred_cleanup =
        purge_or_defer_folders_with(&app_data_dir, &targets, |p| std::fs::remove_dir_all(p))?;

    if deferred_cleanup {
        let retry_app_data = app_data_dir.clone();
        tauri::async_runtime::spawn(async move {
            for delay_ms in [600u64, 1400u64] {
                tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                let report = cleanup_pending_profiles_in_dir(&retry_app_data);
                if report.remaining == 0 {
                    break;
                }
            }
        });
    }

    Ok(AppCenterClearProfileResult {
        ok: true,
        closed_windows,
        cleared: true,
        deferred_cleanup,
    })
}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn app_center_clear_profile_data(
    window: WebviewWindow,
    student_id: Option<String>,
) -> Result<AppCenterClearProfileResult, String> {
    ensure_main_window_caller(&window)?;
    let _normalized_sid = normalize_optional_student_id(student_id.as_deref())?;
    Ok(AppCenterClearProfileResult {
        ok: true,
        closed_windows: 0,
        cleared: false,
        deferred_cleanup: false,
    })
}

/// 列出当前已打开的 `app-center-*` 窗口 label（按字典序返回）。
#[cfg(desktop)]
#[tauri::command]
pub async fn app_center_list_windows(window: WebviewWindow) -> Result<Vec<String>, String> {
    ensure_main_window_caller(&window)?;
    let app = window.app_handle();

    let mut labels: Vec<String> = app
        .webview_windows()
        .into_keys()
        .filter(|label| is_app_center_window_label(label.as_str()))
        .collect();
    labels.sort();
    Ok(labels)
}

#[cfg(not(desktop))]
#[tauri::command]
pub async fn app_center_list_windows(window: WebviewWindow) -> Result<Vec<String>, String> {
    ensure_main_window_caller(&window)?;
    Ok(Vec::new())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    const VALID_REQUEST_ID: &str = "slr_AbCdEfGhIjKlMnOpQrStUv";
    const VALID_CODE: &str = "0123456789abcdefABCDEF";

    #[test]
    fn validates_app_window_id_and_label_never_equals_main() {
        // 合法 ID（含边界长度 2 与 64，以及特殊值 "main"）
        assert_eq!(validate_app_window_id("ab").unwrap(), "ab");
        assert_eq!(validate_app_window_id("0-demo_1").unwrap(), "0-demo_1");
        let max_id = format!("a{}", "b".repeat(63));
        assert_eq!(max_id.len(), 64);
        assert_eq!(validate_app_window_id(&max_id).unwrap(), max_id);

        // 即使 app_id 是 "main"，生成的窗口 label 仍为 "app-center-main"，永不等于 "main"
        let main_label = build_app_window_label("main").unwrap();
        assert_eq!(main_label, "app-center-main");
        assert_ne!(main_label, "main");
        assert!(is_app_center_window_label(&main_label));
        assert!(!is_app_center_window_label("main"));
        assert!(!is_app_center_window_label("more-module-demo"));

        // 非法 ID：过短、过长、大写、非法首字符、非法符号、路径穿越、空白
        let too_long = "a".repeat(65);
        for invalid in ["", "a", too_long.as_str(), "App1", "-abc", "_abc"]
            .into_iter()
            .chain(["ab/cd", "ab..cd", "ab cd", " ab", "ab\n", "ab.cd"])
        {
            assert!(validate_app_window_id(invalid).is_err());
            assert!(build_app_window_label(invalid).is_err());
        }
    }

    #[test]
    fn validates_bare_https_origins_strictly() {
        assert_eq!(
            validate_bare_https_origin_with_local("https://app.example.com", false).unwrap(),
            "https://app.example.com"
        );
        assert_eq!(
            validate_bare_https_origin_with_local("https://app.example.com:8443", false).unwrap(),
            "https://app.example.com:8443"
        );
        assert_eq!(
            validate_bare_https_origin_with_local("https://app.example.com:443", false).unwrap(),
            "https://app.example.com"
        );

        // 默认模式拒绝 http / 通配符 / 大写 host / path / query / hash / userinfo / 空白
        let bad_origins = "*|https://*|https://*.example.com|http://app.example.com|\
            http://127.0.0.1:5173|https://APP.example.com|https://app.example.com/|\
            https://app.example.com/path|https://app.example.com?a=1|https://app.example.com?|\
            https://app.example.com#frag|https://app.example.com#|https://user:pass@app.example.com|\
            https://user@app.example.com|https://@app.example.com|https://app.example.com:0|\
            https://app.example.com:0443|javascript:alert(1)|file:///etc/passwd|tauri://localhost";
        for invalid in bad_origins
            .split('|')
            .chain(["", " https://app.example.com"])
        {
            assert!(validate_bare_https_origin_with_local(invalid, false).is_err());
        }

        // debug 显式允许本地联调时仅放行 http://127.0.0.1:<port>
        assert_eq!(
            validate_bare_https_origin_with_local("http://127.0.0.1:5173", true).unwrap(),
            "http://127.0.0.1:5173"
        );
        assert!(validate_bare_https_origin_with_local("http://127.0.0.1", true).is_err());
        assert!(validate_bare_https_origin_with_local("http://localhost:5173", true).is_err());
        assert!(validate_bare_https_origin_with_local("http://example.com:8080", true).is_err());
        assert!(validate_bare_https_origin_with_local("http://127.0.0.1:5173/app", true).is_err());
    }

    #[test]
    fn validates_app_launch_url_fail_closed() {
        let allowlist = vec![
            "https://app.example.com".to_string(),
            "https://sub.example.com:8443".to_string(),
        ];

        // 精确命中白名单
        let ok_url = validate_app_launch_url_with_local(
            "https://app.example.com/home?tab=1",
            &allowlist,
            false,
        )
        .unwrap();
        assert_eq!(ok_url.as_str(), "https://app.example.com/home?tab=1");

        let ok_port_url = validate_app_launch_url_with_local(
            "https://sub.example.com:8443/index.html",
            &allowlist,
            false,
        )
        .unwrap();
        assert_eq!(ok_port_url.port(), Some(8443));

        // 空 allowed_origins 或白名单含通配符 / path 一律 fail closed 拒绝
        assert!(
            validate_app_launch_url_with_local("https://app.example.com/", &[], false).is_err()
        );
        for bad_allow in ["*", "https://*.example.com", "https://app.example.com/path"] {
            assert!(validate_app_launch_url_with_local(
                "https://app.example.com/",
                &[bad_allow.to_string()],
                false
            )
            .is_err());
        }

        // 跨 origin / 跨端口 / http / userinfo / 危险 scheme 一律拒绝
        let bad_launches = "https://evil.example.com/|https://app.example.com.evil.com/|\
            https://app.example.com:8443/|http://app.example.com/|https://user:pass@app.example.com/|\
            https://app.example.com@evil.example.com/|https://@app.example.com/|javascript:alert(1)|\
            file:///C:/Windows/win.ini|tauri://localhost/index.html|data:text/html,<h1>x</h1>";
        for bad_launch in bad_launches
            .split('|')
            .chain(["https://app.example.com/\nfoo"])
        {
            assert!(validate_app_launch_url_with_local(bad_launch, &allowlist, false).is_err());
        }

        // 本地联调模式仅接受精确命中的 http://127.0.0.1:<port>
        let local_allow = vec!["http://127.0.0.1:5173".to_string()];
        assert!(validate_app_launch_url_with_local(
            "http://127.0.0.1:5173/app",
            &local_allow,
            true
        )
        .is_ok());
        assert!(validate_app_launch_url_with_local(
            "http://127.0.0.1:4399/api/grades",
            &local_allow,
            true
        )
        .is_err());
    }

    #[test]
    fn extracts_and_redacts_school_login_deeplink() {
        let valid_url =
            format!("minihbut://school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}");
        let parsed = extract_school_login_deeplink(&valid_url).expect("应识别合法 school-login");
        assert_eq!(parsed.request_id, VALID_REQUEST_ID);
        assert_eq!(parsed.canonical_url, valid_url);
        assert_eq!(parsed.short_request_id(), "slr_AbCd…");

        // Debug 输出绝对不得包含 code
        let debug_repr = format!("{parsed:?}");
        assert!(!debug_repr.contains(VALID_CODE), "{debug_repr}");
        assert!(debug_repr.contains("<redacted>"), "{debug_repr}");

        // 带末尾斜杠与无关额外参数时归一剥离无关参数
        let noisy = format!(
            "minihbut://school-login/?request_id={VALID_REQUEST_ID}&code={VALID_CODE}&evil=1#hash"
        );
        let cleaned = extract_school_login_deeplink(&noisy).expect("应接受规范化路径");
        assert_eq!(cleaned.canonical_url, valid_url);

        // 恶意或畸形 URL 一律拒绝
        let oversized = format!(
            "minihbut://school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}&pad={}",
            "x".repeat(MAX_DEEPLINK_LEN)
        );
        for invalid in [
            String::new(),
            format!("https://school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"),
            format!("javascript://school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"),
            format!("minihbut://attacker:pw@school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"),
            format!("minihbut://@school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"),
            format!("minihbut://identity?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"),
            format!("minihbut://school-login/evil?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"),
            format!("minihbut://school-login:80?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"),
            format!("minihbut://school-login?request_id={VALID_REQUEST_ID}"),
            format!("minihbut://school-login?code={VALID_CODE}"),
            format!("minihbut://school-login?request_id=slr_short&code={VALID_CODE}"),
            format!("minihbut://school-login?request_id={VALID_REQUEST_ID}&code=short"),
            format!("minihbut://school-login?request_id={VALID_REQUEST_ID}&request_id={VALID_REQUEST_ID}&code={VALID_CODE}"),
            oversized,
        ] {
            assert!(extract_school_login_deeplink(&invalid).is_none());
        }
    }

    #[test]
    fn classifies_navigation_targets_safely() {
        let casdoor = Url::parse("https://mini.hbut.site/authorize?client_id=demo").unwrap();
        assert_eq!(
            classify_window_navigation(&casdoor, &[], false),
            NavigationDecision::Allow
        );

        let school_login = Url::parse(&format!(
            "minihbut://school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"
        ))
        .unwrap();
        assert!(matches!(
            classify_window_navigation(&school_login, &[], false),
            NavigationDecision::ForwardSchoolLogin(_)
        ));

        let blocked_urls = "javascript:alert(1)|file:///C:/Windows/win.ini|tauri://localhost/index.html|\
            data:text/html,<script>alert(1)</script>|blob:https://app.example.com/123|about:blank|\
            http://127.0.0.1:4399/api/grades|http://example.com/|https://user:pass@mini.hbut.site/authorize|\
            minihbut://identity?request_id=ar_12345678&handoff=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa|\
            minihbut://school-login?request_id=bad&code=bad";
        for blocked in blocked_urls.split('|') {
            assert_eq!(
                classify_window_navigation(&Url::parse(blocked).unwrap(), &[], false),
                NavigationDecision::Block
            );
        }

        let local_allow = vec!["http://127.0.0.1:5173".to_string()];
        let ok_local = Url::parse("http://127.0.0.1:5173/callback?code=1").unwrap();
        let bridge_local = Url::parse("http://127.0.0.1:4399/api/grades").unwrap();
        assert_eq!(
            classify_window_navigation(&ok_local, &local_allow, true),
            NavigationDecision::Allow
        );
        assert_eq!(
            classify_window_navigation(&bridge_local, &local_allow, true),
            NavigationDecision::Block
        );
    }

    #[test]
    fn validates_student_id_and_isolates_hashed_profiles_without_plaintext() {
        for empty in [None, Some(""), Some("   ")] {
            assert_eq!(normalize_optional_student_id(empty).unwrap(), None);
        }
        let norm = |s| normalize_optional_student_id(Some(s)).unwrap();
        assert_eq!(norm(" 2024011001 ").as_deref(), Some("2024011001"));
        assert_eq!(norm("ab").as_deref(), Some("ab"));
        let max_sid = "9".repeat(64);
        assert_eq!(norm(&max_sid), Some(max_sid));

        let too_long = "1".repeat(65);
        for bad in ["a", too_long.as_str(), "2024 011001", "2024\n011001"]
            .into_iter()
            .chain(["2024\x00", "\x07", "学号2024"])
        {
            let err = normalize_optional_student_id(Some(bad)).unwrap_err();
            assert!(!err.contains(bad.trim()), "错误消息不得回显原始学号: {err}");
        }

        let (sid_a, sid_b) = ("2024011001", "2024011002");
        let (hash_a, hash_b) = (
            compute_student_profile_hash(sid_a),
            compute_student_profile_hash(sid_b),
        );
        assert_eq!(hash_a, compute_student_profile_hash(sid_a));
        assert_ne!(hash_a, hash_b);
        assert!(is_valid_hash32(&hash_a) && is_valid_hash32(&hash_b));
        assert!(!hash_a.contains(sid_a) && !hash_b.contains(sid_b));

        let temp = tempfile::tempdir().unwrap();
        let dir_a = prepare_persistent_profile_dir(temp.path(), &hash_a, 0).unwrap();
        let dir_b = prepare_persistent_profile_dir(temp.path(), &hash_b, 0).unwrap();
        assert!(
            dir_a != dir_b
                && dir_a != temp.path()
                && dir_a.starts_with(temp.path().join(PROFILES_DIR_NAME))
        );

        // 触发代际写入与延迟删除落盘，校验磁盘路径与全部 JSON 元数据均不含明文学号
        let rotated_a = rotate_profile_generations_for_clear(temp.path(), Some(sid_a)).unwrap();
        let lock_err = || {
            Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "locked",
            ))
        };
        assert!(purge_or_defer_folders_with(temp.path(), &rotated_a, |_| lock_err()).unwrap());

        for entry in std::fs::read_dir(temp.path().join(PROFILES_DIR_NAME)).unwrap() {
            let entry = entry.unwrap();
            let file_name = entry.file_name().into_string().unwrap();
            assert!(!file_name.contains(sid_a) && !file_name.contains(sid_b));
            if entry.file_type().unwrap().is_file() {
                let body = std::fs::read_to_string(entry.path()).unwrap();
                assert!(!body.contains(sid_a) && !body.contains(sid_b));
            }
        }
    }

    #[test]
    fn rotates_generation_defers_locked_dir_and_purges_safely_on_startup() {
        let temp = tempfile::tempdir().unwrap();
        let (sid_a, sid_b) = ("2024011001", "2024011002");
        let (hash_a, hash_b) = (
            compute_student_profile_hash(sid_a),
            compute_student_profile_hash(sid_b),
        );

        assert_eq!(current_student_generation(temp.path(), &hash_a), 0);
        let gen0_dir = prepare_persistent_profile_dir(temp.path(), &hash_a, 0).unwrap();
        std::fs::write(gen0_dir.join("Cookies"), b"sso=token_a").unwrap();
        let dir_b_gen0 = prepare_persistent_profile_dir(temp.path(), &hash_b, 0).unwrap();
        std::fs::write(dir_b_gen0.join("Cookies"), b"sso=token_b").unwrap();

        let targets = rotate_profile_generations_for_clear(temp.path(), Some(sid_a)).unwrap();
        assert!(targets.contains(&hash_a) && current_student_generation(temp.path(), &hash_a) == 1);
        let lock_err = || {
            Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "locked",
            ))
        };
        assert!(purge_or_defer_folders_with(temp.path(), &targets, |_| lock_err()).unwrap());
        assert!(gen0_dir.exists());

        let gen1_dir = prepare_persistent_profile_dir(temp.path(), &hash_a, 1).unwrap();
        assert!(
            gen1_dir.ends_with(format!("{hash_a}-g1")) && gen1_dir.exists() && dir_b_gen0.exists()
        );

        let outside_sentinel = temp.path().join("outside_sentinel");
        std::fs::create_dir_all(&outside_sentinel).unwrap();
        let profiles_root = temp.path().join(PROFILES_DIR_NAME);
        let tampered = serde_json::json!([
            hash_a,
            "../outside_sentinel",
            "..\\outside_sentinel",
            "nested/evil",
            "nested\\evil",
            ".generations.json",
            "UPPERCASE0123456789abcdef01234567"
        ]);
        std::fs::write(
            profiles_root.join(PENDING_DELETE_FILE_NAME),
            tampered.to_string(),
        )
        .unwrap();

        let report = cleanup_pending_profiles_in_dir(temp.path());
        assert_eq!((report.purged, report.remaining), (1, 0));
        assert!(!gen0_dir.exists() && gen1_dir.exists() && outside_sentinel.exists());
        assert!(!profiles_root.join(PENDING_DELETE_FILE_NAME).exists());

        let all_targets = rotate_profile_generations_for_clear(temp.path(), None).unwrap();
        assert!(all_targets.contains(&format!("{hash_a}-g1")) && all_targets.contains(&hash_b));
        assert_eq!(current_student_generation(temp.path(), &hash_a), 2);
        assert_eq!(current_student_generation(temp.path(), &hash_b), 1);
        let all_deferred =
            purge_or_defer_folders_with(temp.path(), &all_targets, |p| std::fs::remove_dir_all(p))
                .unwrap();
        assert!(!all_deferred && !gen1_dir.exists() && !dir_b_gen0.exists());

        let mut active_scope = None;
        let scope_a = format!("{hash_a}:g0");
        let scope_b = format!("{hash_b}:g0");
        assert!(update_active_scope_slot(&mut active_scope, &scope_a));
        assert!(!update_active_scope_slot(&mut active_scope, &scope_a));
        assert!(update_active_scope_slot(&mut active_scope, &scope_b));
        assert!(update_active_scope_slot(&mut active_scope, "incognito"));
    }

    #[test]
    fn parses_macos_version_and_derives_rfc4122_store_identifier() {
        for supported in ["14.0", "14.6.1", "15.1", "15.0\n", "16.2.0"] {
            assert!(
                parse_macos_supports_persistent_data_store(supported),
                "{supported:?}"
            );
        }
        for fallback in "13.6.9|13.0|12.7|11.7.10||  |14.x|14..1|v14.0|darwin".split('|') {
            assert!(
                !parse_macos_supports_persistent_data_store(fallback),
                "{fallback:?}"
            );
        }

        let id_a_g0 = compute_macos_data_store_identifier("2024011001", 0);
        let id_a_g1 = compute_macos_data_store_identifier("2024011001", 1);
        let id_b_g0 = compute_macos_data_store_identifier("2024011002", 0);
        assert_eq!(
            id_a_g0,
            compute_macos_data_store_identifier("2024011001", 0)
        );
        assert!(id_a_g0 != id_a_g1 && id_a_g0 != id_b_g0);
        assert_eq!((id_a_g0[6] >> 4, id_a_g0[8] >> 6), (0x5, 0b10));
    }
}
