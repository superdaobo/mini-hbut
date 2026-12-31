// #1536：原生受控容器（湖工游乐场）宿主侧管理器与网页侧桥协议辅助。
// 网页侧使用 `window.miniHbutNative.send(requestObject)`，不依赖任何 Tauri IPC。

import { invokeNative } from '../../platform/native'

export const PLAYGROUND_CONTAINER_APP_ID = 'mini-hbut-playground'
export const PLAYGROUND_CONTAINER_LABEL = 'mini-app-playground'
export const PLAYGROUND_ALLOWED_ORIGIN = 'https://playground.xn--vhq74jc2fzpchter27a.com'
export const CONTAINER_PROTOCOL_VERSION = 1
export const CONTAINER_BRIDGE_TYPE = 'mini-hbut:container:auth'

export type ContainerAuthAction = 'login' | 'session' | 'logout' | 'heartbeat'

export interface ContainerBridgeRequest {
  protocol_version: number
  type: string
  action: ContainerAuthAction
  request_id: string
}

export interface ContainerBridgeResponse {
  protocol_version: number
  request_id: string
  authenticated?: boolean
  session_expires_at?: string | null
  idle_expires_at?: string | null
  [key: string]: unknown
}

/** 严格校验网页侧桥请求形状：非对象、协议版本不符或非白名单 action 一律拒绝。 */
export function isValidContainerBridgeRequest(input: unknown): input is ContainerBridgeRequest {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false
  const obj = input as Record<string, unknown>
  return (
    obj.protocol_version === CONTAINER_PROTOCOL_VERSION &&
    obj.type === CONTAINER_BRIDGE_TYPE &&
    typeof obj.request_id === 'string' &&
    /^[A-Za-z0-9_-]{1,128}$/.test(obj.request_id) &&
    (obj.action === 'login' ||
      obj.action === 'session' ||
      obj.action === 'logout' ||
      obj.action === 'heartbeat')
  )
}

/** 校验响应是否属于指定 request_id（用于 Promise 配对与来源校验）。 */
export function matchesBridgeRequestId(
  response: unknown,
  expectedRequestId: string
): response is ContainerBridgeResponse {
  if (!response || typeof response !== 'object') return false
  const obj = response as Record<string, unknown>
  return (
    obj.request_id === expectedRequestId &&
    (obj.protocol_version === undefined || obj.protocol_version === CONTAINER_PROTOCOL_VERSION)
  )
}

/**
 * 原生桥收到跨源/非容器消息时的纯函数判定：只允许 playground 精确 HTTPS origin。
 */
export function isAllowedContainerMessageOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin)
    return parsed.protocol === 'https:' && parsed.origin === PLAYGROUND_ALLOWED_ORIGIN
  } catch {
    return false
  }
}

/**
 * 销毁原生容器窗口并清理内存桥状态。切号、主 App 登出或用户退出游乐场时调用。
 */
export async function closePlaygroundContainer(): Promise<void> {
  await invokeNative('mini_app_close', {}).catch(() => undefined)
}

/**
 * 监听主 App 的 `hbu-session-logout`（登出 / 切号都会派发），立即销毁游乐场容器。
 * 返回解绑函数。
 */
export function installPlaygroundSessionCleanupListener(
  target: Window = window
): () => void {
  const onSessionLogout = () => {
    void closePlaygroundContainer()
  }
  target.addEventListener('hbu-session-logout', onSessionLogout)
  return () => target.removeEventListener('hbu-session-logout', onSessionLogout)
}
