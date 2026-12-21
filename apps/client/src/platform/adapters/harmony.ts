import { getHarmonyBridge } from '../runtime'
import {
  normalizeBackgroundDetectedEvent,
  type BackgroundCheckConfig,
  type BackgroundCheckContext,
  type BackgroundCheckResult,
  type BackgroundCheckState,
  type BackgroundDetectedEvent,
  type HarmonyFileExportRequest,
  type HarmonyFileExportResult,
  type KeepAliveState,
  type NotificationPermissionState,
  type NotifyPayload,
  type PlatformBridge
} from '../types'
import type {
  PendingLocalNotificationInfo,
  ScheduledLocalNotificationInput
} from './tauri'

/** HarmonyOS NEXT 原生向 ArkWeb 推送热启动 minihbut:// 深链的统一事件名（#1502） */
export const HARMONY_DEEP_LINK_EVENT = 'harmony://deep-link'

/** HarmonyOS NEXT 原生向 ArkWeb 推送通知点击目标视图的统一事件名（#1503） */
export const HARMONY_NOTIFICATION_ACTION_EVENT = 'harmony://notification-action'

const normalizePermissionState = (raw: unknown): NotificationPermissionState => {
  const text = String(raw ?? '').trim().toLowerCase()
  if (text === 'granted') return 'granted'
  if (text === 'denied') return 'denied'
  return 'prompt'
}

const normalizeCheckResult = (raw: unknown): BackgroundCheckResult => {
  const text = String(raw ?? '').trim()
  if (
    text === 'unchanged' ||
    text === 'changed' ||
    text === 'network-error' ||
    text === 'auth-expired' ||
    text === 'cancelled'
  ) {
    return text
  }
  return 'unknown'
}

const parseBridgeJson = <T>(raw: unknown, fallback: T): T => {
  if (raw == null) return fallback
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T
    } catch {
      return fallback
    }
  }
  return raw as T
}

const buildUnavailableBackgroundState = (reason?: string): BackgroundCheckState => ({
  supported: false,
  enabled: false,
  scheduler: { kind: 'harmony-workscheduler', status: 'unavailable' },
  auth: { status: 'unknown' },
  lastAttemptAt: null,
  lastSuccessAt: null,
  lastResult: 'unknown',
  reason: reason || 'HarmonyOS WorkScheduler 原生桥接尚未注入',
  updatedAt: new Date().toISOString()
})

const mapHarmonyBackgroundState = (raw: unknown): BackgroundCheckState => {
  const parsed = parseBridgeJson<Record<string, unknown> | null>(raw, null)
  if (!parsed || typeof parsed !== 'object') {
    return buildUnavailableBackgroundState()
  }
  const now = new Date().toISOString()
  const schedulerRaw =
    parsed.scheduler && typeof parsed.scheduler === 'object'
      ? (parsed.scheduler as Record<string, unknown>)
      : {}
  const authRaw =
    parsed.auth && typeof parsed.auth === 'object'
      ? (parsed.auth as Record<string, unknown>)
      : {}
  const statusText = String(schedulerRaw.status ?? '')
  const status: BackgroundCheckState['scheduler']['status'] =
    statusText === 'ready' || statusText === 'disabled' ? statusText : 'unavailable'
  const authText = String(authRaw.status ?? '')
  const authStatus: BackgroundCheckState['auth']['status'] =
    authText === 'ready' || authText === 'missing' || authText === 'expired' ? authText : 'unknown'
  const supported = parsed.supported === true
  const enabled = supported && parsed.enabled === true && status === 'ready'

  return {
    supported,
    enabled,
    scheduler: {
      kind: 'harmony-workscheduler',
      status
    },
    auth: { status: authStatus },
    lastAttemptAt: typeof parsed.lastAttemptAt === 'string' ? parsed.lastAttemptAt : null,
    lastSuccessAt: typeof parsed.lastSuccessAt === 'string' ? parsed.lastSuccessAt : null,
    lastResult: normalizeCheckResult(parsed.lastResult),
    lastError: typeof parsed.lastError === 'string' ? parsed.lastError : undefined,
    reason: typeof parsed.reason === 'string' ? parsed.reason : undefined,
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : now
  }
}

