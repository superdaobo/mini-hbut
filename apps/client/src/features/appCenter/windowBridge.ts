// src/features/appCenter/windowBridge.ts
//
// #1251（路线 A）：应用中心第三方应用桌面独立无权限子窗口的前端类型安全桥接层。
//
// 安全边界：
// - 桌面端打开独立 incognito 子窗口（label 为 `app-center-<appId>`，永不为 `"main"`，零 IPC 权限）；
// - 移动端 / 非桌面端绝不回退不安全 iframe，返回结构化 `{ ok: false, fallback: 'external_browser', ... }`；
// - `allowedOrigins` 为空或包含通配符 / 非裸 HTTPS / userinfo 时一律 fail closed 拒绝；
// - 订阅 `app-center://school-login-request` 时复用 `parseMiniHbutDeepLink` 做二次形状校验，
//   绝不将 `code` 或原始深链打印到日志或持久化存储。

import { parseMiniHbutDeepLink } from '../../platform/deep_link'
import { invokeNative, isTauriDesktopRuntime, isTauriRuntime } from '../../platform/native'

/** 子窗口拦截 `minihbut://school-login` 后由 Rust 向 `"main"` 窗口转发的事件名 */
export const APP_CENTER_SCHOOL_LOGIN_EVENT = 'app-center://school-login-request'

/** 第三方应用 ID 严格正则（与 Rust `validate_app_window_id` 对齐：2~64 位小写字母/数字/下划线/连字符） */
export const APP_CENTER_APP_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,63}$/

/** 独立子窗口固定 label 前缀（确保永远不会等于 `"main"`） */
export const APP_CENTER_WINDOW_PREFIX = 'app-center-'

/** 裸端口校验正则（非 0 开头的纯数字） */
const STRICT_PORT_PATTERN = /^[1-9]\d{0,4}$/

export interface AppOriginValidationOptions {
  /** 仅本地联调测试显式开启：允许 `http://127.0.0.1:<port>`（默认 false，严格仅 HTTPS） */
  allowLocal?: boolean
}

export interface OpenApprovedAppWindowParams {
  appId: string
  title: string
  launchUrl: string
  allowedOrigins: readonly string[]
  studentId?: string
}

export interface ClearApprovedAppProfileResult {
  ok: boolean
  closedWindows: number
  cleared: boolean
  deferredCleanup: boolean
}

export type OpenApprovedAppWindowResult =
  | {
      ok: true
      windowLabel: string
      reused?: boolean
    }
  | {
      ok: false
      fallback: 'external_browser'
      reason: string
    }

export interface AppCenterSchoolLoginPayload {
  appId: string
  requestId: string
  code: string
}

export type AppCenterSchoolLoginHandler = (
  payload: AppCenterSchoolLoginPayload
) => void | Promise<void>

const hasControlChars = (value: string): boolean => /[\u0000-\u001F\u007F]/.test(value)

