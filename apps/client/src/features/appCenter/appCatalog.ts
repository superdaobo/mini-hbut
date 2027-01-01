// src/features/appCenter/appCatalog.ts
//
// Issue #1253：应用中心公开目录前端数据层。
// 对齐 student-auth GET /school/apps/catalog 冻结契约：
//   - 严格按白名单字段归一化为 AppCenterEntry，绝对丢弃 client_secret / token 等未知字段；
//   - 严格校验 launch_url（生产禁 http://、禁 userinfo、禁 javascript: 等危险协议）与 allowed_origins；
//   - loadAppCenterCatalog 永不抛异常，清晰区分三态：remote / empty / error（HTTP 200 但 JSON 畸形必判 error）。

import { invokeNative, isTauriRuntime } from '../../platform/native'

/** 归一化后的应用中心上架条目（严格白名单，绝不含任何 secret/token） */
export interface AppCenterEntry {
  appId: string
  sdkVersion?: 2
  name: string
  description: string
  iconUrl: string
  launchUrl: string
  allowedOrigins: string[]
  loginMode: string
  source: string
  casdoorClientId: string
  updatedAt: number
}

/** 推荐应用统一模型（兼容首屏内置应用与远端审核上架应用） */
export interface RecommendedAppEntry extends AppCenterEntry {
  isBuiltin?: boolean
  builtinTargetView?: string
  iconKey?: string
}

export type AppCenterCatalogStatus = 'remote' | 'empty' | 'error'

export interface AppCenterCatalogResult {
  status: AppCenterCatalogStatus
  apps: AppCenterEntry[]
  reason?: string
}

export interface AppCenterUrlOptions {
  /** 仅本地联调显式开启：放行 http://127.0.0.1 与 http://localhost；生产默认 false */
  allowLocal?: boolean
}

export interface LoadAppCenterCatalogDeps extends AppCenterUrlOptions {
  /** 注入自定义目录 JSON 拉取器（用于测试或特殊预览环境） */
  fetchJson?: () => Promise<unknown>
  /** 注入 Tauri invoke 替身（用于单测） */
  invokeCatalog?: () => Promise<unknown>
  /** 注入运行时判定（默认 isTauriRuntime） */
  isTauri?: () => boolean
}

const MAX_APP_ID_LEN = 128
const MAX_NAME_LEN = 128
const MAX_DESC_LEN = 512
const MAX_URL_LEN = 2048
const MAX_TOKEN_LEN = 64
const MAX_CLIENT_ID_LEN = 128
const MAX_ORIGINS_PER_APP = 32

const ASCII_IDENTIFIER_RE = /^[A-Za-z0-9._-]+$/
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/g

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const cleanText = (value: unknown, maxLen: number): string => {
  if (typeof value !== 'string') return ''
  return value.trim().replace(CONTROL_CHAR_RE, '').slice(0, maxLen)
}

const cleanIdentifier = (value: unknown, maxLen: number): string => {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > maxLen || !ASCII_IDENTIFIER_RE.test(trimmed)) return ''
  return trimmed
}

const isLoopbackHostname = (hostname: string): boolean =>
  hostname === '127.0.0.1' || hostname === 'localhost'

/** 默认本地开关：仅开发环境且显式设置 VITE_HBUT_APP_CENTER_ALLOW_LOCAL=1 时放行回环 HTTP */
const resolveAllowLocal = (options?: AppCenterUrlOptions): boolean => {
  if (typeof options?.allowLocal === 'boolean') return options.allowLocal
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env
  return Boolean(env?.DEV && String(env?.VITE_HBUT_APP_CENTER_ALLOW_LOCAL || '') === '1')
}

/** 解析受控 URL；非法协议、含 userinfo 或超长一律返回 null */
const parseSafeAppUrl = (raw: unknown, allowLocal: boolean): URL | null => {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_URL_LEN) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.username !== '' || parsed.password !== '') return null
  if (parsed.origin === 'null') return null
  if (parsed.protocol === 'https:') {
    return parsed.hostname ? parsed : null
  }
  if (parsed.protocol === 'http:' && allowLocal && isLoopbackHostname(parsed.hostname)) {
    return parsed
  }
  return null
}

/** 校验目标 URL 是否满足应用中心安全基线 */
export const isAllowedAppUrl = (raw: unknown, options?: AppCenterUrlOptions): boolean =>
  parseSafeAppUrl(raw, resolveAllowLocal(options)) !== null

/** 校验并归一化单个允许源（仅接受纯 origin，不含 path/query/hash/userinfo） */
export const normalizeAppOrigin = (raw: unknown, options?: AppCenterUrlOptions): string | null => {
  const allowLocal = resolveAllowLocal(options)
  const parsed = parseSafeAppUrl(raw, allowLocal)
  if (!parsed) return null
  if (parsed.search !== '' || parsed.hash !== '') return null
  if (parsed.pathname !== '' && parsed.pathname !== '/') return null
  return parsed.origin
}

/**
 * 严格按白名单将后端原始条目归一化为 AppCenterEntry。
 * 缺必需字段、launch_url 非法、allowed_origins 为空或 launch_url origin 越界时返回 null。
 */
