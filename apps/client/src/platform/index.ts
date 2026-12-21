import { capacitorBridge } from './adapters/capacitor'
import { tauriBridge } from './adapters/tauri'
import { webBridge } from './adapters/web'
import { detectRuntime } from './runtime'
import type {
  BackgroundCheckConfig,
  BackgroundCheckContext,
  BackgroundCheckResult,
  BackgroundCheckState,
  BackgroundDetectedEvent,
  NotificationPermissionState,
  NotifyPayload,
  PlatformBridge,
  RuntimePlatform
} from './types'
export type {
  BackgroundAuthStatus,
  BackgroundCheckConfig,
  BackgroundCheckContext,
  BackgroundCheckResult,
  BackgroundCheckState,
  BackgroundDetectedEvent,
  BackgroundDetectedEventType,
  BackgroundSchedulerKind,
  BackgroundSchedulerStatus,
  NotificationScheduler,
  ScheduledReminderInfo,
  ScheduledReminderInput
} from './types'
export { normalizeBackgroundDetectedEvent } from './types'

const pickBridgeAsync = async (): Promise<PlatformBridge> => {
  const runtime = detectRuntime()
  if (runtime === 'harmony') {
    const mod = await import('./adapters/harmony')
    return mod.harmonyBridge
  }
  if (runtime === 'tauri') return tauriBridge
  if (runtime === 'capacitor') return capacitorBridge
  return webBridge
}

export const getRuntime = (): RuntimePlatform => detectRuntime()

export const platformBridge = {
  async openHttp(url: string) {
    return (await pickBridgeAsync()).openHttp(url)
  },
  async openUri(target: string) {
    return (await pickBridgeAsync()).openUri(target)
  },
  async getNotificationPermission(): Promise<NotificationPermissionState> {
    return (await pickBridgeAsync()).getNotificationPermission()
  },
  async requestNotificationPermission(): Promise<NotificationPermissionState> {
    return (await pickBridgeAsync()).requestNotificationPermission()
  },
  async ensureNotificationChannel(channelId: string) {
    return (await pickBridgeAsync()).ensureNotificationChannel(channelId)
  },
  async sendLocalNotification(payload: NotifyPayload) {
    return (await pickBridgeAsync()).sendLocalNotification(payload)
  },
  async addNotificationActionListener(listener: (payload: unknown) => void) {
    return (await pickBridgeAsync()).addNotificationActionListener(listener)
  },
  async keepScreenOn(enable: boolean) {
    return (await pickBridgeAsync()).keepScreenOn(enable)
  },
  async shareLinkOrFile(target: string, title?: string) {
    return (await pickBridgeAsync()).shareLinkOrFile(target, title)
  },
  async setAggressiveKeepAlive(enable: boolean) {
    return (await pickBridgeAsync()).setAggressiveKeepAlive(enable)
  },
  async getAggressiveKeepAliveState() {
    return (await pickBridgeAsync()).getAggressiveKeepAliveState()
  },
  async openBatteryOptimizationSettings() {
    return (await pickBridgeAsync()).openBatteryOptimizationSettings()
  },
  async openNotificationSettings() {
    return (await pickBridgeAsync()).openNotificationSettings()
  },
  // ---- 后台检查能力（#609 契约）----
  async getBackgroundCheckState(): Promise<BackgroundCheckState> {
    return (await pickBridgeAsync()).getBackgroundCheckState()
  },
  async setBackgroundCheckConfig(config: BackgroundCheckConfig) {
    return (await pickBridgeAsync()).setBackgroundCheckConfig(config)
  },
  async runBackgroundCheckNow(): Promise<BackgroundCheckResult> {
    return (await pickBridgeAsync()).runBackgroundCheckNow()
  },
  async syncBackgroundCheckContext(context: BackgroundCheckContext) {
    return (await pickBridgeAsync()).syncBackgroundCheckContext(context)
  },
  async clearBackgroundCheckContext() {
    return (await pickBridgeAsync()).clearBackgroundCheckContext()
  },
  async consumeBackgroundEvents(
    handler: (event: BackgroundDetectedEvent) => void | Promise<void>
  ) {
    return (await pickBridgeAsync()).consumeBackgroundEvents(handler)
  }
}
