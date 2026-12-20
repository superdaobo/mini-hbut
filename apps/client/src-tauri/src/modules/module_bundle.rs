use crate::ports::ModuleHost;
use serde::{Deserialize, Serialize};
#[cfg(test)]
use sha2::{Digest, Sha256};
use std::fs;
mod archive;
mod download;
use std::path::{Component, Path, PathBuf};
#[cfg(desktop)]
use std::time::Duration;
use tauri::{AppHandle, Manager};

#[cfg(desktop)]
use tauri::{WebviewUrl, WebviewWindowBuilder};

const DEFAULT_BRIDGE_PORT: u16 = 4399;
/// #1165 T04：模块静态内容独立端口（与业务 API 不同 origin）。
/// 该端口由 `http_server` 单独监听，只提供 `/module_bundle/content/*`。
const DEFAULT_MODULE_CONTENT_PORT: u16 = 4398;
pub(crate) const MODULE_CACHE_ROOT: &str = "more_modules";
const REMOTE_MODULE_CDN_HOST: &str = "hbut.6661111.xyz";
const LOCAL_MODULE_REDIRECT_ENV: &str = "HBUT_DEBUG_LOCAL_MODULE_REDIRECT";
const CACHE_META_FILE: &str = ".module-cache-meta.json";

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ModuleBundlePrepareRequest {
    #[serde(default)]
    pub channel: String,
    #[serde(alias = "moduleId")]
    pub module_id: String,
    pub version: String,
    #[serde(alias = "packageUrl")]
    pub package_url: String,
    #[serde(default, alias = "packageUrls")]
    pub package_urls: Vec<String>,
    #[serde(default, alias = "packageSha256")]
    pub package_sha256: String,
    #[serde(default, alias = "minCompatibleVersion")]
    pub min_compatible_version: String,
    #[serde(default, alias = "entryPath")]
    pub entry_path: String,
    #[serde(default, alias = "moduleName")]
    pub module_name: String,
    /// 前端取到的原始清单。正式构建必须签名。
    #[serde(default)]
    pub manifest: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ModuleBundlePrepareResult {
    pub channel: String,
    pub module_id: String,
    pub module_name: String,
    pub version: String,
    pub entry_path: String,
    pub preview_url: String,
    pub cache_dir: String,
    pub bundle_path: String,
    pub min_compatible_version: String,
    pub source: String,
    /// #1166 T05：清单是否通过发布者验签。`false` 时模块不得获得任何敏感能力。
    pub trusted: bool,
    /// 只返回已验签清单声明的范围，未签名预览始终为空。
    pub permissions: Vec<String>,
    /// 通过验签时的发布者 key_id（未签名为空）。
    #[serde(skip_serializing_if = "String::is_empty")]
    pub publisher_key_id: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
struct ModuleBundleCacheMetadata {
    version: String,
    package_sha256: String,
    min_compatible_version: String,
    entry_path: String,
    /// #1166 T05：缓存命中时必须重新验签，因此把清单原样存下来。
    #[serde(default)]
    manifest: Option<serde_json::Value>,
    #[serde(default)]
    release_seq: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct OpenModuleBundleWindowRequest {
    #[serde(flatten)]
    pub prepare: ModuleBundlePrepareRequest,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub width: Option<f64>,
    #[serde(default)]
    pub height: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct OpenModuleBundleWindowResult {
    #[serde(flatten)]
    pub prepared: ModuleBundlePrepareResult,
    pub window_label: String,
}

fn bridge_port() -> u16 {
    std::env::var("HBUT_HTTP_BRIDGE_PORT")
        .ok()
        .and_then(|v| v.trim().parse::<u16>().ok())
        .unwrap_or(DEFAULT_BRIDGE_PORT)
}

/// 模块内容端口（#1165 T04）。必须与 Bridge 端口不同 —— 否则模块页面与业务 API
/// 同源，同源即可读响应体，隔离失效。相同或非法时回退到默认内容端口。
pub fn module_content_port() -> u16 {
    let configured = std::env::var("HBUT_MODULE_CONTENT_PORT")
        .ok()
        .and_then(|value| value.trim().parse::<u16>().ok())
        .filter(|port| *port != 0);
    resolve_module_content_port(configured, bridge_port())
}

/// 纯函数版本（便于单测）：内容端口必须与 Bridge 端口不同，否则隔离失效。
fn resolve_module_content_port(configured: Option<u16>, bridge_port: u16) -> u16 {
    match configured {
        // 显式配置且与 Bridge 端口不同 → 采用
        Some(port) if port != bridge_port => port,
        // 显式配置但与 Bridge 相同 → 拒绝该配置（如果直接沿用会让模块与 API 同源）
        Some(_) => {
            eprintln!("[T04] HBUT_MODULE_CONTENT_PORT 与 Bridge 端口相同，已回退到默认内容端口");
            if DEFAULT_MODULE_CONTENT_PORT == bridge_port {
                DEFAULT_MODULE_CONTENT_PORT + 1
            } else {
                DEFAULT_MODULE_CONTENT_PORT
            }
        }
        None => {
            if DEFAULT_MODULE_CONTENT_PORT == bridge_port {
                DEFAULT_MODULE_CONTENT_PORT + 1
            } else {
                DEFAULT_MODULE_CONTENT_PORT
            }
        }
    }
}

fn normalize_channel(raw: &str) -> Result<String, String> {
    let value = raw.trim().to_ascii_lowercase();
    if value.is_empty() || value == "main" {
        return Ok("main".to_string());
    }
    if value == "dev" {
        return Ok("dev".to_string());
    }
    if value == "latest" {
        // 共享最新包只影响远端下载地址；原生缓存命名仍复用既有稳定通道。
        return Ok("main".to_string());
    }
    Err("channel 仅支持 main 或 dev".to_string())
}

fn sanitize_storage_segment(raw: &str, field: &str) -> Result<String, String> {
    let value = raw.trim();
    if value.is_empty() {
        return Err(format!("{} 不能为空", field));
    }
    if value.starts_with('.')
        || !value
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.'))
    {
        return Err(format!("{} 包含非法字符", field));
    }
    Ok(value.to_string())
}

fn sanitize_optional_storage_segment(raw: &str, field: &str) -> Result<String, String> {
    if raw.trim().is_empty() {
        return Ok(String::new());
    }
    sanitize_storage_segment(raw, field)
}

fn sanitize_window_label(raw: &str) -> String {
    let mut label = raw
        .trim()
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_') {
                ch.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect::<String>();
    while label.contains("--") {
        label = label.replace("--", "-");
    }
    label.trim_matches('-').to_string()
}

fn normalize_relative_path(raw: &str, default_value: &str) -> Result<String, String> {
    let value = raw.trim();
    let normalized = if value.is_empty() {
        default_value.to_string()
    } else {
        value.replace('\\', "/")
    };
    let trimmed = normalized.trim_start_matches('/').trim();
    if trimmed.is_empty() {
        return Ok(default_value.to_string());
    }
    let path = Path::new(trimmed);
    for component in path.components() {
        match component {
            Component::Normal(_) => {}
            _ => return Err("路径包含非法片段".to_string()),
        }
    }
    Ok(trimmed.to_string())
}

#[cfg(test)]
fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|b| format!("{:02x}", b)).collect()
}

fn module_cache_dir_in(
    cache_root: &Path,
    channel: &str,
    module_id: &str,
    version: &str,
) -> PathBuf {
    cache_root.join(channel).join(module_id).join(version)
}

fn candidate_entry_paths(requested: &str) -> Vec<String> {
    let mut candidates = Vec::new();
    for value in [
        requested.to_string(),
        format!("site/{}", requested),
        "index.html".to_string(),
        "site/index.html".to_string(),
    ] {
        if value.is_empty() || candidates.iter().any(|item| item == &value) {
            continue;
        }
        candidates.push(value);
    }
    candidates
}

fn locate_entry_path(root: &Path, requested: &str) -> Result<String, String> {
    for candidate in candidate_entry_paths(requested) {
        if root.join(&candidate).is_file() {
            return Ok(candidate);
        }
    }
    Err(format!(
        "模块入口不存在：{}",
        root.join(requested).display()
    ))
}

fn build_preview_url(channel: &str, module_id: &str, version: &str, entry_path: &str) -> String {
    // #1165 T04：模块内容走独立端口 —— 模块 origin 与业务 API origin 分离，
    // 模块即使想同源读取桥响应也做不到（浏览器层面跨源 + 桥仍只认令牌）。
    format!(
        "http://127.0.0.1:{}/module_bundle/content/{}/{}/{}/{}",
        module_content_port(),
        channel,
        module_id,
        version,
        entry_path
    )
}

fn cache_meta_path(cache_dir: &Path) -> PathBuf {
    cache_dir.join(CACHE_META_FILE)
}

fn read_cache_metadata(cache_dir: &Path) -> Option<ModuleBundleCacheMetadata> {
    archive::read_metadata(cache_dir)
}

fn write_cache_metadata(
    cache_dir: &Path,
    metadata: &ModuleBundleCacheMetadata,
) -> Result<(), String> {
    let text = serde_json::to_string_pretty(metadata)
        .map_err(|e| format!("序列化模块缓存元信息失败: {}", e))?;
    fs::write(cache_meta_path(cache_dir), text)
        .map_err(|e| format!("写入模块缓存元信息失败: {}", e))
}

fn resolve_cached_entry_path(
    cache_dir: &Path,
    requested_entry: &str,
    expected_sha: &str,
    min_compatible_version: &str,
) -> Option<String> {
    let entry_path = locate_entry_path(cache_dir, requested_entry).ok()?;
    if expected_sha.is_empty() && min_compatible_version.is_empty() {
        return Some(entry_path);
    }

    let metadata = read_cache_metadata(cache_dir)?;
    if !expected_sha.is_empty()
        && !metadata
            .package_sha256
            .trim()
            .eq_ignore_ascii_case(expected_sha.trim())
    {
        return None;
    }
    if metadata.min_compatible_version.trim() != min_compatible_version.trim() {
        return None;
    }
    if !metadata.entry_path.trim().is_empty() && metadata.entry_path.trim() != entry_path {
        return None;
    }
    Some(entry_path)
}

fn local_dev_module_redirect_enabled() -> bool {
    if !cfg!(debug_assertions) {
        return false;
    }
    match std::env::var(LOCAL_MODULE_REDIRECT_ENV) {
        Ok(value) => matches!(
            value.trim().to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on"
        ),
        Err(_) => false,
    }
}

fn local_dev_module_root() -> Option<PathBuf> {
    if !local_dev_module_redirect_enabled() {
        return None;
    }
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()?
        .join("website")
        .join("public")
        .join("modules");
    if root.is_dir() {
        Some(root)
    } else {
        None
    }
}

pub fn resolve_local_dev_module_file_from_url(raw_url: &str) -> Option<PathBuf> {
    let parsed = reqwest::Url::parse(raw_url).ok()?;
    if parsed.host_str()? != REMOTE_MODULE_CDN_HOST {
        return None;
    }
    let mut segments = parsed.path_segments()?;
    if segments.next()? != "modules" {
        return None;
    }

    let mut target = local_dev_module_root()?;
    for segment in segments {
        if segment.is_empty() || segment == "." || segment == ".." {
            return None;
        }
        target.push(segment);
    }

    if target.is_file() {
        Some(target)
    } else {
        None
    }
}

#[cfg(test)]
fn test_bundle_file(dest: &Path, bytes: &[u8]) -> tempfile::NamedTempFile {
    use std::io::Write;
    let parent = dest.parent().unwrap();
    fs::create_dir_all(parent).unwrap();
    let mut file = tempfile::NamedTempFile::new_in(parent).unwrap();
    file.write_all(bytes).unwrap();
    file
}

#[cfg(test)]
fn write_bundle_archive(dest: &Path, bytes: &[u8]) -> Result<(), String> {
    archive::install(
        dest,
        test_bundle_file(dest, bytes),
        "index.html",
        ModuleBundleCacheMetadata::default(),
        || Ok(()),
    )
    .map(|_| ())
}

/// 宿主无关的模块包准备入口（通过 `ports::ModuleHost` 注入缓存根目录，零 `AppHandle` 依赖）。
pub async fn prepare_module_bundle_with_host(
    host: &dyn ModuleHost,
    req: ModuleBundlePrepareRequest,
) -> Result<ModuleBundlePrepareResult, String> {
    let channel = normalize_channel(&req.channel)?;
    let module_id = sanitize_storage_segment(&req.module_id, "module_id")?;
    let version = sanitize_storage_segment(&req.version, "version")?;
    let min_compatible_version =
        sanitize_optional_storage_segment(&req.min_compatible_version, "min_compatible_version")?;
    let package_url = req.package_url.trim().to_string();
    let mut package_urls: Vec<String> = req
        .package_urls
        .iter()
        .map(|item| item.trim().to_string())
        .filter(|item| !item.is_empty())
        .collect();
    if !package_url.is_empty() && !package_urls.iter().any(|item| item == &package_url) {
        package_urls.insert(0, package_url.clone());
    }
    let module_name = if req.module_name.trim().is_empty() {
        module_id.clone()
    } else {
        req.module_name.trim().to_string()
    };
    let cache_root = host.module_cache_root()?;
    let cache_dir = module_cache_dir_in(&cache_root, &channel, &module_id, &version);

    // ── #1166 T05：清单验签（先于一切下载/解包） ─────────────────────────
    //
    // 规则（与契约 §2 一致）：
    // - 有签名且通过 → trusted=true，后续才允许把清单摘要当作授权依据；
    // - 正式构建强制验签，调试预览降级为不可信。
    // - 清单声明的 module_id/version/channel/entry/摘要必须与请求一致，防止「签A装B」；
    // - `release_seq` 单调，回放旧清单被拒。
    let manifest = parse_and_verify_manifest(&cache_root, req.manifest.as_ref(), &req)?;
    let trusted = manifest.is_some();
    let requested_entry = normalize_relative_path(
        manifest
            .as_ref()
            .map_or(&req.entry_path, |item| &item.entry_path),
        "index.html",
    )?;
    let permissions = manifest
        .as_ref()
        .map(|item| item.permissions.clone())
        .unwrap_or_default();
    let publisher_key_id = manifest
        .as_ref()
        .and_then(|item| item.signature.as_ref().map(|sig| sig.key_id.clone()))
        .unwrap_or_default();

    // 清单通过验签时，以清单为准（摘要、入口、版本号都不可被请求体覆盖）
    let expected_sha = match manifest.as_ref() {
        Some(item) if !item.package_sha256.trim().is_empty() => {
            let claimed = item.package_sha256.trim().to_ascii_lowercase();
            let requested = req.package_sha256.trim().to_ascii_lowercase();
            if !requested.is_empty() && requested != claimed {
                return Err(format!(
                    "模块清单声明的摘要与请求不一致（清单 {}，请求 {}）",
                    claimed, requested
                ));
            }
            claimed
        }
        _ => req.package_sha256.trim().to_ascii_lowercase(),
    };
    if trusted && expected_sha.is_empty() {
        return Err("已签名模块清单必须声明 package_sha256".to_string());
    }

    if cache_dir.exists() {
        if let Some(entry_path) = resolve_cached_entry_path(
            &cache_dir,
            &requested_entry,
            &expected_sha,
            &min_compatible_version,
        ) {
            // 迁移期语义：没有清单（未签名模块）时保持既有「直接命中缓存」行为。
            let Some(item) = manifest.as_ref() else {
                let preview_url = build_preview_url(&channel, &module_id, &version, &entry_path);
                return Ok(ModuleBundlePrepareResult {
                    channel,
                    module_id,
                    module_name,
                    version,
                    entry_path: entry_path.clone(),
                    preview_url,
                    cache_dir: cache_dir.display().to_string(),
                    bundle_path: cache_dir.join("bundle.zip").display().to_string(),
                    min_compatible_version,
                    source: "cache".to_string(),
                    trusted,
                    permissions,
                    publisher_key_id: publisher_key_id.clone(),
                });
            };
            // #1166 T05：缓存命中不得绕过验签 —— 缓存里的清单必须是同一份。
            let cached = read_cache_metadata(&cache_dir).and_then(|meta| meta.manifest);
            let cached_signature = cached
                .as_ref()
                .and_then(|value| value.get("signature"))
                .cloned();
            let current_signature = serde_json::to_value(item)
                .ok()
                .and_then(|value| value.get("signature").cloned());
            // #1166 G-E：签名只覆盖「包」的摘要，不覆盖解包后的文件。缓存命中若不做
            // 完整性复核，本机改动缓存目录里的 index.html 就能绕过验签。
            let root = cache_dir.clone();
            let sha = item.package_sha256.trim().to_owned();
            let integrity_ok = cached_signature == current_signature
                && tokio::task::spawn_blocking(move || archive::verify_cached(&root, &sha).is_ok())
                    .await
                    .unwrap_or(false);
            if integrity_ok
                && (entry_path == requested_entry
                    || entry_path == format!("site/{requested_entry}"))
            {
                crate::modules::module_manifest::record_signed_release(&cache_root, &channel, item)
                    .map_err(|e| format!("校验模块发布序号失败: {e}"))?;
                let preview_url = build_preview_url(&channel, &module_id, &version, &entry_path);
                return Ok(ModuleBundlePrepareResult {
                    channel,
                    module_id,
                    module_name,
                    version,
                    entry_path: entry_path.clone(),
                    preview_url,
                    cache_dir: cache_dir.display().to_string(),
                    bundle_path: cache_dir.join("bundle.zip").display().to_string(),
                    min_compatible_version,
                    source: "cache".to_string(),
                    trusted,
                    permissions,
                    publisher_key_id: publisher_key_id.clone(),
                });
            }
            // 失效缓存不再使用。下载和校验期间仍保留旧目录，避免更新失败留下半个包。
            eprintln!("[T05] 模块缓存不完整或签名已更新，重新下载");
        }
    }

    if package_urls.is_empty() {
        return Err("模块 package_url 为空，无法准备本地包".to_string());
    }

    let parent = cache_dir.parent().ok_or("模块缓存目录异常")?;
    let size = manifest.as_ref().map_or(0, |item| item.package_size);
    let (bundle, actual_sha) = download::fetch(parent, &package_urls, &expected_sha, size).await?;

    let write_dir = cache_dir.clone();
    let release_channel = channel.clone();
    let metadata = ModuleBundleCacheMetadata {
        version: version.clone(),
        package_sha256: actual_sha,
        min_compatible_version: min_compatible_version.clone(),
        entry_path: String::new(),
        manifest: manifest
            .as_ref()
            .map(serde_json::to_value)
            .transpose()
            .map_err(|e| e.to_string())?,
        release_seq: manifest.as_ref().map(|item| item.release_seq).unwrap_or(0),
    };
    let entry_path = tokio::task::spawn_blocking(move || {
        archive::install(&write_dir, bundle, &requested_entry, metadata, || {
            if let Some(item) = manifest.as_ref() {
                crate::modules::module_manifest::record_signed_release(
                    &cache_root,
                    &release_channel,
                    item,
                )
                .map_err(|e| format!("保存模块发布序号失败: {e}"))?;
            }
            Ok(())
        })
    })
    .await
    .map_err(|e| format!("写入模块缓存任务失败: {e}"))??;
    let preview_url = build_preview_url(&channel, &module_id, &version, &entry_path);
    Ok(ModuleBundlePrepareResult {
        channel,
        module_id,
        module_name,
        version,
        entry_path: entry_path.clone(),
        preview_url,
        cache_dir: cache_dir.display().to_string(),
        bundle_path: cache_dir.join("bundle.zip").display().to_string(),
        min_compatible_version,
        source: "download".to_string(),
        trusted,
        permissions,
        publisher_key_id,
    })
}

/// Tauri 兼容薄包装：将 `AppHandle` 适配为 `TauriModuleHost` 后调用宿主无关核心逻辑。
pub async fn prepare_module_bundle(
    app: &AppHandle,
    req: ModuleBundlePrepareRequest,
) -> Result<ModuleBundlePrepareResult, String> {
    let host = crate::transport::tauri::ports_adapter::TauriModuleHost::new(app.clone());
    prepare_module_bundle_with_host(&host, req).await
}

/// #1166 T05：解析并校验清单。
///
/// - `manifest` 存在 → 解析 → 字段与请求一致 → 验签 → 协议 → 防回放；
/// - 缺少清单只允许调试预览，且不受信任。
fn parse_and_verify_manifest(
    cache_root: &Path,
    raw: Option<&serde_json::Value>,
    req: &ModuleBundlePrepareRequest,
) -> Result<Option<crate::modules::module_manifest::ModuleManifest>, String> {
    use crate::modules::module_manifest::{
        ensure_release_seq, verify_manifest_signature, ManifestError, ModuleManifest,
    };

    let Some(raw) = raw else {
        return unsigned_module_decision(ManifestError::MissingSignature);
    };

    let manifest: ModuleManifest = serde_json::from_value(raw.clone())
        .map_err(|error| format!("MODULE_MANIFEST_INVALID: 清单解析失败: {error}"))?;

    // 清单与请求必须是同一个模块，避免「签名有效但装错包」
    let request_channel = crate::modules::module_bundle::normalize_channel(&req.channel)?;
    if !manifest_matches(
        &manifest,
        &request_channel,
        req.module_id.trim(),
        req.version.trim(),
    ) {
        return Err("MODULE_MANIFEST_INVALID: 清单与请求的模块标识不一致".to_string());
    }
    if manifest.package_sha256.trim().is_empty() {
        return Err(format!(
            "{}: 已签名清单必须声明 package_sha256",
            ManifestError::MissingSignature.code()
        ));
    }

    if let Err(error) = verify_manifest_signature(&manifest) {
        match unsigned_module_decision(error)? {
            None => return Ok(None),
            Some(_) => unreachable!("unsigned_module_decision 只返回 None"),
        }
    }

    // 防回放：同一 channel+module 的 release_seq 不得倒退（同包幂等重试除外）
    let same_package = req
        .package_sha256
        .trim()
        .eq_ignore_ascii_case(manifest.package_sha256.trim());
    ensure_release_seq(
        cache_root,
        &request_channel,
        manifest.module_id.trim(),
        manifest.release_seq,
        same_package,
    )
    .map_err(|error| format!("{}: {}", error.code(), error.message()))?;

    Ok(Some(manifest))
}

/// 未通过验签时的决策（#1166 T05 签名策略）。
///
/// - 显式 `HBUT_MODULE_SIGNATURE_POLICY=enforce` 或 **release 构建** → 拒绝安装；
/// - debug 构建默认降级：允许安装但 `trusted=false`（该模块拿不到任何敏感能力），
///   便于开发期继续迭代；不会因此放宽运行期授权。
fn unsigned_module_decision(
    error: crate::modules::module_manifest::ManifestError,
) -> Result<Option<crate::modules::module_manifest::ModuleManifest>, String> {
    let rejected = format!("{}: {}", error.code(), error.message());
    if signature_policy_enforced() {
        return Err(rejected);
    }
    eprintln!("[T05] 模块未通过发布者验签（{rejected}），按 debug 降级策略加载但标记为不可信");
    Ok(None)
}

/// 是否强制验签（release 构建或显式策略）。
fn signature_policy_enforced() -> bool {
    if !cfg!(debug_assertions) {
        return true;
    }
    match std::env::var("HBUT_MODULE_SIGNATURE_POLICY") {
        Ok(value) => {
            let value = value.trim().to_ascii_lowercase();
            matches!(value.as_str(), "enforce" | "strict" | "required")
        }
        Err(_) => false,
    }
}

/// 验证缓存包，或在安卓直开官方页面时离线验证签名（通过 `ModuleHost` 注入目录，零 `AppHandle` 依赖）。
pub fn read_verified_cached_manifest_with_host(
    host: &dyn ModuleHost,
    channel: &str,
    module_id: &str,
    version: &str,
    frame_url: &str,
    remote_manifest: Option<serde_json::Value>,
) -> Option<crate::modules::module_manifest::ModuleManifest> {
    let channel = normalize_channel(channel).ok()?;
    let module_id = sanitize_storage_segment(module_id, "module_id").ok()?;
    let version = sanitize_storage_segment(version, "version").ok()?;
    let root = host.module_cache_root().ok()?;
    if let Some(raw) = remote_manifest {
        return verify_remote_entry(&root, &channel, &module_id, &version, frame_url, raw);
    }
    let cache_dir = module_cache_dir_in(&root, &channel, &module_id, &version);
    let metadata = read_cache_metadata(&cache_dir)?;
    let raw = metadata.manifest?;
    let manifest: crate::modules::module_manifest::ModuleManifest =
        serde_json::from_value(raw).ok()?;
    if !manifest_matches(&manifest, &channel, &module_id, &version)
        || manifest.package_sha256.trim().is_empty()
    {
        return None;
    }
    crate::modules::module_manifest::verify_manifest_signature(&manifest).ok()?;
    if !metadata
        .package_sha256
        .eq_ignore_ascii_case(manifest.package_sha256.trim())
    {
        return None;
    }
    let entry = normalize_relative_path(&manifest.entry_path, "index.html").ok()?;
    let local = build_preview_url(
        &channel,
        &module_id,
        &version,
        &locate_entry_path(&cache_dir, &entry).ok()?,
    );
    if !matches_frame_url(frame_url, &local, &manifest.open_url) {
        return None;
    }
    crate::modules::module_manifest::record_signed_release(&root, &channel, &manifest).ok()?;
    Some(manifest)
}

/// Tauri 兼容薄包装：将 `AppHandle` 适配为 `TauriModuleHost` 后调用宿主无关核心逻辑。
pub fn read_verified_cached_manifest(
    app: &AppHandle,
    channel: &str,
    module_id: &str,
    version: &str,
    frame_url: &str,
    remote_manifest: Option<serde_json::Value>,
) -> Option<crate::modules::module_manifest::ModuleManifest> {
    let host = crate::transport::tauri::ports_adapter::TauriModuleHost::new(app.clone());
    read_verified_cached_manifest_with_host(
        &host,
        channel,
        module_id,
        version,
        frame_url,
        remote_manifest,
    )
}

fn verify_remote_entry(
    root: &Path,
    channel: &str,
    module_id: &str,
    version: &str,
    frame_url: &str,
    raw: serde_json::Value,
) -> Option<crate::modules::module_manifest::ModuleManifest> {
    use crate::modules::module_manifest::{
        record_signed_release, verify_manifest_signature, ModuleManifest,
    };
    let manifest: ModuleManifest = serde_json::from_value(raw).ok()?;
    let url = reqwest::Url::parse(frame_url).ok()?;
    if url.scheme() != "https"
        || url.host_str() != Some(REMOTE_MODULE_CDN_HOST)
        || url.port_or_known_default() != Some(443)
        || !manifest_matches(&manifest, channel, module_id, version)
        || manifest.package_sha256.trim().is_empty()
        || !matches_frame_url(frame_url, "", &manifest.open_url)
    {
        return None;
    }
    verify_manifest_signature(&manifest).ok()?;
    record_signed_release(root, channel, &manifest).ok()?;
    Some(manifest)
}

fn manifest_matches(
    manifest: &crate::modules::module_manifest::ModuleManifest,
    channel: &str,
    module_id: &str,
    version: &str,
) -> bool {
    manifest.module_id == module_id
        && manifest.version == version
        && normalize_channel(&manifest.channel).as_deref() == Ok(channel)
}

/// 宿主会增加主题、语言与刷新参数。来源和入口路径必须来自同一个已验签包。
fn matches_frame_url(frame_url: &str, local: &str, remote: &str) -> bool {
    let Ok(actual) = reqwest::Url::parse(frame_url) else {
        return false;
    };
    if !actual.username().is_empty() || actual.password().is_some() {
        return false;
    }
    let expected = if actual.scheme() == "https" {
        remote
    } else {
        local
    };
    let Ok(expected) = reqwest::Url::parse(expected) else {
        return false;
    };
    actual.origin() == expected.origin()
        && actual.path() == expected.path()
        && expected.query_pairs().all(|(key, value)| {
            let mut matches = actual.query_pairs().filter(|(name, _)| name == &key);
            matches.next().is_some_and(|(_, v)| v == value) && matches.next().is_none()
        })
}

/// 宿主无关的模块静态文件解析入口（通过 `ports::ModuleHost` 注入目录，零 `AppHandle` 依赖）。
pub fn resolve_module_bundle_file_with_host(
    host: &dyn ModuleHost,
    channel: &str,
    module_id: &str,
    version: &str,
    rel_path: Option<&str>,
) -> Result<PathBuf, String> {
    let channel = normalize_channel(channel)?;
    let module_id = sanitize_storage_segment(module_id, "module_id")?;
    let version = sanitize_storage_segment(version, "version")?;
    let cache_root = host.module_cache_root()?;
    let cache_dir = module_cache_dir_in(&cache_root, &channel, &module_id, &version);
    if !cache_dir.exists() {
        return Err("模块缓存不存在，请先准备模块包".to_string());
    }
    let relative = normalize_relative_path(rel_path.unwrap_or(""), "index.html")?;
    let final_relative = if rel_path.unwrap_or("").trim().is_empty() {
        locate_entry_path(&cache_dir, &relative)?
    } else {
        relative
    };
    if !archive::is_public_path(&final_relative) {
        return Err("模块文件不可公开访问".into());
    }
    let target = cache_dir.join(&final_relative);
    if !target.canonicalize().is_ok_and(|file| {
        cache_dir
            .canonicalize()
            .is_ok_and(|root| file.starts_with(root))
    }) {
        return Err("模块文件路径越界".to_string());
    }
    if !target.is_file() {
        return Err(format!("模块文件不存在：{}", target.display()));
    }
    Ok(target)
}

/// Tauri 兼容薄包装：将 `AppHandle` 适配为 `TauriModuleHost` 后调用宿主无关核心逻辑。
pub fn resolve_module_bundle_file(
    app: &AppHandle,
    channel: &str,
    module_id: &str,
    version: &str,
    rel_path: Option<&str>,
) -> Result<PathBuf, String> {
    let host = crate::transport::tauri::ports_adapter::TauriModuleHost::new(app.clone());
    resolve_module_bundle_file_with_host(&host, channel, module_id, version, rel_path)
}

#[cfg(desktop)]
pub async fn open_module_bundle_window(
    app: AppHandle,
    req: OpenModuleBundleWindowRequest,
) -> Result<OpenModuleBundleWindowResult, String> {
    let prepared = prepare_module_bundle(&app, req.prepare).await?;
    let title = req
        .title
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| format!("{} - Mini-HBUT", prepared.module_name));
    let default_label = format!("more-module-{}", prepared.module_id);
    let window_label = sanitize_window_label(
        req.label
            .as_deref()
            .filter(|value| !value.trim().is_empty())
            .unwrap_or(default_label.as_str()),
    );
    let width = req.width.unwrap_or(1100.0).clamp(720.0, 1600.0);
    let height = req.height.unwrap_or(780.0).clamp(520.0, 1200.0);

    if let Some(existing) = app.get_webview_window(&window_label) {
        let _ = existing.destroy();
        tokio::time::sleep(Duration::from_millis(120)).await;
    }

    let target = reqwest::Url::parse(&prepared.preview_url)
        .map_err(|e| format!("模块预览地址无效: {}", e))?;
    let window = WebviewWindowBuilder::new(&app, &window_label, WebviewUrl::External(target))
        .title(title)
        .inner_size(width, height)
        .resizable(true)
        .build()
        .map_err(|e| format!("创建模块窗口失败: {}", e))?;
    let _ = window.set_focus();

    Ok(OpenModuleBundleWindowResult {
        prepared,
        window_label,
    })
}

#[cfg(not(desktop))]
pub async fn open_module_bundle_window(
    app: AppHandle,
    req: OpenModuleBundleWindowRequest,
) -> Result<OpenModuleBundleWindowResult, String> {
    let prepared = prepare_module_bundle(&app, req.prepare).await?;
    Err(format!(
        "当前平台不支持独立模块窗口，请改用主窗口内嵌模式：{}",
        prepared.preview_url
    ))
}

#[cfg(test)]
mod t04_module_content_port_tests {
    use super::{resolve_module_content_port, DEFAULT_MODULE_CONTENT_PORT};

    #[test]
    fn content_port_defaults_away_from_bridge_port() {
        // 默认内容端口与默认 Bridge 端口不同
        assert_ne!(resolve_module_content_port(None, 4399), 4399);
        assert_eq!(
            resolve_module_content_port(None, 4399),
            DEFAULT_MODULE_CONTENT_PORT
        );
    }

    #[test]
    fn content_port_honours_explicit_override() {
        assert_eq!(resolve_module_content_port(Some(5000), 4399), 5000);
    }

    #[test]
    fn content_port_never_collides_with_bridge_port() {
        // 显式配置与 Bridge 相同 → 拒绝该配置（否则模块与 API 同源，隔离失效）
        let resolved = resolve_module_content_port(Some(4399), 4399);
        assert_ne!(resolved, 4399);
        assert_eq!(resolved, DEFAULT_MODULE_CONTENT_PORT);

        // 默认内容端口恰好等于 Bridge 端口时也要错开
        let resolved_default = resolve_module_content_port(None, DEFAULT_MODULE_CONTENT_PORT);
        assert_ne!(resolved_default, DEFAULT_MODULE_CONTENT_PORT);
    }
}

// ────────────────────────────────────────────────────────────
// #1166 T05：验签入口与解包边界的单元测试（不依赖 AppHandle / 网络）
#[cfg(test)]
mod t05_signature_and_unpack_tests {
    use super::*;
    use crate::modules::module_manifest::{
        canonical_manifest_bytes, ManifestCompat, ManifestSignature, ModuleManifest,
    };
    use base64::Engine as _;
    use ed25519_dalek::{Signer, SigningKey};
    use std::io::Write;

    fn test_signing_key() -> SigningKey {
        SigningKey::from_bytes(&[7u8; 32])
    }

    fn signed_manifest_value(release_seq: u64, sha: &str) -> serde_json::Value {
        let mut manifest = ModuleManifest {
            module_id: "demo".to_string(),
            version: "1.0.0".to_string(),
            release_seq,
            channel: "main".to_string(),
            module_name: "示例".to_string(),
            entry_path: "index.html".to_string(),
            package_sha256: sha.to_string(),
            min_compatible_version: String::new(),
            compat: ManifestCompat {
                host_min: String::new(),
                bridge_protocol: 1,
            },
            permissions: vec!["school.schedule".to_string()],
            publisher_key_id: "dev-test-1".to_string(),
            package_url: String::new(),
            package_size: 0,
            open_url: "https://hbut.6661111.xyz/modules/demo/".to_owned(),
            schema_version: 1,
            signature: None,
        };
        let canonical = canonical_manifest_bytes(&manifest).expect("canonical");
        let signature = test_signing_key().sign(&canonical);
        manifest.signature = Some(ManifestSignature {
            alg: "ed25519".to_string(),
            key_id: "dev-test-1".to_string(),
            value: base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(signature.to_bytes()),
        });
        serde_json::to_value(manifest).expect("value")
    }

    fn request(sha: &str) -> ModuleBundlePrepareRequest {
        ModuleBundlePrepareRequest {
            channel: "main".to_string(),
            module_id: "demo".to_string(),
            version: "1.0.0".to_string(),
            package_url: "https://example.com/a.zip".to_string(),
            package_urls: Vec::new(),
            package_sha256: sha.to_string(),
            min_compatible_version: String::new(),
            entry_path: "index.html".to_string(),
            module_name: "示例".to_string(),
            manifest: None,
        }
    }

    fn temp_root(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("hbut-t05-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("mkdir");
        dir
    }

    #[test]
    fn cached_permissions_are_bound_to_the_same_bundle() {
        let sha = "b".repeat(64);
        let manifest: ModuleManifest =
            serde_json::from_value(signed_manifest_value(1, &sha)).unwrap();
        let id = &manifest.module_id;
        let version = &manifest.version;
        let channel = normalize_channel(&manifest.channel).unwrap();
        assert!(manifest_matches(&manifest, &channel, id, version));
        assert!(!manifest_matches(&manifest, &channel, "other", version));
        assert!(!manifest_matches(&manifest, &channel, id, "other"));
        assert!(!manifest_matches(&manifest, "other", id, version));
        for invalid in [".", "..", " .. ", "a/b", ""] {
            assert!(sanitize_storage_segment(invalid, "version").is_err());
        }
    }

    #[test]
    fn direct_open_checks_identity_signature_endpoint_and_release_without_downloading() {
        let root = temp_root("remote-permissions");
        let url = "https://hbut.6661111.xyz/modules/demo/?lang=zh-CN";
        let signed = signed_manifest_value(3, &"b".repeat(64));
        let allowed = |entry: &str, raw| {
            verify_remote_entry(&root, "main", "demo", "1.0.0", entry, raw).is_some()
        };
        let mut changed = signed.clone();
        changed["permissions"] = serde_json::json!(["school.portal_client_ip"]);
        assert!(!allowed(url, changed));
        assert!(!allowed(
            "https://hbut.6661111.xyz/modules/other/",
            signed.clone()
        ));
        assert!(allowed(url, signed.clone()));
        assert!(allowed(url, signed));
        assert!(!allowed(url, signed_manifest_value(2, &"b".repeat(64))));
        assert!(!allowed(url, signed_manifest_value(3, &"a".repeat(64))));
        assert!(allowed(url, signed_manifest_value(4, &"a".repeat(64))));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn permissions_follow_the_verified_entry_only() {
        let local = "http://127.0.0.1:4398/module_bundle/content/main/demo/1/index.html";
        let remote = "https://campus.example/demo?app=1";
        let allowed = |url: &str| matches_frame_url(url, local, remote);
        assert!(allowed(&format!("{local}?lang=zh-CN")));
        assert!(allowed(&format!("{remote}&theme=dark")));
        for url in [
            "https://other.example/demo?app=1",
            "https://campus.example/other?app=1",
            "https://campus.example/demo?app=2",
            "https://campus.example/demo?app=1&app=2",
            "http://127.0.0.1:4398/module_bundle/content/main/other/1/index.html",
            "null",
        ] {
            assert!(!allowed(url));
        }
    }

    #[test]
    fn valid_signed_manifest_matching_request_is_accepted() {
        let root = temp_root("ok");
        let sha = "b".repeat(64);
        let value = signed_manifest_value(1, &sha);
        let parsed = parse_and_verify_manifest(&root, Some(&value), &request(&sha)).expect("ok");
        let manifest = parsed.expect("应返回清单");
        assert_eq!(manifest.publisher_key_id, "dev-test-1");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn manifest_for_other_module_is_rejected() {
        let root = temp_root("mismatch");
        let sha = "c".repeat(64);
        let mut value = signed_manifest_value(1, &sha);
        value["module_id"] = serde_json::Value::from("other");
        let error = parse_and_verify_manifest(&root, Some(&value), &request(&sha)).unwrap_err();
        assert!(error.contains("MODULE_MANIFEST_INVALID"), "{error}");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn signed_manifest_without_sha_is_rejected() {
        let root = temp_root("nosha");
        let mut value = signed_manifest_value(1, "");
        value["package_sha256"] = serde_json::Value::from("");
        let error = parse_and_verify_manifest(&root, Some(&value), &request("")).unwrap_err();
        assert!(
            error.contains("MODULE_SIGNATURE_MISSING") || error.contains("package_sha256"),
            "{error}"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn replayed_release_seq_is_rejected() {
        let root = temp_root("replay");
        let sha = "d".repeat(64);
        crate::modules::module_manifest::write_release_seq(&root, "main", "demo", 5)
            .expect("seed replay store");
        let value = signed_manifest_value(2, &sha);
        let error = parse_and_verify_manifest(&root, Some(&value), &request(&sha)).unwrap_err();
        assert!(error.contains("MODULE_RELEASE_REPLAY"), "{error}");
        let _ = std::fs::remove_dir_all(&root);
    }

    fn zip_with_entries(entries: &[(&str, usize)]) -> Vec<u8> {
        zip_with_method(entries, zip::CompressionMethod::Deflated)
    }

    fn zip_with_method(entries: &[(&str, usize)], method: zip::CompressionMethod) -> Vec<u8> {
        let mut buffer = std::io::Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut buffer);
            let options = zip::write::SimpleFileOptions::default().compression_method(method);
            for (name, size) in entries {
                writer.start_file(*name, options).expect("start_file");
                writer.write_all(&vec![b'a'; *size]).expect("write");
            }
            writer.finish().expect("finish");
        }
        buffer.into_inner()
    }

    #[test]
    fn too_many_zip_entries_are_rejected() {
        let root = temp_root("manyentries");
        let names: Vec<String> = (0..600).map(|index| format!("f{index}.html")).collect();
        let entries: Vec<(&str, usize)> = names.iter().map(|name| (name.as_str(), 1)).collect();
        let archive = zip_with_entries(&entries);
        let error = write_bundle_archive(&root, &archive).unwrap_err();
        assert!(error.contains("条目过多"), "{error}");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn oversized_zip_entry_is_rejected() {
        let root = temp_root("bigentry");
        let archive = zip_with_entries(&[("index.html", 17 * 1024 * 1024)]);
        let error = write_bundle_archive(&root, &archive).unwrap_err();
        assert!(error.contains("条目过大"), "{error}");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn safe_zip_with_index_html_is_extracted() {
        for method in [
            zip::CompressionMethod::Stored,
            zip::CompressionMethod::Deflated,
        ] {
            let root = temp_root("safe");
            let archive = zip_with_method(&[("index.html", 16), ("assets/app.js", 32)], method);
            write_bundle_archive(&root, &archive).expect("extract");
            assert_eq!(
                std::fs::read(root.join("index.html")).expect("index"),
                [b'a'; 16]
            );
            assert_eq!(
                std::fs::read(root.join("assets/app.js")).expect("script"),
                [b'a'; 32]
            );
            assert_eq!(
                std::fs::read(root.join("bundle.zip")).expect("archive"),
                archive
            );
            let _ = std::fs::remove_dir_all(&root);
        }
    }

    #[test]
    fn traversal_entry_is_rejected() {
        let root = temp_root("traversal");
        let archive = zip_with_entries(&[("../escape.html", 4)]);
        let error = write_bundle_archive(&root, &archive).unwrap_err();
        assert!(!root.join("escape.html").exists(), "不得写出目录外文件");
        assert!(!error.is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn cached_entry_requires_matching_sha_and_metadata() {
        // #1166 T05：缓存复用必须与 metadata 里的摘要/最小兼容版本一致，
        // 否则按「缓存失效」处理（删除后重下），不得直接用旧包。
        let root = temp_root("cachehit");
        write_cache_metadata(
            &root,
            &ModuleBundleCacheMetadata {
                version: "1.0.0".to_string(),
                package_sha256: "e".repeat(64),
                min_compatible_version: String::new(),
                entry_path: "index.html".to_string(),
                manifest: None,
                release_seq: 1,
            },
        )
        .expect("write meta");
        std::fs::write(root.join("index.html"), b"<html></html>").expect("write entry");

        // 摘要一致 → 命中
        assert!(resolve_cached_entry_path(&root, "index.html", &"e".repeat(64), "").is_some());
        // 摘要不一致 → 不命中（会触发重新下载）
        assert!(resolve_cached_entry_path(&root, "index.html", &"f".repeat(64), "").is_none());
        // 最小兼容版本不一致 → 不命中
        assert!(resolve_cached_entry_path(&root, "index.html", &"e".repeat(64), "9.9.9").is_none());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn cache_validation_rejects_missing_assets_and_oversized_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("package");
        let payload = zip_with_entries(&[("index.html", 1), ("site/js/chunk.mjs", 64 * 1024)]);
        let sha = sha256_hex(&payload);
        write_bundle_archive(&root, &payload).unwrap();
        assert!(archive::verify_cached(&root, &sha.to_uppercase()).is_ok());
        fs::remove_file(root.join("site/js/chunk.mjs")).unwrap();
        assert!(archive::verify_cached(&root, &sha).is_err());

        let bundle = fs::File::create(root.join("bundle.zip")).unwrap();
        bundle.set_len(archive::MAX_DOWNLOAD + 1).unwrap();
        assert!(archive::verify_cached(&root, &sha).is_err());
        let metadata = fs::File::create(cache_meta_path(&root)).unwrap();
        metadata.set_len(17 * 1024 * 1024).unwrap();
        assert!(read_cache_metadata(&root).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn cache_validation_rejects_links_even_to_matching_files() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("package");
        let payload = zip_with_entries(&[("index.html", 1), ("assets/app.js", 7)]);
        let sha = sha256_hex(&payload);
        for part in ["index.html", "assets", "bundle.zip", CACHE_META_FILE] {
            write_bundle_archive(&root, &payload).unwrap();
            let source = root.join(part);
            let moved = dir.path().join(part);
            fs::rename(&source, &moved).unwrap();
            symlink(&moved, &source).unwrap();
            assert!(archive::verify_cached(&root, &sha).is_err());
        }
        assert!(read_cache_metadata(&root).is_none());
    }

    #[test]
    fn cached_bundle_integrity_detects_tampering() {
        let root = temp_root("integrity");
        let payload = zip_with_entries(&[("index.html", 16), ("assets/app.js", 7)]);
        let sha = sha256_hex(&payload);
        write_bundle_archive(&root, &payload).unwrap();
        assert!(archive::verify_cached(&root, &sha).is_ok());
        assert!(archive::verify_cached(&root, &"0".repeat(64)).is_err());
        assert!(archive::verify_cached(&root, "").is_err());
        fs::write(root.join("assets/app.js"), b"changed").unwrap();
        assert!(archive::verify_cached(&root, &sha).is_err());
        write_bundle_archive(&root, &payload).unwrap();
        fs::write(root.join("extra.js"), b"unexpected").unwrap();
        assert!(archive::verify_cached(&root, &sha).is_err());
        write_bundle_archive(&root, &payload).unwrap();
        fs::write(root.join("bundle.zip"), b"tampered").unwrap();
        assert!(archive::verify_cached(&root, &sha).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn failed_update_keeps_the_last_working_bundle() {
        let parent = tempfile::tempdir().unwrap();
        let root = parent.path().join("version");
        let previous = zip_with_entries(&[("index.html", 3)]);
        write_bundle_archive(&root, &previous).unwrap();
        for invalid in [
            zip_with_entries(&[("missing.js", 1)]),
            zip_with_entries(&[("bundle.zip", 1), ("index.html", 1)]),
        ] {
            assert!(write_bundle_archive(&root, &invalid).is_err());
            assert_eq!(fs::read(root.join("bundle.zip")).unwrap(), previous);
        }
        let next = zip_with_entries(&[("index.html", 12)]);
        assert!(archive::install(
            &root,
            test_bundle_file(&root, &next),
            "index.html",
            Default::default(),
            || Err("stale".into())
        )
        .is_err());
        assert_eq!(fs::read(root.join("bundle.zip")).unwrap(), previous);
        assert_eq!(fs::read(root.join("index.html")).unwrap(), [b'a'; 3]);
        assert_eq!(fs::read_dir(parent.path()).unwrap().count(), 1);
    }

    #[test]
    fn resolve_module_bundle_file_works_with_static_module_host_without_app_handle() {
        use crate::ports::testing::StaticModuleHost;

        let temp = tempfile::tempdir().unwrap();
        let host = StaticModuleHost::new(temp.path());
        let bundle_dir = temp.path().join("main").join("demo-mod").join("1.0.0");
        fs::create_dir_all(bundle_dir.join("assets")).unwrap();
        fs::write(bundle_dir.join("index.html"), b"<html>ok</html>").unwrap();
        fs::write(bundle_dir.join("assets/app.js"), b"console.log(1);").unwrap();
        fs::write(bundle_dir.join("bundle.zip"), b"secret-zip").unwrap();

        let entry = resolve_module_bundle_file_with_host(&host, "main", "demo-mod", "1.0.0", None)
            .expect("默认入口应可脱离 AppHandle 解析");
        assert_eq!(entry, bundle_dir.join("index.html"));

        let asset = resolve_module_bundle_file_with_host(
            &host,
            "main",
            "demo-mod",
            "1.0.0",
            Some("assets/app.js"),
        )
        .expect("子资源应可脱离 AppHandle 解析");
        assert_eq!(asset, bundle_dir.join("assets/app.js"));

        // 安全守卫：非公开文件与路径穿越必须被拦截
        assert!(resolve_module_bundle_file_with_host(
            &host,
            "main",
            "demo-mod",
            "1.0.0",
            Some("bundle.zip"),
        )
        .is_err());
        assert!(resolve_module_bundle_file_with_host(
            &host,
            "main",
            "demo-mod",
            "1.0.0",
            Some("../escape.txt"),
        )
        .is_err());
    }

    #[tokio::test]
    async fn prepare_module_bundle_hits_cache_with_static_module_host_without_app_handle() {
        use crate::ports::testing::StaticModuleHost;

        let temp = tempfile::tempdir().unwrap();
        let host = StaticModuleHost::new(temp.path());
        let cache_dir = temp.path().join("main").join("demo-cache").join("2.1.0");
        let payload = zip_with_entries(&[("index.html", 12)]);
        let sha = sha256_hex(&payload);
        let metadata = ModuleBundleCacheMetadata {
            version: "2.1.0".to_string(),
            package_sha256: sha.clone(),
            min_compatible_version: "1.5.0".to_string(),
            entry_path: "index.html".to_string(),
            manifest: None,
            release_seq: 0,
        };
        archive::install(
            &cache_dir,
            test_bundle_file(&cache_dir, &payload),
            "index.html",
            metadata,
            || Ok(()),
        )
        .unwrap();

        let prepared = prepare_module_bundle_with_host(
            &host,
            ModuleBundlePrepareRequest {
                channel: "main".to_string(),
                module_id: "demo-cache".to_string(),
                version: "2.1.0".to_string(),
                package_url: String::new(),
                package_urls: Vec::new(),
                package_sha256: sha,
                min_compatible_version: "1.5.0".to_string(),
                entry_path: "index.html".to_string(),
                module_name: "演示模块".to_string(),
                manifest: None,
            },
        )
        .await
        .expect("无 AppHandle 下应命中本地缓存并返回准备结果");
        assert_eq!(prepared.source, "cache");
        assert_eq!(prepared.entry_path, "index.html");
        assert!(prepared
            .preview_url
            .contains("/demo-cache/2.1.0/index.html"));
    }
}
