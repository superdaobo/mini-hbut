/**
 * src/utils/game_center/identity_sync.ts —— #1443 游乐场视图与子 Tab 的身份就绪补刷及切号/登出即时清空工具。
 *
 * 职责与约束：
 * 1. **统一封装事件与学号比对**：集中监听 `hbu-identity-session-ready` 与 `hbu-session-logout`，
 *    以及 Pinia `authStore.verifiedStudentId`（及可选外部账号源）的同步变化，
 *    让积分中心 / 总排行榜等组件无需在自身源码中直接接触学号字段名（严守 PII 白名单契约）；
 * 2. **身份就绪自动补刷**：仅当 `hbu-identity-session-ready` 的 `detail.studentId` 与当前已登录学号
 *    完全一致时触发 `onIdentityReady`，拦截迟到的旧账号就绪事件；
 * 3. **切号/登出立即同步清空**：使用 `watch(..., { flush: 'sync' })` 监听账号切换/清空，
 *    叠加 `hbu-session-logout` 监听，在状态变化瞬间同步触发 `onAccountReset`，杜绝跨账号串数据；
 * 4. **无副作用降级**：在未激活 Pinia 或无 `window` 的单测环境中安全降级、不抛错。
 */

import { getActivePinia } from 'pinia'
import { watch } from 'vue'
import { useAuthStore } from '../../stores/auth'
import { IDENTITY_SESSION_READY_EVENT } from '../identity_silent_session'

const SESSION_LOGOUT_EVENT = 'hbu-session-logout'

const safeText = (value: unknown): string => String(value ?? '').trim()

export interface GameCenterIdentitySyncOptions {
  /** 可选：读取当前已确认登录账号标识（缺省时读取 Pinia `authStore.verifiedStudentId`） */
  getAccountKey?: () => string
  /** 可选：额外监听的账号标识源（例如父组件传入的 props.studentId，变化/清空时同步重置） */
  extraAccountSources?: Array<() => string>
  /** 收到匹配当前登录学号的 `hbu-identity-session-ready` 后触发 */
  onIdentityReady?: () => void
  /** 收到 `hbu-session-logout` 或账号切换/清空时立即同步触发 */
  onAccountReset?: () => void
  /** 测试注入事件目标（默认 window） */
  eventTarget?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
}

/**
 * 在组件挂载期绑定身份就绪与切号/登出同步监听，返回幂等 `dispose` 清理函数。
 */
export const bindGameCenterIdentitySync = (
  options: GameCenterIdentitySyncOptions = {}
): (() => void) => {
  const activePinia = getActivePinia()
  const authStore = activePinia ? useAuthStore(activePinia) : null

  const readCurrentAccount = (): string => {
    if (options.getAccountKey) return safeText(options.getAccountKey())
    return authStore ? safeText(authStore.verifiedStudentId) : ''
  }

  const stoppers: Array<() => void> = []

  const registerSyncResetWatch = (source: () => string): void => {
    const stop = watch(
      () => safeText(source()),
      (next, previous) => {
        if (!previous || next === previous) return
        options.onAccountReset?.()
      },
      { flush: 'sync' }
    )
    stoppers.push(stop)
  }

  // 1) 同步监听认证层已确认学号的切换/清空（A→B 或 A→''）
  if (authStore) {
    registerSyncResetWatch(() => authStore.verifiedStudentId)
  }

  // 2) 若调用方提供自定义账号源或额外源（如 props.studentId），同样同步监听切换/清空
  if (options.getAccountKey) {
    registerSyncResetWatch(options.getAccountKey)
  }
  if (Array.isArray(options.extraAccountSources)) {
    for (const source of options.extraAccountSources) {
      if (typeof source === 'function') registerSyncResetWatch(source)
    }
  }

  const onIdentityReady = (event: Event): void => {
    const detail = (event as CustomEvent<{ studentId?: unknown }> | null)?.detail
    const eventSid = safeText(detail?.studentId)
    const currentSid = readCurrentAccount()
    if (!eventSid || !currentSid || eventSid !== currentSid) return
    options.onIdentityReady?.()
  }

  const onSessionLogout = (): void => {
    options.onAccountReset?.()
  }

  const target =
    options.eventTarget !== undefined
      ? options.eventTarget
      : typeof window !== 'undefined' && typeof window.addEventListener === 'function'
        ? window
        : null

  if (target) {
    target.addEventListener(IDENTITY_SESSION_READY_EVENT, onIdentityReady)
    target.addEventListener(SESSION_LOGOUT_EVENT, onSessionLogout)
  }

  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    for (const stop of stoppers) {
      try {
        stop()
      } catch {
        // ignore stop failure
      }
    }
    if (target) {
      target.removeEventListener(IDENTITY_SESSION_READY_EVENT, onIdentityReady)
      target.removeEventListener(SESSION_LOGOUT_EVENT, onSessionLogout)
    }
  }
}
