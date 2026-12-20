import { capacitorBridge } from './adapters/capacitor'
import { harmonyBridge } from './adapters/harmony'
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

const pickBridge = (): PlatformBridge => {
  const runtime = detectRuntime()
  if (runtime === 'harmony') return harmonyBridge
  if (runtime === 'tauri') return tauriBridge
  if (runtime === 'capacitor') return capacitorBridge
  return webBridge
}

export const getRuntime = (): RuntimePlatform => pickBridge().runtime

export const platformBridge = {
  async openHttp(url: string) {
    return pickBridge().openHttp(url)
  },
  async openUri(target: string) {
    return pickBridge().openUri(target)
  },
  async getNotificationPermission(): Promise<NotificationPermissionState> {
    return pickBridge().getNotificationPermission()
  },
  async requestNotificationPermission(): Promise<NotificationPermissionState> {
    return pickBridge().requestNotificationPermission()
  },
  async ensureNotificationChannel(channelId: string) {
    return pickBridge().ensureNotificationChannel(channelId)
  },
  async sendLocalNotification(payload: NotifyPayload) {
    return pickBridge().sendLocalNotification(payload)
  },
  async addNotificationActionListener(listener: (payload: unknown) => void) {
    return pickBridge().addNotificationActionListener(listener)
  },
  async keepScreenOn(enable: boolean) {
    return pickBridge().keepScreenOn(enable)
  },
  async shareLinkOrFile(target: string, title?: string) {
    return pickBridge().shareLinkOrFile(target, title)
  },
  async setAggressiveKeepAlive(enable: boolean) {
    return pickBridge().setAggressiveKeepAlive(enable)
  },
  async getAggressiveKeepAliveState() {
    return pickBridge().getAggressiveKeepAliveState()
  },
  async openBatteryOptimizationSettings() {
    return pickBridge().openBatteryOptimizationSettings()
  },
  async openNotificationSettings() {
    return pickBridge().openNotificationSettings()
  },
  // ---- 后台检查能力（#609 契约）----
  async getBackgroundCheckState(): Promise<BackgroundCheckState> {
    return pickBridge().getBackgroundCheckState()
  },
  async setBackgroundCheckConfig(config: BackgroundCheckConfig) {
    return pickBridge().setBackgroundCheckConfig(config)
  },
  async runBackgroundCheckNow(): Promise<BackgroundCheckResult> {
    return pickBridge().runBackgroundCheckNow()
  },
  async syncBackgroundCheckContext(context: BackgroundCheckContext) {
    return pickBridge().syncBackgroundCheckContext(context)
  },
  async clearBackgroundCheckContext() {
    return pickBridge().clearBackgroundCheckContext()
  },
  async consumeBackgroundEvents(
    handler: (event: BackgroundDetectedEvent) => void | Promise<void>
  ) {
    return pickBridge().consumeBackgroundEvents(handler)
  }
}
