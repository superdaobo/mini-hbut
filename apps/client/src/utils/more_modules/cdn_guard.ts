/**
 * src/utils/more_modules/cdn_guard.ts —— #1443 模块 CDN 调试覆盖源防污染与回落守卫。
 *
 * 安全与稳定性边界：
 * 1. **生产构建免疫污染（`!import.meta.env?.DEV`）**：
 *    无条件忽略 `localStorage['hbu_debug_module_cdn_base']` 与 `globalThis.__HBUT_MODULE_CDN_BASE_OVERRIDE__`，
 *    并主动移除 `localStorage` 中可能残留的历史调试键，永远返回官方生产 CDN；
 * 2. **DEV 构建严格校验**：
 *    只接受无 userinfo 的合法 `http://` / `https://` URL，非法存储值立即清除并忽略；
 * 3. **失效本地回环端口自动回落**：
 *    识别回环地址（`127.0.0.1` / `localhost` / `::1`）并在候选 URL 构造与相对路径提取时
 *    保留官方线上主 CDN 兜底，防止未启动的本地调试端口拖死游乐场或锁死陈旧缓存。
 */

export const DEFAULT_MODULE_CDN_BASE = 'https://hbut.6661111.xyz/modules'
export const MODULE_CDN_OVERRIDE_STORAGE_KEY = 'hbu_debug_module_cdn_base'

export interface ModuleCdnStorageLike {
  getItem?: (key: string) => string | null
  removeItem?: (key: string) => void
}

export interface ResolveModuleCdnOptions {
  isDev?: boolean
  storage?: ModuleCdnStorageLike | null
  globalOverride?: unknown
}

const safeText = (value: unknown): string => String(value ?? '').trim()

/** 校验并归一化模块 CDN 基址：仅接受无 userinfo 的合法 http(s) URL，去尾斜杠；无效返回 '' */
export const normalizeModuleCdnBase = (raw: unknown): string => {
  const text = safeText(raw)
  if (!text) return ''
  try {
    const parsed = new URL(text)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    if (!parsed.hostname) return ''
    if (parsed.username || parsed.password) return ''
    return text.replace(/\/+$/, '')
  } catch {
    return ''
  }
}

/** 判定 URL 是否指向本机回环调试地址（127.0.0.1 / localhost / ::1） */
export const isLoopbackModuleCdnBase = (raw: unknown): boolean => {
  const normalized = normalizeModuleCdnBase(raw)
  if (!normalized) return false
  try {
    const host = new URL(normalized).hostname.toLowerCase().replace(/^\[|\]$/g, '')
    return host === '127.0.0.1' || host === 'localhost' || host === '::1'
  } catch {
    return false
  }
}

/** 安全清除 localStorage 中残留的 `hbu_debug_module_cdn_base` */
export const clearStoredModuleCdnOverride = (
  storage: ModuleCdnStorageLike | null | undefined = globalThis?.localStorage
): void => {
  try {
    if (!storage || typeof storage.removeItem !== 'function') return
    if (typeof storage.getItem === 'function' && storage.getItem(MODULE_CDN_OVERRIDE_STORAGE_KEY) === null) {
      return
    }
    storage.removeItem(MODULE_CDN_OVERRIDE_STORAGE_KEY)
  } catch {
    // 存储不可用时静默忽略
  }
}

/**
 * 解析当前生效的模块 CDN 基址。
 * - 非 DEV 生产构建：无条件忽略并清理 `hbu_debug_module_cdn_base`，恒返回官方主 CDN；
 * - DEV 构建：优先合法的 `__HBUT_MODULE_CDN_BASE_OVERRIDE__`，其次合法的 localStorage 覆盖值
 *   （无效值主动清理并回落官方主 CDN）。
 */
export const resolveModuleCdnBase = (options: ResolveModuleCdnOptions = {}): string => {
  const isDev = typeof options.isDev === 'boolean' ? options.isDev : Boolean(import.meta.env?.DEV)
  const storage =
    'storage' in options ? options.storage : (globalThis?.localStorage as ModuleCdnStorageLike | undefined)

  // 生产构建门控必须出现在读取任何调试覆盖缝之前
  if (!isDev) {
    clearStoredModuleCdnOverride(storage)
    return DEFAULT_MODULE_CDN_BASE
  }

  const globalRaw =
    'globalOverride' in options
      ? options.globalOverride
      : (globalThis as { __HBUT_MODULE_CDN_BASE_OVERRIDE__?: unknown }).__HBUT_MODULE_CDN_BASE_OVERRIDE__
  const validGlobal = normalizeModuleCdnBase(globalRaw)
  if (validGlobal) return validGlobal

  try {
    if (storage && typeof storage.getItem === 'function') {
      const stored = storage.getItem(MODULE_CDN_OVERRIDE_STORAGE_KEY)
      if (stored !== null && stored !== undefined) {
        const validStored = normalizeModuleCdnBase(stored)
        if (validStored) return validStored
        // 非法或空串覆盖值主动清理，防止反复触发异常
        if (typeof storage.removeItem === 'function') {
          storage.removeItem(MODULE_CDN_OVERRIDE_STORAGE_KEY)
        }
      }
    }
  } catch {
    // 忽略存储读取异常并回落官方主 CDN
  }

  return DEFAULT_MODULE_CDN_BASE
}

