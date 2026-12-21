import { Capacitor as CapacitorCore } from '@capacitor/core'
import type { HarmonyOhosBridge, RuntimePlatform } from './types'

/**
 * 读取鸿蒙 ArkWeb 宿主注入的桥接对象（`globalThis.__MINIHBUT_OHOS__`）。
 */
export const getHarmonyBridge = (): HarmonyOhosBridge | null => {
  const host = globalThis as Record<string, unknown>
  const bridge = host.__MINIHBUT_OHOS__
  if (!bridge || typeof bridge !== 'object') return null
  return bridge as HarmonyOhosBridge
}

/**
 * 判断当前是否运行在鸿蒙（HarmonyOS NEXT）宿主容器中。
 */
export const isHarmonyRuntime = (): boolean => getHarmonyBridge() !== null

const hasNativeCapacitor = () => {
  if (typeof window === 'undefined') return false
  const w = window as any
  const cap = w.Capacitor || CapacitorCore
  if (!cap) return false
  try {
    if (typeof cap.isNativePlatform === 'function') {
      return !!cap.isNativePlatform()
    }
  } catch {
    // ignore
  }
  try {
    if (typeof cap.getPlatform === 'function') {
      const platform = String(cap.getPlatform() || '').toLowerCase()
      if (platform && platform !== 'web') return true
    }
  } catch {
    // ignore
  }
  const raw = String(cap.platform || '').toLowerCase()
  return !!raw && raw !== 'web'
}

const isLoopbackHost = (host: string) =>
  host === 'localhost' ||
  host.startsWith('localhost:') ||
  host === '127.0.0.1' ||
  host.startsWith('127.0.0.1:')

const isMobileUserAgent = () => {
  const ua = String(globalThis?.navigator?.userAgent || '')
  return /(android|iphone|ipad|ipod)/i.test(ua)
}

const looksLikePackagedCapacitorHost = () => {
  if (typeof window === 'undefined') return false
  const w = window as any
  const protocol = String(window.location?.protocol || '').toLowerCase()
  const host = String(window.location?.host || '').toLowerCase()
  if (protocol !== 'http:' && protocol !== 'https:') return false
  if (!isLoopbackHost(host)) return false
  // tauri.localhost 是 Tauri Android 的 origin，不是 Capacitor
  if (host === 'tauri.localhost' || host.startsWith('tauri.localhost:')) return false
  if (!isMobileUserAgent()) return false
  const hasCapacitorBridge = !!w.Capacitor
  return hasCapacitorBridge
}

const isTauriRuntime = () => {
  if (typeof window === 'undefined') return false
  if (hasNativeCapacitor()) return false
  const w = window as any
  const hasTauriApi = !!w.__TAURI__
  const hasInternalMarker = !!w.__TAURI_INTERNALS__
  const hasInternalInvoke = typeof w.__TAURI_INTERNALS__?.invoke === 'function'
  const protocol = window.location?.protocol || ''
  const host = window.location?.host || ''
  if (protocol === 'tauri:' || host === 'tauri.localhost') return true
  // 安卓/iOS 的 loopback WebView（含 dev live reload）一律不判定为 Tauri。
  if (looksLikePackagedCapacitorHost()) return false
  // Tauri v2 默认不注入 window.__TAURI__，但 __TAURI_INTERNALS__.invoke 通常可用。
  if (hasInternalInvoke) return true
  return hasTauriApi && hasInternalMarker
}

const isCapacitorRuntime = () => {
  if (typeof window === 'undefined') return false
  if (hasNativeCapacitor()) return true
  if (looksLikePackagedCapacitorHost()) return true
  const protocol = window.location?.protocol || ''
  return protocol === 'capacitor:' || protocol === 'ionic:'
}

export const detectRuntime = (): RuntimePlatform => {
  if (isHarmonyRuntime()) return 'harmony'
  if (isCapacitorRuntime()) return 'capacitor'
  if (isTauriRuntime()) return 'tauri'
  return 'web'
}

/**
 * 是否 iOS 类设备（含 iPadOS 桌面伪装：MacIntel + 触摸）。
 * 平台判断唯一来源：组件不再维护第二套 UA 正则。
 */
