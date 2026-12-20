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