/**
 * 读取并清空 HarmonyOS 冷启动阶段（EntryAbility.onCreate）缓存的待消费深链队列。
 * 宿主未注入或异常时静默返回空数组，绝不阻断前端启动。
 */
export const consumeHarmonyPendingDeepLinks = async (): Promise<string[]> => {
  const bridge = getHarmonyBridge()
  if (typeof bridge?.consumePendingDeepLinks !== 'function') {
    return []
  }
  try {
    const urls = await bridge.consumePendingDeepLinks()
    if (!Array.isArray(urls)) return []
    return urls.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
  } catch {
    return []
  }
}

/**
 * 订阅 HarmonyOS 热启动（EntryAbility.onNewWant）实时转发的 `minihbut://` 深链事件。
 * 兼容 `{ url: string }` 对象与裸字符串两种载荷形态，返回安全退订函数。
 */
export const listenHarmonyDeepLinks = async (
  onUrl: (url: string) => void
): Promise<() => void> => {
  const bridge = getHarmonyBridge()
  if (typeof bridge?.listen !== 'function') {
    return () => {}
  }
  try {
    const unlisten = await bridge.listen(HARMONY_DEEP_LINK_EVENT, (payload) => {
      const candidate =
        typeof payload === 'string'
          ? payload
          : payload && typeof payload === 'object'
            ? (payload as { url?: unknown }).url
            : ''
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        onUrl(candidate)
      }
    })
    return typeof unlisten === 'function' ? unlisten : () => {}
  } catch {
    return () => {}
  }
}

/**
 * HarmonyOS 代理提醒（`reminderAgentManager`）登记入口，与 `local_reminder_scheduler.ts` 对齐。
 */
export const scheduleHarmonyLocalReminder = async (
  input: ScheduledLocalNotificationInput
): Promise<boolean> => {
  const bridge = getHarmonyBridge()
  const payload = {
    id: input.id,
    channelId: input.channelId,
    title: input.title,
    body: input.body,
    targetView: input.targetView || 'notifications',
    atEpochSecs: input.atEpochSecs
  }
  if (typeof bridge?.scheduleLocalReminder === 'function') {
    try {
      return Boolean(await bridge.scheduleLocalReminder(JSON.stringify(payload)))
    } catch {
      return false
    }
  }
  if (typeof bridge?.invoke === 'function') {
    try {
      const raw = await bridge.invoke('schedule_local_notification_native', JSON.stringify(payload))
      const parsed = parseBridgeJson<{ ok?: boolean }>(raw, {})
      return parsed.ok !== false
    } catch {
      return false
    }
  }
  return false
}

/**
 * 读取 HarmonyOS 系统代理提醒待触发队列（`reminderAgentManager.getValidReminders`）。
 * 宿主未注入或异常时返回 `null`，调用方沿用本地台账。
 */
export const readHarmonyPendingReminders = async (): Promise<
  PendingLocalNotificationInfo[] | null
> => {
  const bridge = getHarmonyBridge()
  if (typeof bridge?.getPendingLocalReminders !== 'function') {
    return null
  }
  try {
    const raw = await bridge.getPendingLocalReminders()
    const items = parseBridgeJson<unknown>(raw, null)
    if (!Array.isArray(items)) return null
    return items
      .filter(
        (item): item is PendingLocalNotificationInfo =>
          Boolean(item) && typeof item === 'object' && Number.isInteger((item as { id?: unknown }).id)
      )
      .map((item) => ({
        id: item.id,
        title: item.title ?? null,
        body: item.body ?? null,
        atEpochSecs: item.atEpochSecs ?? null
      }))
  } catch {
    return null
  }
}

/**
 * 取消 HarmonyOS 指定业务 ID 列表的系统代理提醒。
 */
export const cancelHarmonyLocalReminders = async (ids: number[]): Promise<boolean> => {
  const normalized = Array.isArray(ids) ? ids.filter((id) => Number.isInteger(id) && id > 0) : []
  if (normalized.length === 0) return true
  const bridge = getHarmonyBridge()
  if (typeof bridge?.cancelLocalReminders === 'function') {
    try {
      return Boolean(await bridge.cancelLocalReminders(JSON.stringify(normalized)))
    } catch {
      return false
    }
  }
  if (typeof bridge?.invoke === 'function') {
    try {
      const raw = await bridge.invoke(
        'cancel_local_notifications_native',
        JSON.stringify({ ids: normalized })
      )
      const parsed = parseBridgeJson<{ ok?: boolean }>(raw, {})
      return parsed.ok !== false
    } catch {
      return false
    }
  }
  return false
}