export const isIOSLike = () => {
  const nav = globalThis.navigator
  if (!nav) return false
  const ua = String(nav.userAgent || '')
  const platform = String(nav.platform || '')
  const maxTouchPoints = nav.maxTouchPoints || 0
  return /iPad|iPhone|iPod/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1)
}

/**
 * 是否 Android 类设备（UA 判断）。
 */
export const isAndroidLike = () => {
  const nav = globalThis.navigator
  if (!nav) return false
  return /Android/i.test(String(nav.userAgent || ''))
}

/**
 * 是否鸿蒙（HarmonyOS NEXT / OpenHarmony）设备。
 */
export const isHarmonyLike = () => {
  if (isHarmonyRuntime()) return true
  const nav = globalThis.navigator
  if (!nav) return false
  return /OpenHarmony|HarmonyOS/i.test(String(nav.userAgent || ''))
}

/**
 * 是否桌面类设备（非 iOS、非 Android 且非 HarmonyOS 移动设备）。
 */
export const isDesktopLike = () => !isIOSLike() && !isAndroidLike() && !isHarmonyLike()

/**
 * 是否移动类设备（iOS、Android 或 HarmonyOS）。
 */
export const isMobileLike = () => isIOSLike() || isAndroidLike() || isHarmonyLike()

export interface DeviceCapabilityProbe {
  prefersReducedMotion?: boolean
  prefersOpaqueSurfaces?: boolean
  deviceMemory?: number
  hardwareConcurrency?: number
  userAgent?: string
  mobile?: boolean
  supportsBackdropFilter?: boolean
}

// Transparency and motion are independent preferences. Only the glass layers need
// to be opaque when a user requests higher contrast or less transparency.
export const OPAQUE_SURFACES_QUERY = '(prefers-reduced-transparency: reduce), (prefers-contrast: more)'

const supportsCssBackdropFilter = (): boolean => {
  try {
    const cssApi = globalThis.CSS
    if (typeof cssApi?.supports === 'function') {
      return (
        cssApi.supports('backdrop-filter', 'blur(1px)') ||
        cssApi.supports('-webkit-backdrop-filter', 'blur(1px)')
      )
    }
  } catch {
    // ignore
  }
  return true
}

/**
 * 满血液态玻璃（Liquid Glass）设备兼容基线判定。
 * 以荣耀 V30 Pro（麒麟 990 / 8GB / Android 12 / WebView 114）作为移动端最低基准线：
 * 更老或能力不足的机型直接判定为不兼容，不开启液态玻璃。
 */
export const isLiquidGlassSupported = (probe?: DeviceCapabilityProbe): boolean => {
  const backdropSupported =
    typeof probe?.supportsBackdropFilter === 'boolean'
      ? probe.supportsBackdropFilter
      : supportsCssBackdropFilter()
  if (!backdropSupported) return false

  const prefersReducedMotion =
    typeof probe?.prefersReducedMotion === 'boolean'
      ? probe.prefersReducedMotion
      : typeof globalThis.window?.matchMedia === 'function'
        ? Boolean(globalThis.window.matchMedia('(prefers-reduced-motion: reduce)').matches)
        : false
  if (prefersReducedMotion) return false

  const prefersOpaqueSurfaces = probe?.prefersOpaqueSurfaces ??
    (typeof globalThis.window?.matchMedia === 'function' && globalThis.window.matchMedia(OPAQUE_SURFACES_QUERY).matches)
  if (prefersOpaqueSurfaces) return false

  const nav = globalThis.navigator as (Navigator & { deviceMemory?: number }) | undefined
  const deviceMemory =
    typeof probe?.deviceMemory === 'number'
      ? probe.deviceMemory
      : typeof nav?.deviceMemory === 'number'
        ? nav.deviceMemory
        : undefined
  // Chromium / WebView 在 6GB~8GB 机型上可能按隐私桶上报 4 或 8，低于 4GB 视为老旧低配机直接不兼容
  if (typeof deviceMemory === 'number' && Number.isFinite(deviceMemory) && deviceMemory > 0 && deviceMemory < 4) {
    return false
  }

  const ua = typeof probe?.userAgent === 'string' ? probe.userAgent : String(nav?.userAgent || '')
  const mobile =
    typeof probe?.mobile === 'boolean'
      ? probe.mobile
      : /Android|iPad|iPhone|iPod|OpenHarmony|HarmonyOS/i.test(ua) || isMobileLike()

  const hardwareConcurrency =
    typeof probe?.hardwareConcurrency === 'number'
      ? probe.hardwareConcurrency
      : typeof nav?.hardwareConcurrency === 'number'
        ? nav.hardwareConcurrency
        : undefined
  if (
    mobile &&
    typeof hardwareConcurrency === 'number' &&
    Number.isFinite(hardwareConcurrency) &&
    hardwareConcurrency > 0 &&
    hardwareConcurrency < 4
  ) {
    return false
  }

  if (/Android/i.test(ua)) {
    const chromeMatch = ua.match(/Chrome\/(\d+)/i)
    if (chromeMatch) {
      const major = Number.parseInt(chromeMatch[1], 10)
      if (Number.isFinite(major) && major > 0 && major < 110) {
        return false
      }
    }
  }

  if (/(iPhone|iPad|iPod)/i.test(ua)) {
    const iosMatch = ua.match(/OS\s+(\d+)[_\d]*/i)
    if (iosMatch) {
      const major = Number.parseInt(iosMatch[1], 10)
      if (Number.isFinite(major) && major > 0 && major < 15) {
        return false
      }
    }
  }

  return true
}

