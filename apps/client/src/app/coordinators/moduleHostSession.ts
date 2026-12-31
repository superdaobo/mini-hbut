import { sanitizeModuleLaunchUrl } from '../../utils/more_modules/launch_url'
import { MODULE_HOST_SESSION_KEY } from '../state/constants'

type MoreModulesApi = typeof import('../../utils/more_modules')

// 按需加载 more_modules：模块包下载/解压/目录逻辑体积较大，不应随首页预加载。
const loadModuleHostSessionApi = (): Promise<MoreModulesApi> => import('../../utils/more_modules')

const buildModuleHostSessionFromSource = (payload: Record<string, unknown>, api: MoreModulesApi) => {
  const { canUseLocalModuleBridgePreview, isLocalModuleBridgePreviewUrl, resolveModuleHostPreviewSource } = api
  const raw = payload && typeof payload === 'object' ? payload : {}
  const resolved = resolveModuleHostPreviewSource(raw)
  const rawPreviewUrl = String(raw.preview_url || raw.previewUrl || '').trim()
  const rawPreviewMode = String(raw.preview_mode || raw.previewMode || '').trim()
  const sanitizedPreviewUrl =
    !canUseLocalModuleBridgePreview() && isLocalModuleBridgePreviewUrl(resolved.resolvedPreviewUrl)
      ? ''
      : sanitizeModuleLaunchUrl(resolved.resolvedPreviewUrl)
  const sanitizedLocalPreviewUrl =
    !canUseLocalModuleBridgePreview() &&
    isLocalModuleBridgePreviewUrl(String(raw.local_preview_url || raw.localPreviewUrl || resolved.localPreviewUrl || '').trim())
      ? ''
      : sanitizeModuleLaunchUrl(raw.local_preview_url || raw.localPreviewUrl || resolved.localPreviewUrl)
  const bridgeBlocked =
    !canUseLocalModuleBridgePreview() && (isLocalModuleBridgePreviewUrl(rawPreviewUrl) || rawPreviewMode === 'tauri-local')
  const normalizedPreviewMode = String(resolved.sourceKind || '').trim() || (bridgeBlocked ? '' : rawPreviewMode)
  const normalizedInvalidReason = String(
    raw.invalid_reason || raw.invalidReason || (!sanitizedPreviewUrl && bridgeBlocked ? 'tauri-bridge-blocked' : '')
  ).trim()
  return {
    module_id: String(raw.module_id || raw.moduleId || '').trim(),
    module_name: String(raw.module_name || raw.moduleName || '').trim(),
    preview_url: sanitizedPreviewUrl,
    version: String(raw.version || '').trim(),
    min_compatible_version: String(raw.min_compatible_version || raw.minCompatibleVersion || '').trim(),
    channel: String(raw.channel || 'main').trim() || 'main',
    local_ready: !!sanitizedPreviewUrl && raw.local_ready !== false,
    source: String(raw.source || '').trim(),
    preview_mode: normalizedPreviewMode,
    invalid_reason: normalizedInvalidReason,
    open_url: sanitizeModuleLaunchUrl(raw.open_url || raw.openUrl || resolved.openUrl),
    package_url: String(raw.package_url || raw.packageUrl || resolved.packageUrl || '').trim(),
    package_urls: Array.isArray(raw.package_urls)
      ? raw.package_urls
      : Array.isArray(raw.packageUrls)
        ? raw.packageUrls
        : resolved.packageUrls,
    entry_path: String(raw.entry_path || raw.entryPath || resolved.entryPath || '').trim(),
    resolved_entry_path: String(raw.resolved_entry_path || raw.resolvedEntryPath || resolved.resolvedEntryPath || '').trim(),
    local_preview_url: sanitizedLocalPreviewUrl,
    site_root_path: String(raw.site_root_path || raw.siteRootPath || resolved.siteRootPath || '').trim(),
    bundle_zip_path: String(raw.bundle_zip_path || raw.bundleZipPath || resolved.bundleZipPath || '').trim(),
    cache_dir: String(raw.cache_dir || '').trim(),
    bundle_path: String(raw.bundle_path || '').trim(),
    manifest_url: String(raw.manifest_url || raw.manifestUrl || resolved.manifestUrl || '').trim(),
    manifest_checked_at: String(raw.manifest_checked_at || raw.manifestCheckedAt || '').trim(),
    // #905：启动来源（'classic' | 'game_center'）。宿主据此走远程 HTTPS 优先 + 会话恢复取票。
    launch_surface: String(raw.launch_surface || raw.launchSurface || 'classic').trim() || 'classic',
    // #1169：声明值字段；真正判定信任的是 Rust 侧验签。
    trusted: raw.trusted === true,
    remote_manifest: raw.remote_manifest && typeof raw.remote_manifest === 'object' ? raw.remote_manifest : undefined,
    permissions: Array.isArray(raw.permissions)
      ? raw.permissions.filter((item) => typeof item === 'string')
      : []
  }
}

const writeModuleHostSessionStorage = (payload: Record<string, unknown>) => {
  try {
    // 官网签名清单只随本次导航传递，恢复旧页面需要重新从目录启动才可授权。
    localStorage.setItem(MODULE_HOST_SESSION_KEY, JSON.stringify({ ...payload, remote_manifest: undefined }))
  } catch {
    // ignore storage failure
  }
}

const readStoredPayload = (): Record<string, unknown> => {
  try {
    const raw = localStorage.getItem(MODULE_HOST_SESSION_KEY)
    return raw ? JSON.parse(raw) as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

export const createModuleHostSessionStore = () => {
  const readModuleHostSession = async () => {
    const api = await loadModuleHostSessionApi()
    const normalized = buildModuleHostSessionFromSource(readStoredPayload(), api)
    writeModuleHostSessionStorage(normalized)
    return normalized
  }

  const persistModuleHostSession = async (payload: Record<string, unknown>) => {
    const api = await loadModuleHostSessionApi()
    const normalized = buildModuleHostSessionFromSource(payload, api)
    writeModuleHostSessionStorage(normalized)
    return normalized
  }

  const repairModuleHostSession = async (payload: Record<string, unknown>) => {
    try {
      const api = await loadModuleHostSessionApi()
      const repaired = await api.normalizeModuleHostSessionPayload(payload || {})
      const normalized = buildModuleHostSessionFromSource(repaired as Record<string, unknown>, api)
      writeModuleHostSessionStorage(normalized)
      return normalized
    } catch {
      const raw = payload && typeof payload === 'object' ? payload : {}
      const fallback = { ...raw, preview_url: sanitizeModuleLaunchUrl(raw.preview_url || raw.previewUrl || '') }
      writeModuleHostSessionStorage(fallback)
      return fallback
    }
  }

  return { readModuleHostSession, persistModuleHostSession, repairModuleHostSession }
}