const rawAuthorityContainsAt = (rawUrl: string): boolean => {
  const schemeSep = rawUrl.indexOf('://')
  if (schemeSep < 0) return false
  const rest = rawUrl.slice(schemeSep + 3)
  const endIdx = rest.search(/[/?#]/)
  const authority = endIdx >= 0 ? rest.slice(0, endIdx) : rest
  return authority.includes('@')
}

const parseStrictAuthority = (
  authority: string
): { host: string; port: number | null } | null => {
  if (
    !authority ||
    /[/?#@*\\\s]/.test(authority) ||
    hasControlChars(authority)
  ) {
    return null
  }

  let rawHost = ''
  let port: number | null = null

  if (authority.startsWith('[')) {
    const closeIdx = authority.indexOf(']')
    if (closeIdx < 0) return null
    rawHost = authority.slice(0, closeIdx + 1)
    const rest = authority.slice(closeIdx + 1)
    if (rest) {
      if (!rest.startsWith(':')) return null
      const portStr = rest.slice(1)
      if (!STRICT_PORT_PATTERN.test(portStr)) return null
      const parsedPort = Number(portStr)
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) return null
      port = parsedPort
    }
  } else {
    const colonIdx = authority.indexOf(':')
    if (colonIdx >= 0) {
      rawHost = authority.slice(0, colonIdx)
      const portStr = authority.slice(colonIdx + 1)
      if (portStr.includes(':') || !STRICT_PORT_PATTERN.test(portStr)) return null
      const parsedPort = Number(portStr)
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) return null
      port = parsedPort
    } else {
      rawHost = authority
    }
  }

  if (!rawHost || rawHost.startsWith('.') || rawHost.endsWith('.')) {
    return null
  }
  return { host: rawHost, port }
}

/** 校验第三方应用 ID 是否合法（与 Rust 侧 `validate_app_window_id` 严格同构） */
export const isValidAppWindowId = (appId: unknown): appId is string =>
  typeof appId === 'string' && APP_CENTER_APP_ID_PATTERN.test(appId)

/**
 * 校验并归一裸 origin：`https://host[:port]`（小写 host、无 path/query/hash、无 userinfo、无 `*`）。
 * 非法输入一律返回空串 `''`（fail closed）。
 */
export const normalizeBareAppOrigin = (
  origin: unknown,
  options: AppOriginValidationOptions = {}
): string => {
  if (typeof origin !== 'string' || !origin) return ''
  if (origin !== origin.trim() || hasControlChars(origin) || /[*?#@\\\s]/.test(origin)) {
    return ''
  }

  const allowLocal = options.allowLocal === true

  if (origin.startsWith('https://')) {
    const authority = origin.slice('https://'.length)
    const parsedAuth = parseStrictAuthority(authority)
    if (!parsedAuth) return ''
    if (parsedAuth.host !== parsedAuth.host.toLowerCase()) return ''
    try {
      const parsed = new URL(origin)
      if (
        parsed.protocol !== 'https:' ||
        parsed.username !== '' ||
        parsed.password !== '' ||
        parsed.pathname !== '/' ||
        parsed.search !== '' ||
        parsed.hash !== '' ||
        parsed.hostname !== parsedAuth.host
      ) {
        return ''
      }
      return parsed.origin
    } catch {
      return ''
    }
  }

  if (origin.startsWith('http://')) {
    if (!allowLocal) return ''
    const authority = origin.slice('http://'.length)
    const parsedAuth = parseStrictAuthority(authority)
    if (!parsedAuth || parsedAuth.host !== '127.0.0.1' || parsedAuth.port === null) {
      return ''
    }
    try {
      const parsed = new URL(origin)
      if (
        parsed.protocol !== 'http:' ||
        parsed.hostname !== '127.0.0.1' ||
        parsed.username !== '' ||
        parsed.password !== '' ||
        parsed.pathname !== '/' ||
        parsed.search !== '' ||
        parsed.hash !== ''
      ) {
        return ''
      }
      return parsed.origin
    } catch {
      return ''
    }
  }

  return ''
}

/**
 * 判定启动地址是否精确命中非空 `allowedOrigins` 白名单（fail closed）：
 * - 空白名单、包含通配符/非裸 HTTPS 条目的白名单一律返回 `false`；
 * - 拒绝带 userinfo、控制字符或非 `https://` 协议的启动地址（显式 `allowLocal` 时允许 `http://127.0.0.1:<port>`）。
 */
export const isAllowedAppOrigin = (
  launchUrl: unknown,
  allowedOrigins: readonly unknown[],
  options: AppOriginValidationOptions = {}
): boolean => {
  if (!Array.isArray(allowedOrigins) || allowedOrigins.length === 0) return false
  if (typeof launchUrl !== 'string' || hasControlChars(launchUrl)) return false

  const normalizedOrigins: string[] = []
  for (const item of allowedOrigins) {
    const normalized = normalizeBareAppOrigin(item, options)
    if (!normalized) {
      // 白名单内存在任何非法/通配符/非安全条目时整条 fail closed 拒绝
      return false
    }
    normalizedOrigins.push(normalized)
  }

  const raw = launchUrl.trim()
  if (!raw || rawAuthorityContainsAt(raw)) return false

  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return false
  }

  if (parsed.username !== '' || parsed.password !== '') return false

  if (parsed.protocol === 'https:') {
    if (!parsed.hostname) return false
  } else if (parsed.protocol === 'http:') {
    if (options.allowLocal !== true || parsed.hostname !== '127.0.0.1') return false
    const afterScheme = raw.slice('http://'.length)
    const endIdx = afterScheme.search(/[/?#]/)
    const rawAuth = endIdx >= 0 ? afterScheme.slice(0, endIdx) : afterScheme
    const parsedAuth = parseStrictAuthority(rawAuth)
    if (!parsedAuth || parsedAuth.port === null) return false
  } else {
    return false
  }

  return normalizedOrigins.includes(parsed.origin)
}

/**
 * 判定指定应用是否可以在桌面独立无权限子窗口内启动（纯函数，支持测试注入运行时标志）。
 */
export const canLaunchInIsolatedWindow = (
  params: Partial<OpenApprovedAppWindowParams> | null | undefined,
  options: AppOriginValidationOptions & { isDesktopTauri?: boolean } = {}
): boolean => {
  const isDesktop = options.isDesktopTauri ?? isTauriDesktopRuntime()
  if (!isDesktop) return false
  if (!params || typeof params !== 'object') return false
  if (!isValidAppWindowId(params.appId)) return false
  if (!Array.isArray(params.allowedOrigins)) return false
  return isAllowedAppOrigin(params.launchUrl, params.allowedOrigins, {
    allowLocal: options.allowLocal
  })
}

/**
 * 打开经 NAS 审核通过的第三方应用独立无权限子窗口。
 * - 参数不合法或 origin 不在白名单内时直接抛错拒绝（不得降级外部打开恶意地址）；
 * - 移动端/Web 环境直接返回 `{ ok: false, fallback: 'external_browser', reason: 'desktop_window_unsupported' }`。
 */
export const openApprovedAppWindow = async (
  params: OpenApprovedAppWindowParams,
  options: AppOriginValidationOptions = {}
): Promise<OpenApprovedAppWindowResult> => {
  if (!isValidAppWindowId(params?.appId)) {
    throw new Error('应用标识非法，拒绝打开独立窗口')
  }
  if (!isAllowedAppOrigin(params?.launchUrl, params?.allowedOrigins ?? [], options)) {
    throw new Error('应用启动地址不在允许的 HTTPS 来源白名单内')
  }
  if (!isTauriDesktopRuntime()) {
    return {
      ok: false,
      fallback: 'external_browser',
      reason: 'desktop_window_unsupported'
    }
  }

  const title = String(params.title ?? '').trim() || params.appId
  const trimmedStudentId = typeof params.studentId === 'string' ? params.studentId.trim() : ''
  const payload: Record<string, unknown> = {
    appId: params.appId,
    title,
    launchUrl: params.launchUrl.trim(),
    allowedOrigins: [...params.allowedOrigins]
  }
  if (trimmedStudentId) {
    payload.studentId = trimmedStudentId
  }
  return invokeNative<OpenApprovedAppWindowResult>('app_center_open_window', payload)
}

/**
 * 销毁全部 `app-center-*` 独立窗口并清理指定学号（未传或为空时清理全部已知账号）的持久化登录容器。
 * 非桌面 Tauri 环境下安全空操作。
 */
export const clearApprovedAppProfileData = async (
  studentId?: string
): Promise<ClearApprovedAppProfileResult> => {
  if (!isTauriDesktopRuntime()) {
    return {
      ok: true,
      closedWindows: 0,
      cleared: false,
      deferredCleanup: false
    }
  }
  const trimmed = typeof studentId === 'string' ? studentId.trim() : ''
  const raw = await invokeNative<Partial<ClearApprovedAppProfileResult>>(
    'app_center_clear_profile_data',
    {
      studentId: trimmed || null
    }
  )
  return {
    ok: raw?.ok !== false,
    closedWindows:
      typeof raw?.closedWindows === 'number' && Number.isFinite(raw.closedWindows)
        ? raw.closedWindows
        : 0,
    cleared: raw?.cleared === true,
    deferredCleanup: raw?.deferredCleanup === true
  }
}

/**
 * 关闭全部 `app-center-*` 独立窗口并返回关闭数量（供登出/切换账号调用）。
 * 非桌面 Tauri 环境下安全空操作返回 `0`。
 */
export const closeAllApprovedAppWindows = async (): Promise<number> => {
  if (!isTauriDesktopRuntime()) return 0
  const count = await invokeNative<number>('app_center_close_all_windows')
  return typeof count === 'number' && Number.isFinite(count) ? count : 0
}

/**
 * 列出当前已打开的 `app-center-*` 窗口 label。
 * 非桌面 Tauri 环境下返回空数组。
 */
export const listApprovedAppWindows = async (): Promise<string[]> => {
  if (!isTauriDesktopRuntime()) return []
  const labels = await invokeNative<string[]>('app_center_list_windows')
  return Array.isArray(labels)
    ? labels.filter(
        (label): label is string =>
          typeof label === 'string' && label !== 'main' && label.startsWith(APP_CENTER_WINDOW_PREFIX)
      )
    : []
}

/**
 * 解析并严格校验来自 Rust 事件 `app-center://school-login-request` 的负载。
 * 任何畸形、非法 `appId`、非 `school-login` 深链或带 userinfo 的 URL 一律返回 `null`。
 */
export const parseAppCenterSchoolLoginPayload = (
  raw: unknown
): AppCenterSchoolLoginPayload | null => {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  if (!isValidAppWindowId(record.appId)) return null
  if (typeof record.url !== 'string' || !record.url) return null

  const parsed = parseMiniHbutDeepLink(record.url)
  if (!parsed.ok || parsed.link.kind !== 'school-login') return null

  return {
    appId: record.appId,
    requestId: parsed.link.requestId,
    code: parsed.link.code
  }
}

/**
 * 订阅子窗口转发的 `app-center://school-login-request` 事件：
 * 解析并二次校验 `minihbut://school-login` 后回调 `{ appId, requestId, code }`。
 * 非 Tauri 环境安全空操作并返回无副作用清理函数。
 */
export const subscribeAppCenterSchoolLogin = async (
  handler: AppCenterSchoolLoginHandler
): Promise<() => void> => {
  if (!isTauriRuntime()) {
    return () => {}
  }
  try {
    const eventApi = await import('@tauri-apps/api/event')
    const unlisten = await eventApi.listen<unknown>(APP_CENTER_SCHOOL_LOGIN_EVENT, (event) => {
      const parsed = parseAppCenterSchoolLoginPayload(event?.payload)
      if (!parsed) return
      try {
        void Promise.resolve(handler(parsed)).catch(() => {
          // 吞掉未捕获拒绝，避免把敏感回调上下文泄漏到全局错误日志
        })
      } catch {
        // 同步异常同样隔离，不阻断后续事件监听
      }
    })
    return () => {
      try {
        unlisten()
      } catch {
        // 忽略重复退订异常
      }
    }
  } catch {
    return () => {}
  }
}
