/**
 * src/utils/game_center/panel_points_sync.ts —— #1443 宿主内嵌页（more_panel / 游戏）身份就绪补刷与切号隔离控制器。
 *
 * 职责与约束：
 * 1. **总面板延迟就绪补刷**：当 `more_panel` 在静默 Casdoor 建号完成前打开、宿主先回复了
 *    `auth_unavailable` / `login_required`（或尚未成功回复 `ok`）时，收到匹配当前学号的
 *    `hbu-identity-session-ready` 后自动安全重载一次 iframe，让已发布的老版静态 `more_panel`
 *    重新发出 `points-request` 渲染真实等级、湖工币与今日任务（同一学号至多自动重载 1 次，严防死循环）；
 * 2. **游戏宿主桥同步**：当挂载的是小游戏 iframe 时，收到匹配的 `hbu-identity-session-ready`
 *    后仅重建宿主桥（`rebuildHostBridge`），不重载中断对局，确保后续可正常签发 launch ticket；
 * 3. **切号/登出即时隔离**：监听 `verifiedStudentId` 变更（非空→空、A→B）与 `hbu-session-logout`，
 *    立即清空 `launchTicketOverride`、重置积分状态与补刷记录、注销模块实例并重载 iframe，
 *    同步剥离 iframe URL 中残留的旧账号身份参数，彻底杜绝跨账号串数据；
 * 4. **零泄露**：绝不接触或记录任何 token，事件 detail 只校验学号归属。
 */

import { IDENTITY_SESSION_READY_EVENT } from '../identity_silent_session'

/** 全局会话登出事件名（与 AuthCoordinator / IdentityCoordinator 保持一致） */
export const SESSION_LOGOUT_EVENT = 'hbu-session-logout'

/** 湖工游乐场总面板模块 ID */
export const MORE_PANEL_MODULE_ID = 'more_panel'

/** 最近一次回复给 more_panel 的积分状态 */
export type PanelPointsStatus =
  | 'ok'
  | 'auth_unavailable'
  | 'login_required'
  | 'feature_disabled'
  | 'network_error'
  | 'error'
  | null

const STALE_IDENTITY_QUERY_KEYS = [
  'student_id',
  'player_name',
  'class_name',
  'major',
  'school_name',
  'gpt',
  'ticket'
] as const

const safeText = (value: unknown): string => String(value ?? '').trim()

/**
 * 切号/登出防御：若待加载 iframe URL 里仍嵌有不属于当前已验证账号的身份参数或一次性票据，
 * 立即剥离，防止旧 `props.session.preview_url` 在切号/登出重载时把旧账号上下文带进新帧。
 */
export const sanitizeFrameUrlForVerifiedAccount = (
  url: unknown,
  verifiedStudentId: unknown,
  baseOrigin = 'https://hbut.6661111.xyz'
): string => {
  const text = safeText(url)
  if (!text) return ''
  try {
    const parsed = new URL(text, baseOrigin)
    const currentSid = safeText(verifiedStudentId)
    const urlSid = safeText(parsed.searchParams.get('student_id'))
    const hasTicket = parsed.searchParams.has('gpt') || parsed.searchParams.has('ticket')
    const hasMismatchIdentity = Boolean(urlSid) && urlSid !== currentSid
    const hasGuestTicket = !currentSid && hasTicket
    if (!hasMismatchIdentity && !hasGuestTicket) return text
    for (const key of STALE_IDENTITY_QUERY_KEYS) {
      parsed.searchParams.delete(key)
    }
    return parsed.toString()
  } catch {
    return text
  }
}

export interface ModuleHostIdentitySyncDeps {
  getModuleId: () => string
  getVerifiedStudentId: () => string
  isFrameReady: () => boolean
  clearLaunchTicket: () => void
  clearModuleInstances: () => void
  rebuildHostBridge: () => void
  reloadFrame: () => void
  eventTarget?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
}

export interface ModuleHostIdentitySyncState {
  lastPanelPointsStatus: PanelPointsStatus
  lastPanelPointsStudentId: string
  autoReloadedStudentIds: string[]
}

export interface ModuleHostIdentitySyncController {
  mount: () => void
  dispose: () => void
  recordPanelPointsStatus: (status: PanelPointsStatus, studentId: unknown) => void
  handleIdentityReadyEvent: (event: Event) => boolean
  handleVerifiedStudentChange: (nextStudentId: unknown, previousStudentId: unknown) => boolean
  handleSessionLogout: () => boolean
  getState: () => ModuleHostIdentitySyncState
}

/**
 * 创建 MoreModuleHostView 专用的身份同步与切号隔离状态机。
 */
