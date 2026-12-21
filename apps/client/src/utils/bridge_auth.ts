/**
 * Bridge 会话令牌（#1163 T02）：主窗口专属凭据 + 统一注入。
 *
 * 契约（见 docs/architecture/contracts/facts-and-baseline.md §4 C3 与本轮 T02 决议）：
 * - 令牌只能由**主窗口**经原生命令 `bridge_session_token` 取得；
 * - 只驻留内存（模块级变量），**绝不**写入 localStorage / sessionStorage / IndexedDB /
 *   URL / 日志 / 子页面，也不挂到 `window` 上供其他 origin 读取；
 * - 非 Tauri 运行时（纯浏览器预览、测试环境）一律返回 `null`，调用方走无桥降级路径；
 * - 仅当本地接入层明确拒绝旧令牌，且原生层确认已轮换时，允许只读操作重试一次。
 */

import { invokeNative, isNativeHostRuntime } from '../platform/native'
import { isHarmonyRuntime } from '../platform/runtime'

const BRIDGE_SESSION_TOKEN_COMMAND = 'bridge_session_token'

let generation = 0
let cachedToken: string | null = null
let inflight: Promise<string | null> | null = null

/** 仅供测试与 401 后的重取使用；不得暴露给业务代码随意调用。 */
export const resetBridgeSessionToken = (): void => {
  generation++
  cachedToken = null
  inflight = null
}

/** 取当前窗口的 Bridge 会话令牌；取不到返回 null（不抛错）。 */
export const getBridgeSessionToken = async (): Promise<string | null> => {
  if (!isNativeHostRuntime()) return null
  if (cachedToken) return cachedToken
  if (inflight) return inflight

  const requested = generation
  inflight = (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      // Native replies can get lost across a suspended WebView. A single lost reply
      // must not keep every later bridge consumer waiting on the same promise.
      const value = await Promise.race([
        invokeNative<string | null>(BRIDGE_SESSION_TOKEN_COMMAND),
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 2500) })
      ])
      const token = typeof value === 'string' ? value.trim() : ''
      if (requested !== generation) return null
      cachedToken = token || null
      return cachedToken
    } catch {
      // 模块窗口 / 桥未启用 / 命令缺失：一律降级为「无凭据」，不重试、不记录令牌内容。
      return null
    } finally {
      clearTimeout(timer)
      if (requested === generation) inflight = null
    }
  })()

  return inflight
}

const asHeaderRecord = (headers: HeadersInit | undefined): Record<string, string> => {
  const record: Record<string, string> = {}
  if (!headers) return record
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    headers.forEach((value, key) => {
      record[key] = value
    })
    return record
  }
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) record[key] = value
    return record
  }
  return { ...(headers as Record<string, string>) }
}

const authorized = (headers: HeadersInit | undefined, token: string | null) => {
  const base = asHeaderRecord(headers)
  if (!token) return base
  // Avoid duplicate Authorization after conversion from a Headers object with lowercase keys.
  for (const name of Object.keys(base)) {
    if (name.toLowerCase() === 'authorization') delete base[name]
  }
  return { ...base, Authorization: `Bearer ${token}` }
}

/** 在给定 headers 上补充 Bridge 凭据（无令牌时原样返回）。 */
export const withBridgeAuthHeaders = async (
  headers: HeadersInit | undefined
): Promise<Record<string, string>> => {
  return authorized(headers, await getBridgeSessionToken())
}

const localBridgeUrl = (url: string) => {
  const trimmed = String(url || '').trim()
  if (
    isHarmonyRuntime() &&
    (trimmed === '/bridge' || trimmed.startsWith('/bridge/') || trimmed.startsWith('/bridge?'))
  ) {
    return true
  }
  try {
    const target = new URL(trimmed)
    if (
      isHarmonyRuntime() &&
      target.protocol === 'minihbut-app:' &&
      target.hostname === 'localhost' &&
      (target.pathname === '/bridge' || target.pathname.startsWith('/bridge/'))
    ) {
      return true
    }
    return target.protocol === 'http:' && target.port === '4399' &&
      (target.hostname === '127.0.0.1' || target.hostname === 'localhost') &&
      !target.username && !target.password
  } catch {
    return false
  }
}

export type BridgeRequest = RequestInit & {
  /** Only for POST endpoints which read existing data and have no side effects. */
  readOnly?: boolean
}

export const bridgeFetch = async (url: string, init: BridgeRequest = {}): Promise<Response> => {
  const { readOnly, ...options } = init
  if (!localBridgeUrl(url) || !isNativeHostRuntime()) return fetch(url, options)
  const send = (token: string | null) => fetch(url, { ...options, headers: authorized(options.headers, token) })
  const token = await getBridgeSessionToken()
  const response = await send(token)
  if (response.status !== 401) return response

  // A late rejection of an old request must not evict a newer token or its in-flight read.
  if (token && cachedToken === token) resetBridgeSessionToken()
  const method = (options.method || 'GET').toUpperCase()
  const repeatable = method === 'GET' || method === 'HEAD' ||
    (method === 'POST' && readOnly === true && typeof options.body === 'string')
  if (!repeatable || options.signal?.aborted || response.headers?.get('x-hbut-bridge-session') !== 'rejected') {
    return response
  }
  const refreshed = await getBridgeSessionToken()
  if (!refreshed || token === refreshed || options.signal?.aborted) return response
  void response.body?.cancel().catch(() => {})
  const retry = await send(refreshed)
  if (retry.status === 401 && cachedToken === refreshed) resetBridgeSessionToken()
  return retry
}