export const isModuleCdnOverrideActive = (options: ResolveModuleCdnOptions = {}): boolean =>
  resolveModuleCdnBase(options) !== DEFAULT_MODULE_CDN_BASE

export const isLoopbackModuleCdnOverrideActive = (options: ResolveModuleCdnOptions = {}): boolean => {
  const base = resolveModuleCdnBase(options)
  return base !== DEFAULT_MODULE_CDN_BASE && isLoopbackModuleCdnBase(base)
}

/** 根据模块相对路径构造官方主 CDN URL（作为调试源失效时的首选回落） */
export const buildOfficialModuleCdnUrl = (relativePath: unknown): string => {
  const safePath = safeText(relativePath).replace(/^\/+/, '')
  if (!safePath) return ''
  return `${DEFAULT_MODULE_CDN_BASE}/${safePath}`
}

/**
 * 从绝对模块 URL 中提取相对路径：
 * 1. 先匹配标准目录前缀（`/dist/modules/`、`/website/public/modules/`、`/modules/`）；
 * 2. 若未命中且与当前生效 CDN 基址同前缀（例如本地调试服务直接挂载根路径 `http://127.0.0.1:8899/main/...`），
 *    剥离基址前缀得到相对路径，确保能派生出官方线上源回落候选。
 */
export const extractModuleRelativePathWithBase = (
  absoluteUrl: unknown,
  activeBase: string = resolveModuleCdnBase()
): string => {
  const absolute = safeText(absoluteUrl)
  if (!absolute) return ''
  try {
    const parsed = new URL(absolute)
    const pathname = parsed.pathname.replace(/\\/g, '/')
    const markers = ['/dist/modules/', '/website/public/modules/', '/modules/']
    for (const marker of markers) {
      const index = pathname.toLowerCase().indexOf(marker.toLowerCase())
      if (index >= 0) {
        return pathname.slice(index + marker.length).replace(/^\/+/, '')
      }
    }
    const normalizedBase = normalizeModuleCdnBase(activeBase)
    if (normalizedBase) {
      const basePrefix = `${normalizedBase}/`
      if (absolute.startsWith(basePrefix)) {
        return absolute.slice(basePrefix.length).split(/[?#]/, 1)[0].replace(/^\/+/, '')
      }
    }
  } catch {
    // ignore
  }
  return ''
}

/** 从已解析成功的 catalog URL 推导其所在 CDN 基址（回落官方源后供 manifest 解析复用） */
export const deriveCatalogCdnBase = (resolvedCatalogUrl: unknown, channel: unknown): string => {
  const urlText = safeText(resolvedCatalogUrl).split(/[?#]/, 1)[0]
  const ch = safeText(channel)
  if (!urlText || !ch) return ''
  const suffix = `/${ch}/catalog.json`
  if (urlText.toLowerCase().endsWith(suffix.toLowerCase())) {
    return normalizeModuleCdnBase(urlText.slice(0, urlText.length - suffix.length))
  }
  return ''
}

/**
 * 组合首轮候选 URL：
 * - 默认官方源：沿用 `[currentBaseUrl, githubPagesUrl, absolute]`；
 * - 本地回环调试源（如 `127.0.0.1:8899`）：保留本地优先，但紧跟官方主 CDN 与 GitHub Pages，
 *   确保本地调试端口未启动时自动回落官方线上源；
 * - 其它自定义覆盖源：优先覆盖源，附带官方主 CDN 兜底。
 */
export const selectPrimaryModuleCandidates = (params: {
  currentBaseUrl: string
  normalizedRelativePath: string
  githubPagesUrl: string
  absoluteUrl: string
}): string[] => {
  if (!isModuleCdnOverrideActive()) {
    return [params.currentBaseUrl, params.githubPagesUrl, params.absoluteUrl]
  }
  const officialUrl = buildOfficialModuleCdnUrl(params.normalizedRelativePath)
  if (isLoopbackModuleCdnOverrideActive()) {
    return [params.currentBaseUrl, officialUrl, params.githubPagesUrl]
  }
  return [params.currentBaseUrl, officialUrl]
}

/** 若 manifest 已从失效回环源回落到线上源，则重排 packageUrls，避免下载阶段再撞死端口 */
export const normalizeFallbackPackageUrls = (
  packageUrl: string,
  candidates: readonly string[],
  resolvedManifestUrl: string
): { urls: string[]; fellBackFromLoopback: boolean } => {
  const fellBackFromLoopback =
    isLoopbackModuleCdnOverrideActive() && !isLoopbackModuleCdnBase(resolvedManifestUrl)
  if (!fellBackFromLoopback) {
    return { urls: [...candidates], fellBackFromLoopback: false }
  }
  const filtered = candidates.filter((item) => !isLoopbackModuleCdnBase(item))
  return {
    urls: Array.from(new Set([packageUrl, ...filtered].filter(Boolean))),
    fellBackFromLoopback: true
  }
}