export const createModuleHostIdentitySyncController = (
  deps: ModuleHostIdentitySyncDeps
): ModuleHostIdentitySyncController => {
  let lastPanelPointsStatus: PanelPointsStatus = null
  let lastPanelPointsStudentId = ''
  const autoReloadedStudentIds = new Set<string>()
  let mounted = false
  /** 避免同一次登出中 `verifiedStudentId: A→''` 与 `hbu-session-logout` 连续触发两次 iframe 重载 */
  let pendingDedupeLogoutEvent = false
  let pendingDedupeWatchStudentId = ''

  const resolveEventTarget = (): Pick<Window, 'addEventListener' | 'removeEventListener'> | null => {
    if (deps.eventTarget !== undefined) return deps.eventTarget
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      return window
    }
    return null
  }

  const resetTrackingState = (): void => {
    lastPanelPointsStatus = null
    lastPanelPointsStudentId = ''
    autoReloadedStudentIds.clear()
  }

  const executeIsolation = (): void => {
    deps.clearLaunchTicket()
    resetTrackingState()
    deps.clearModuleInstances()
    deps.rebuildHostBridge()
    if (deps.isFrameReady()) {
      deps.reloadFrame()
    }
  }

  const recordPanelPointsStatus = (status: PanelPointsStatus, studentId: unknown): void => {
    lastPanelPointsStatus = status
    lastPanelPointsStudentId = safeText(studentId)
    pendingDedupeLogoutEvent = false
    pendingDedupeWatchStudentId = ''
  }

  const handleIdentityReadyEvent = (event: Event): boolean => {
    const detail = (event as CustomEvent<{ studentId?: unknown }> | null)?.detail
    const eventSid = safeText(detail?.studentId)
    const currentSid = safeText(deps.getVerifiedStudentId())
    if (!eventSid || !currentSid || eventSid !== currentSid) return false

    const currentModuleId = safeText(deps.getModuleId())
    if (currentModuleId === MORE_PANEL_MODULE_ID) {
      if (!deps.isFrameReady()) return false
      // 已成功拿到当前学号积分，或服务端明确关闭积分能力 → 不打扰用户重载
      if (lastPanelPointsStatus === 'ok' && lastPanelPointsStudentId === currentSid) return false
      if (lastPanelPointsStatus === 'feature_disabled') return false
      // 同一学号至多自动补刷 1 次，严防死循环
      if (autoReloadedStudentIds.has(currentSid)) return false
      autoReloadedStudentIds.add(currentSid)
      lastPanelPointsStatus = null
      lastPanelPointsStudentId = ''
      deps.reloadFrame()
      return true
    }

    // 小游戏或其它远程模块：重建宿主桥，让新就绪的身份可立即签发 launch ticket，不打断局内状态
    if (currentModuleId) {
      deps.rebuildHostBridge()
      return true
    }
    return false
  }

  const handleVerifiedStudentChange = (nextStudentId: unknown, previousStudentId: unknown): boolean => {
    const next = safeText(nextStudentId)
    const previous = safeText(previousStudentId)
    if (!previous || next === previous) return false

    // 若本次登出已先由 `hbu-session-logout` 完成清理和重载，避免重复二次重载
    if (!next && pendingDedupeWatchStudentId === previous) {
      pendingDedupeWatchStudentId = ''
      deps.clearLaunchTicket()
      resetTrackingState()
      return false
    }
    pendingDedupeWatchStudentId = ''

    executeIsolation()
    pendingDedupeLogoutEvent = !next
    return true
  }

  const handleSessionLogout = (): boolean => {
    const currentSid = safeText(deps.getVerifiedStudentId())
    const hasDirtyState =
      lastPanelPointsStatus !== null ||
      lastPanelPointsStudentId !== '' ||
      autoReloadedStudentIds.size > 0
    if (pendingDedupeLogoutEvent && !currentSid && !hasDirtyState) {
      pendingDedupeLogoutEvent = false
      deps.clearLaunchTicket()
      return false
    }
    pendingDedupeLogoutEvent = false
    pendingDedupeWatchStudentId = currentSid
    executeIsolation()
    return true
  }

  const onIdentityReady = (event: Event): void => {
    handleIdentityReadyEvent(event)
  }

  const onSessionLogout = (): void => {
    handleSessionLogout()
  }

  const mount = (): void => {
    if (mounted) return
    const target = resolveEventTarget()
    if (!target) return
    target.addEventListener(IDENTITY_SESSION_READY_EVENT, onIdentityReady)
    target.addEventListener(SESSION_LOGOUT_EVENT, onSessionLogout)
    mounted = true
  }

  const dispose = (): void => {
    if (!mounted) return
    const target = resolveEventTarget()
    if (target) {
      target.removeEventListener(IDENTITY_SESSION_READY_EVENT, onIdentityReady)
      target.removeEventListener(SESSION_LOGOUT_EVENT, onSessionLogout)
    }
    mounted = false
    pendingDedupeLogoutEvent = false
    pendingDedupeWatchStudentId = ''
  }

  return {
    mount,
    dispose,
    recordPanelPointsStatus,
    handleIdentityReadyEvent,
    handleVerifiedStudentChange,
    handleSessionLogout,
    getState: () => ({
      lastPanelPointsStatus,
      lastPanelPointsStudentId,
      autoReloadedStudentIds: Array.from(autoReloadedStudentIds)
    })
  }
}