/**
 * 通过 HarmonyOS 免宽权系统选择器（`DocumentViewPicker` / `photoAccessHelper`）导出文件。
 * 宿主未注入 `exportFileWithPicker` 时返回 `null` 以便调用方优雅回退。
 */
export const exportFileOnHarmony = async (
  req: HarmonyFileExportRequest
): Promise<HarmonyFileExportResult | null> => {
  const bridge = getHarmonyBridge()
  if (typeof bridge?.exportFileWithPicker !== 'function') {
    return null
  }
  try {
    const raw = await bridge.exportFileWithPicker(req)
    const parsed = parseBridgeJson<HarmonyFileExportResult | null>(raw, null)
    if (!parsed || typeof parsed.ok !== 'boolean') {
      return { ok: false, canceled: false, savedTo: 'none', error: '导出返回结构异常' }
    }
    return parsed
  } catch (err) {
    return {
      ok: false,
      canceled: false,
      savedTo: 'none',
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

const fallbackOpenWindow = (target: string): boolean => {
  if (typeof window === 'undefined') return false
  try {
    window.open(target, '_blank', 'noopener,noreferrer')
    return true
  } catch {
    return false
  }
}

/**
 * HarmonyOS NEXT（ArkWeb）完整原生平台适配器（#1500 / #1502 / #1503）。
 * - 完整对接 `@kit.NotificationKit`、`reminderAgentManager`、`WorkSchedulerExtensionAbility`、
 *   `DocumentViewPicker` / `photoAccessHelper` 及系统能力桥接；
 * - 宿主未注入某项可选钩子时诚实返回明确安全降级结果，绝不伪造能力就绪。
 */
export const harmonyBridge: PlatformBridge = {
  runtime: 'harmony',

  async openHttp(url: string): Promise<boolean> {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.openExternalUrl === 'function') {
      try {
        return Boolean(await bridge.openExternalUrl(url))
      } catch {
        return false
      }
    }
    return fallbackOpenWindow(url)
  },

  async openUri(target: string): Promise<boolean> {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.openExternalUrl === 'function') {
      try {
        return Boolean(await bridge.openExternalUrl(target))
      } catch {
        return false
      }
    }
    return fallbackOpenWindow(target)
  },

  async getNotificationPermission(): Promise<NotificationPermissionState> {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.getNotificationPermission === 'function') {
      try {
        return normalizePermissionState(await bridge.getNotificationPermission())
      } catch {
        return 'prompt'
      }
    }
    return typeof bridge?.sendLocalNotification === 'function' ? 'granted' : 'prompt'
  },

  async requestNotificationPermission(): Promise<NotificationPermissionState> {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.requestNotificationPermission === 'function') {
      try {
        return normalizePermissionState(await bridge.requestNotificationPermission())
      } catch {
        return 'denied'
      }
    }
    return this.getNotificationPermission()
  },

  async ensureNotificationChannel(): Promise<boolean> {
    return true
  },

  async sendLocalNotification(payload: NotifyPayload): Promise<boolean> {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.sendLocalNotification !== 'function') {
      return false
    }
    try {
      return Boolean(await bridge.sendLocalNotification(JSON.stringify(payload)))
    } catch {
      return false
    }
  },

  async addNotificationActionListener(
    listener: (payload: unknown) => void
  ): Promise<(() => void) | null> {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.listen !== 'function') {
      return null
    }
    try {
      const unlisten = await bridge.listen(HARMONY_NOTIFICATION_ACTION_EVENT, (payload) => {
        listener(payload)
      })
      return typeof unlisten === 'function' ? unlisten : () => {}
    } catch {
      return null
    }
  },

  async keepScreenOn(enable: boolean): Promise<boolean> {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.keepScreenOn !== 'function') {
      return false
    }
    try {
      return Boolean(await bridge.keepScreenOn(enable))
    } catch {
      return false
    }
  },

  async shareLinkOrFile(target: string, title?: string): Promise<boolean> {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.shareLinkOrFile === 'function') {
      try {
        return Boolean(await bridge.shareLinkOrFile(target, title))
      } catch {
        return false
      }
    }
    return this.openUri(target)
  },

  async setAggressiveKeepAlive(_enable: boolean): Promise<KeepAliveState> {
    return {
      supported: false,
      active: false,
      source: 'harmony',
      reason: 'HarmonyOS 使用系统 WorkScheduler 延迟任务与代理提醒，不支持自定义常驻前台保活'
    }
  },

  async getAggressiveKeepAliveState(): Promise<KeepAliveState> {
    return {
      supported: false,
      active: false,
      source: 'harmony',
      reason: 'HarmonyOS 使用系统 WorkScheduler 延迟任务与代理提醒，不支持自定义常驻前台保活'
    }
  },

  async openBatteryOptimizationSettings(): Promise<boolean> {
    return false
  },

  async openNotificationSettings(): Promise<boolean> {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.openNotificationSettings !== 'function') {
      return false
    }
    try {
      return Boolean(await bridge.openNotificationSettings())
    } catch {
      return false
    }
  },

  async getBackgroundCheckState(): Promise<BackgroundCheckState> {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.getBackgroundCheckState !== 'function') {
      return buildUnavailableBackgroundState()
    }
    try {
      return mapHarmonyBackgroundState(await bridge.getBackgroundCheckState())
    } catch {
      return buildUnavailableBackgroundState('读取 HarmonyOS WorkScheduler 状态失败')
    }
  },

  async setBackgroundCheckConfig(config: BackgroundCheckConfig): Promise<BackgroundCheckState> {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.setBackgroundCheckConfig !== 'function') {
      return buildUnavailableBackgroundState()
    }
    try {
      const nextRaw = await bridge.setBackgroundCheckConfig(config)
      return mapHarmonyBackgroundState(nextRaw)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return {
        ...buildUnavailableBackgroundState(`更新 HarmonyOS WorkScheduler 配置失败：${message}`),
        lastError: message
      }
    }
  },

  async runBackgroundCheckNow(): Promise<BackgroundCheckResult> {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.runBackgroundCheckNow !== 'function') {
      return 'unknown'
    }
    try {
      return normalizeCheckResult(await bridge.runBackgroundCheckNow())
    } catch {
      return 'network-error'
    }
  },

  async syncBackgroundCheckContext(context: BackgroundCheckContext): Promise<boolean> {
    const sid = String(context?.studentId ?? '').trim()
    if (!sid) return false
    const bridge = getHarmonyBridge()
    if (typeof bridge?.syncBackgroundCheckContext !== 'function') {
      return false
    }
    try {
      // 严守 #611 红线：只同步非敏感业务 scope 与开关配置，绝不发送密码/Cookie
      return Boolean(
        await bridge.syncBackgroundCheckContext({
          studentId: sid,
          config: context.config,
          loginMethod: context.loginMethod
        })
      )
    } catch {
      return false
    }
  },

  async clearBackgroundCheckContext(): Promise<boolean> {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.clearBackgroundCheckContext !== 'function') {
      return false
    }
    try {
      return Boolean(await bridge.clearBackgroundCheckContext())
    } catch {
      return false
    }
  },

  async consumeBackgroundEvents(
    handler: (event: BackgroundDetectedEvent) => void | Promise<void>
  ): Promise<(() => void) | null> {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.consumeBackgroundEvents !== 'function') {
      return null
    }
    try {
      const raw = await bridge.consumeBackgroundEvents()
      const list = parseBridgeJson<unknown[]>(raw, [])
      if (Array.isArray(list)) {
        for (const item of list) {
          const normalized = normalizeBackgroundDetectedEvent(item)
          if (!normalized) continue
          try {
            await handler(normalized)
          } catch {
            // 单个事件消费异常不中断后续事件处理
          }
        }
      }
      if (typeof bridge.listen === 'function') {
        const unlisten = await bridge.listen('harmony://background-event', (payload) => {
          const normalized = normalizeBackgroundDetectedEvent(payload)
          if (!normalized) return
          try {
            void handler(normalized)
          } catch {
            // ignore
          }
        })
        return typeof unlisten === 'function' ? unlisten : () => {}
      }
      return () => {}
    } catch {
      return null
    }
  }
}