export const normalizeAppCenterEntry = (
  raw: unknown,
  options?: AppCenterUrlOptions
): AppCenterEntry | null => {
  if (!isPlainObject(raw)) return null
  const allowLocal = resolveAllowLocal(options)

  const appId = cleanIdentifier(raw.app_id, MAX_APP_ID_LEN)
  const name = cleanText(raw.name, MAX_NAME_LEN)
  if (!appId || !name) return null

  const launchParsed = parseSafeAppUrl(raw.launch_url, allowLocal)
  if (!launchParsed) return null

  if (!Array.isArray(raw.allowed_origins)) return null
  const allowedOrigins: string[] = []
  for (const item of raw.allowed_origins.slice(0, MAX_ORIGINS_PER_APP)) {
    const normalized = normalizeAppOrigin(item, { allowLocal })
    if (normalized && !allowedOrigins.includes(normalized)) {
      allowedOrigins.push(normalized)
    }
  }
  if (allowedOrigins.length === 0 || !allowedOrigins.includes(launchParsed.origin)) {
    return null
  }

  const iconParsed = parseSafeAppUrl(raw.icon_url, allowLocal)
  const updatedAtRaw = Number(raw.updated_at)
  const updatedAt = Number.isSafeInteger(updatedAtRaw) && updatedAtRaw >= 0 ? updatedAtRaw : 0

  // 严格白名单构造新对象：绝不展开 raw，杜绝 client_secret / token 等字段进入内存
  return {
    appId,
    ...(raw.sdk_version === 2 ? { sdkVersion: 2 as const } : {}),
    name,
    description: cleanText(raw.description, MAX_DESC_LEN),
    iconUrl: iconParsed ? iconParsed.href : '',
    launchUrl: launchParsed.href,
    allowedOrigins,
    loginMode: cleanIdentifier(raw.login_mode, MAX_TOKEN_LEN),
    source: cleanIdentifier(raw.source, MAX_TOKEN_LEN),
    casdoorClientId: cleanText(raw.casdoor_client_id, MAX_CLIENT_ID_LEN),
    updatedAt
  }
}

/** 启动前二次安全闸门：确认条目含有效标识、合法 launchUrl 且其 origin 位于 allowedOrigins 内 */
export const canLaunchApp = (
  entry: Partial<AppCenterEntry> | null | undefined,
  options?: AppCenterUrlOptions
): boolean => {
  if (!entry || typeof entry !== 'object') return false
  const allowLocal = resolveAllowLocal(options)
  const appId = cleanIdentifier(entry.appId, MAX_APP_ID_LEN)
  const name = cleanText(entry.name, MAX_NAME_LEN)
  if (!appId || !name) return false
  const launchParsed = parseSafeAppUrl(entry.launchUrl, allowLocal)
  if (!launchParsed) return false
  if (!Array.isArray(entry.allowedOrigins) || entry.allowedOrigins.length === 0) return false
  const normalizedOrigins = entry.allowedOrigins
    .map((origin) => normalizeAppOrigin(origin, { allowLocal }))
    .filter((origin): origin is string => origin !== null)
  if (normalizedOrigins.length === 0) return false
  return normalizedOrigins.includes(launchParsed.origin)
}

/**
 * 解析目录响应为清晰三态（remote / empty / error）。
 * HTTP 200 但响应非 `{ ok: true, apps: [...] }` 时一律判为 error，不误判为空目录。
 */
export const parseAppCenterCatalogPayload = (
  payload: unknown,
  options?: AppCenterUrlOptions
): AppCenterCatalogResult => {
  if (!isPlainObject(payload)) {
    return { status: 'error', apps: [], reason: 'malformed_response' }
  }
  if (payload.ok !== true) {
    const reason = cleanIdentifier(payload.reason, MAX_TOKEN_LEN) || 'catalog_unavailable'
    return { status: 'error', apps: [], reason }
  }
  if (!Array.isArray(payload.apps)) {
    return { status: 'error', apps: [], reason: 'malformed_response' }
  }
  const apps: AppCenterEntry[] = []
  const seenIds = new Set<string>()
  for (const item of payload.apps) {
    const entry = normalizeAppCenterEntry(item, options)
    if (!entry || seenIds.has(entry.appId)) continue
    seenIds.add(entry.appId)
    apps.push(entry)
  }
  if (apps.length === 0) {
    return { status: 'empty', apps: [] }
  }
  return { status: 'remote', apps }
}

/**
 * 拉取应用中心已审核目录（永不抛异常）。
 * - 注入 `fetchJson` / `invokeCatalog` 时优先调用注入实现；
 * - 默认在 Tauri 运行时调用 `invokeNative('app_center_fetch_catalog')`；
 * - Web 预览环境无 Tauri 运行时时优雅降级返回 `empty`。
 */
export const loadAppCenterCatalog = async (
  deps: LoadAppCenterCatalogDeps = {}
): Promise<AppCenterCatalogResult> => {
  const options: AppCenterUrlOptions = { allowLocal: deps.allowLocal }
  try {
    let payload: unknown
    if (typeof deps.fetchJson === 'function') {
      payload = await deps.fetchJson()
    } else if (typeof deps.invokeCatalog === 'function') {
      payload = await deps.invokeCatalog()
    } else {
      const inTauri = typeof deps.isTauri === 'function' ? deps.isTauri() : isTauriRuntime()
      if (!inTauri) {
        return { status: 'empty', apps: [], reason: 'web_preview' }
      }
      payload = await invokeNative<unknown>('app_center_fetch_catalog')
    }
    return parseAppCenterCatalogPayload(payload, options)
  } catch {
    return { status: 'error', apps: [], reason: 'network_error' }
  }
}