/**
 * #1445：检测当前 WebView 是否属于低配/低特效倾向环境，供 `visualEffects: 'auto'` 降级。
 *
 * 命中以下任一信号即判定为需要降级：
 * 1. 系统级「减弱动态效果」（prefers-reduced-motion: reduce）；
 * 2. 浏览器上报设备内存 <= 4GB（Android WebView / Chromium 支持 navigator.deviceMemory）；
 * 3. 移动端且逻辑核心数 <= 4；
 * 4. 旧版 Android System WebView（Chrome 内核版本 < 110）。
 */
export const isLowCapabilityWebView = (probe?: DeviceCapabilityProbe): boolean => {
  const prefersReducedMotion =
    typeof probe?.prefersReducedMotion === 'boolean'
      ? probe.prefersReducedMotion
      : typeof globalThis.window?.matchMedia === 'function'
        ? Boolean(globalThis.window.matchMedia('(prefers-reduced-motion: reduce)').matches)
        : false
  if (prefersReducedMotion) return true

  const nav = globalThis.navigator as (Navigator & { deviceMemory?: number }) | undefined
  const deviceMemory =
    typeof probe?.deviceMemory === 'number'
      ? probe.deviceMemory
      : typeof nav?.deviceMemory === 'number'
        ? nav.deviceMemory
        : undefined
  if (typeof deviceMemory === 'number' && Number.isFinite(deviceMemory) && deviceMemory > 0 && deviceMemory <= 4) {
    return true
  }

  const ua = typeof probe?.userAgent === 'string' ? probe.userAgent : String(nav?.userAgent || '')
  const mobile =
    typeof probe?.mobile === 'boolean'
      ? probe.mobile
      : typeof probe?.userAgent === 'string'
        ? /Android|iPad|iPhone|iPod|OpenHarmony|HarmonyOS/i.test(ua)
        : /Android|iPad|iPhone|iPod|OpenHarmony|HarmonyOS/i.test(ua) || isMobileLike()

  const hardwareConcurrency =
    typeof probe?.hardwareConcurrency === 'number'
      ? probe.hardwareConcurrency
      : typeof nav?.hardwareConcurrency === 'number'
        ? nav.hardwareConcurrency
        : undefined
  if (
    mobile &&
    typeof hardwareConcurrency === 'number' &&
    Number.isFinite(hardwareConcurrency) &&
    hardwareConcurrency > 0 &&
    hardwareConcurrency <= 4
  ) {
    return true
  }

  if (/Android/i.test(ua)) {
    const chromeMatch = ua.match(/Chrome\/(\d+)/i)
    if (chromeMatch) {
      const major = Number.parseInt(chromeMatch[1], 10)
      if (Number.isFinite(major) && major > 0 && major < 110) {
        return true
      }
    }
  }

  return false
}
