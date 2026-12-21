import { getHarmonyBridge } from '../runtime'
import type {
  BackgroundCheckConfig,
  BackgroundCheckContext,
  BackgroundCheckResult,
  BackgroundCheckState,
  BackgroundDetectedEvent,
  KeepAliveState,
  NotificationPermissionState,
  NotifyPayload,
  PlatformBridge
} from '../types'

/** HarmonyOS NEXT 原生向 ArkWeb 推送热启动 minihbut:// 深链的统一事件名（#1502） */
export const HARMONY_DEEP_LINK_EVENT = 'harmony://deep-link'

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

const buildBackgroundCheckState = (): BackgroundCheckState => ({
  supported: false,
  enabled: false,
  scheduler: { kind: 'unsupported', status: 'unavailable' },
  auth: { status: 'unknown' },
  lastAttemptAt: null,
  lastSuccessAt: null,
  lastResult: 'unknown',
  reason: 'HarmonyOS 后台调度器（WorkScheduler）将在 Phase 2 接入',
  updatedAt: new Date().toISOString()
})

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
 * HarmonyOS NEXT（ArkWeb）平台适配器骨架（Phase 1）。
 * - 宿主已注入对应桥接方法时优先转发至原生；
 * - 未注入时返回明确、无副作用的安全降级结果，绝不伪造能力就绪。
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
    return typeof bridge?.sendLocalNotification === 'function' ? 'granted' : 'prompt'
  },

  async requestNotificationPermission(): Promise<NotificationPermissionState> {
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

  async addNotificationActionListener(): Promise<(() => void) | null> {
    return null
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
      reason: 'HarmonyOS 不支持自定义前台服务保活'
    }
  },

  async getAggressiveKeepAliveState(): Promise<KeepAliveState> {
    return {
      supported: false,
      active: false,
      source: 'harmony',
      reason: 'HarmonyOS 不支持自定义前台服务保活'
    }
  },

  async openBatteryOptimizationSettings(): Promise<boolean> {
    return false
  },

  async openNotificationSettings(): Promise<boolean> {
    return false
  },

  async getBackgroundCheckState(): Promise<BackgroundCheckState> {
    return buildBackgroundCheckState()
  },

  async setBackgroundCheckConfig(_config: BackgroundCheckConfig): Promise<BackgroundCheckState> {
    return buildBackgroundCheckState()
  },

  async runBackgroundCheckNow(): Promise<BackgroundCheckResult> {
    return 'unknown'
  },

  async syncBackgroundCheckContext(_context: BackgroundCheckContext): Promise<boolean> {
    return false
  },

  async clearBackgroundCheckContext(): Promise<boolean> {
    return false
  },

  async consumeBackgroundEvents(
    _handler: (event: BackgroundDetectedEvent) => void | Promise<void>
  ): Promise<(() => void) | null> {
    return null
  }
}
