import type { AppRuntime } from '../contracts/runtime'
import {
  JWXT_MAINTENANCE_KEY,
  JWXT_MAINTENANCE_TIME_KEY,
  JWXT_MAINTENANCE_HINT_KEY,
  JWXT_MAINTENANCE_DETAIL_KEY,
  JWXT_MAINTENANCE_PHASE_KEY
} from '../state/constants'

// Maintenance is an availability signal. Clearing it cannot authenticate an offline session.
export const createJwxtMaintenance = (state: AppRuntime['state']) => {
  const formatCheckTime = (ts = Date.now()) => {
    try {
      const date = new Date(ts)
      return Number.isFinite(date.getTime()) ? date.toLocaleString() : ''
    } catch {
      return ''
    }
  }

  const normalizeRecoveryPhase = (phase: unknown, fallback = 'maintenance') => {
    const p = String(phase || '').trim()
    if (['idle', 'recovering', 'failed', 'need_login', 'maintenance'].includes(p)) return p
    return fallback
  }

  const markJwxtMaintenance = (hint = '', options: Record<string, unknown> = {}) => {
    if (!state.studentId.value && !options.force) return
    const detail = String(options.detail || state.jwxtSessionLastError.value || '').trim()
    const phase = normalizeRecoveryPhase(options.phase, detail ? 'failed' : 'maintenance')
    // #659：维护/恢复相位与在线会话状态联动
    if (phase === 'recovering') {
      state.onlineSessionState.value = 'recovering'
    } else if (phase === 'need_login') {
      state.onlineSessionState.value = 'needs_login'
    } else if (phase === 'failed') {
      // 在线会话明确未恢复：只要本地身份仍在，就如实标记「缓存离线」
      state.onlineSessionState.value = state.studentId.value ? 'cached_offline' : 'unknown'
    }
    state.jwxtMaintenanceMode.value = true
    state.jwxtLastCheckTime.value = formatCheckTime()
    state.jwxtMaintenanceHint.value = hint || '教务系统正在维护或暂时不可用，当前为缓存数据。'
    state.jwxtMaintenanceDetail.value = detail
    state.jwxtRecoveryPhase.value = phase
    if (detail) state.jwxtSessionLastError.value = detail
    try {
      localStorage.setItem(JWXT_MAINTENANCE_KEY, '1')
      localStorage.setItem(JWXT_MAINTENANCE_TIME_KEY, String(Date.now()))
      if (state.jwxtMaintenanceHint.value) {
        localStorage.setItem(JWXT_MAINTENANCE_HINT_KEY, state.jwxtMaintenanceHint.value)
      }
      if (detail) {
        localStorage.setItem(JWXT_MAINTENANCE_DETAIL_KEY, detail.slice(0, 800))
      }
      localStorage.setItem(JWXT_MAINTENANCE_PHASE_KEY, phase)
    } catch {
      // ignore
    }
  }

  /**
   * #962：维护态清理与会话确认**解耦**。
   *
   * 默认（无 `confirmOnline`）：只清理维护态展示与 localStorage，**绝不改动
   * `onlineSessionState`** —— `cached_offline`（离线缓存身份）在没有真实网络验证
   * （登录成功 / cookie 恢复成功 / 会话刷新成功）时必须保持原状，等待恢复链的
   * `notifySessionOnline` 确认；`online` 的所有写入点都必须可追溯到「会话确认」信号
   * （issue #962 验收标准）。此前「本地有学号且非 unknown 即升级 online」的推导已收紧：
   * 它会把 `cached_offline` 无验证升级为「会话已确认」，与教务维护解除这一无关事件耦合。
   *
   * `confirmOnline: true` 仅用于**已伴随真实登录成功**的内部调用点
   * （refreshSessionSilently 的后台重登成功分支 —— 该分支没有后续 notifySessionOnline）；
   * 其余登录/恢复成功路径一律由 `notifySessionOnline` 显式写入 `online`。
   *
   * 例外（保留 #659 登出收口语义）：身份已清空（登出）→ 回到 `unknown`。
   */
  const clearJwxtMaintenance = (options: { confirmOnline?: boolean } = {}) => {
    if (options.confirmOnline === true) {
      if (state.studentId.value && state.onlineSessionState.value !== 'unknown') {
        state.onlineSessionState.value = 'online'
      }
    }
    if (!state.studentId.value) {
      state.onlineSessionState.value = 'unknown'
    }
    state.jwxtMaintenanceMode.value = false
    state.jwxtMaintenanceHint.value = ''
    state.jwxtLastCheckTime.value = ''
    state.jwxtMaintenanceDetail.value = ''
    state.jwxtSessionLastError.value = ''
    state.jwxtRecoveryPhase.value = 'idle'
    try {
      localStorage.removeItem(JWXT_MAINTENANCE_KEY)
      localStorage.removeItem(JWXT_MAINTENANCE_TIME_KEY)
      localStorage.removeItem(JWXT_MAINTENANCE_HINT_KEY)
      localStorage.removeItem(JWXT_MAINTENANCE_DETAIL_KEY)
      localStorage.removeItem(JWXT_MAINTENANCE_PHASE_KEY)
    } catch {
      // ignore
    }
  }

  const notifySessionOnline = (source = 'recovery') => {
    if (!state.studentId.value) return
    // #659：会话在线信号是「在线会话已建立」的权威状态源
    state.onlineSessionState.value = 'online'
    clearJwxtMaintenance()
    window.dispatchEvent(new CustomEvent('hbu-session-online', {
      detail: {
        studentId: state.studentId.value,
        source
      }
    }))
  }

  const readSetting = (key: string) => {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  }

  const syncJwxtMaintenanceFromStorage = () => {
    const active = readSetting(JWXT_MAINTENANCE_KEY) === '1'
    if (!active) {
      state.jwxtMaintenanceMode.value = false
      state.jwxtMaintenanceHint.value = ''
      state.jwxtLastCheckTime.value = ''
      state.jwxtMaintenanceDetail.value = ''
      state.jwxtRecoveryPhase.value = 'idle'
      return
    }

    state.jwxtMaintenanceMode.value = true
    const hint = String(readSetting(JWXT_MAINTENANCE_HINT_KEY) || '').trim()
    state.jwxtMaintenanceHint.value = hint || '教务系统正在维护或暂时不可用，当前为缓存数据。'
    state.jwxtMaintenanceDetail.value = String(readSetting(JWXT_MAINTENANCE_DETAIL_KEY) || '').trim()
    state.jwxtRecoveryPhase.value = normalizeRecoveryPhase(
      readSetting(JWXT_MAINTENANCE_PHASE_KEY),
      'maintenance'
    )
    const ts = Number(readSetting(JWXT_MAINTENANCE_TIME_KEY) || Date.now())
    state.jwxtLastCheckTime.value = formatCheckTime(ts)
  }

  return {
    markJwxtMaintenance,
    clearJwxtMaintenance,
    notifySessionOnline,
    syncJwxtMaintenanceFromStorage
  }
}
