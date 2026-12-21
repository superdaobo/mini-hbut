// src/platform/capacitor/widget.ts
// 门面：封装 Widget Bridge 单例 + schema/字节数校验 + 重试
// 支持 Capacitor 和 Tauri Android 两种运行时

import type {
  ElectricityWidgetSnapshot,
  ExamWidgetSnapshot,
  TodayCourseSnapshot,
  MiniHbutWidgetPlugin
} from '@mini-hbut/capacitor-plugin-mini-hbut-widget'
import { registerPlugin } from '@capacitor/core'
import { validateSnapshot } from '@/utils/widget_snapshot_schema'
import { pushDebugLog } from '@/utils/debug_logger'
import { isTauriRuntime, isCapacitorRuntime, invokeNative } from '@/platform/native'
import { isHarmonyRuntime, isIOSLike } from '@/platform/runtime'

export type NativeWidgetPlatform =
  | 'android-appwidget'
  | 'ios-widgetkit'
  | 'harmony-formkit'
  | 'unavailable'

export type NativeWidgetBridge = Omit<MiniHbutWidgetPlugin, 'getCapabilities'> & {
  getCapabilities(): Promise<{ platform: NativeWidgetPlatform; pinned: boolean }>
}

/**
 * #881：snapshot 现在可携带整学期 week/day 索引。
 * 数据只落 SharedPreferences，不通过 AppWidget RemoteViews binder 传输；
 * 512 KB 上限用于防止异常课表无限膨胀，同时容纳正常整学期课程。
 */
const MAX_SNAPSHOT_BYTES = 512 * 1024

/**
 * #1029: 修复 Tauri Android 小组件数据写入。
 * 旧 #894 熔断只能用于诊断，长期 no-op 会把数据刷新伪装成成功。
 * 恢复经过 Android SharedPreferences API 的原生桥，失败时真实抛错。
 */

/**
 * #758：应用内主题模式（与线A #757 三态对应）。
 * Kotlin 端 WidgetThemeMode 按此值覆盖小组件深浅色。
 */
export type WidgetThemeMode = 'system' | 'light' | 'dark'

/** 自定义错误，携带 code 字段便于上层判断 */
export class WidgetBridgeError extends Error {
  constructor(
    public readonly code: 'INVALID_SNAPSHOT' | 'SNAPSHOT_TOO_LARGE' | 'WIDGET_UNAVAILABLE',
    message: string,
  ) {
    super(message)
    this.name = 'WidgetBridgeError'
  }
}

// ─── Tauri Android Bridge ────────────────────────────────────────────────

/** 检测是否为 Tauri Android 环境 */
function isTauriAndroid(): boolean {
  if (!isTauriRuntime()) return false
  const ua = String(globalThis?.navigator?.userAgent || '').toLowerCase()
  return ua.includes('android')
}

const isTauriIOS = () => isTauriRuntime() && isIOSLike()

/** Tauri Android 实现：通过 invokeNative 写入 SharedPreferences */
function createTauriAndroidBridge(): MiniHbutWidgetPlugin {
  return {
    async writeSnapshot(options: { snapshot: TodayCourseSnapshot }): Promise<void> {
      const json = JSON.stringify(options.snapshot)
      await invokeNative('write_widget_snapshot', { snapshotJson: json })
    },
    async writeElectricity(options: { data: ElectricityWidgetSnapshot }): Promise<void> {
      await invokeNative('write_electricity_snapshot', { json: JSON.stringify(options.data) })
    },
    async writeExam(options: { data: ExamWidgetSnapshot }): Promise<void> {
      await invokeNative('write_exam_snapshot', { json: JSON.stringify(options.data) })
    },
    async writeThemeColor(options: { color: string }): Promise<void> {
      await invokeNative('write_widget_theme_color', { color: options.color })
    },
    async writeThemeMode(options: { mode: WidgetThemeMode }): Promise<void> {
      await invokeNative('write_widget_theme_mode', { mode: options.mode })
      await invokeNative('request_widget_refresh')
    },
    async clearSnapshot(): Promise<void> {
      await invokeNative('clear_widget_snapshot')
    },
    async requestRefresh(): Promise<void> {
      await invokeNative('request_widget_refresh')
    },
    async getCapabilities(): Promise<{ platform: 'android-appwidget' | 'ios-widgetkit' | 'unavailable'; pinned: boolean }> {
      return { platform: 'android-appwidget', pinned: false }
    },
  }
}

/** HarmonyOS NEXT 实现：通过 invokeNative 经 Rust Core 回调写入 Preferences 并触发 FormKit 刷新（#1502） */
function createHarmonyWidgetBridge(): NativeWidgetBridge {
  return {
    async writeSnapshot(options: { snapshot: TodayCourseSnapshot }): Promise<void> {
      const json = JSON.stringify(options.snapshot)
      await invokeNative('write_widget_snapshot', { snapshotJson: json })
    },
    async writeElectricity(options: { data: ElectricityWidgetSnapshot }): Promise<void> {
      await invokeNative('write_electricity_snapshot', { json: JSON.stringify(options.data) })
    },
    async writeExam(options: { data: ExamWidgetSnapshot }): Promise<void> {
      await invokeNative('write_exam_snapshot', { json: JSON.stringify(options.data) })
    },
    async writeThemeColor(options: { color: string }): Promise<void> {
      await invokeNative('write_widget_theme_color', { color: options.color })
    },
    async writeThemeMode(options: { mode: WidgetThemeMode }): Promise<void> {
      await invokeNative('write_widget_theme_mode', { mode: options.mode })
      await invokeNative('request_widget_refresh')
    },
    async clearSnapshot(): Promise<void> {
      await invokeNative('clear_widget_snapshot')
    },
    async requestRefresh(): Promise<void> {
      await invokeNative('request_widget_refresh')
    },
    async getCapabilities(): Promise<{ platform: NativeWidgetPlatform; pinned: boolean }> {
      return { platform: 'harmony-formkit', pinned: false }
    },
  }
}

// ─── No-op Proxy（桌面/Web 环境） ───────────────────────────────────────

function createUnavailableProxy(error?: WidgetBridgeError): NativeWidgetBridge {
  const operation = async () => {
    if (error) throw error
  }
  return {
    writeSnapshot: operation,
    writeElectricity: operation,
    writeExam: operation,
    writeThemeColor: operation,
    writeThemeMode: operation,
    clearSnapshot: operation,
    requestRefresh: operation,
    getCapabilities: () => Promise.resolve({ platform: 'unavailable', pinned: false }),
  }
}

// ─── 单例管理 ────────────────────────────────────────────────────────────

let _bridge: NativeWidgetBridge | null = null
let _debugLogged = false
let _capacitorWidget: MiniHbutWidgetPlugin | null = null

function getCapacitorWidgetPlugin(): MiniHbutWidgetPlugin {
  if (_capacitorWidget) return _capacitorWidget
  const cap = typeof window === 'undefined' ? undefined : (window as any).Capacitor
  const globalPlugin = cap?.Plugins?.MiniHbutWidget
  if (globalPlugin) {
    _capacitorWidget = globalPlugin as MiniHbutWidgetPlugin
    return _capacitorWidget
  }
  _capacitorWidget = registerPlugin<MiniHbutWidgetPlugin>('MiniHbutWidget')
  return _capacitorWidget
}

/**
 * 获取 Widget Bridge 单例。
 * 根据运行时选择桥接：Tauri Android 和 Capacitor 写入原生小组件，
 * 当前 Tauri iOS 构建缺少 WidgetKit 扩展，显式报告不可用。
 */
export function getWidgetBridge(): NativeWidgetBridge {
  if (_bridge) return _bridge

  // 1. Tauri Android：通过 invokeNative 写入 SharedPreferences
  if (isTauriAndroid()) {
    if (!_debugLogged) {
      console.debug('[widget] Tauri Android detected, using SharedPreferences JNI bridge (#1029)')
      _debugLogged = true
    }
    _bridge = createTauriAndroidBridge()
    return _bridge
  }

  if (isTauriIOS()) {
    _bridge = createUnavailableProxy(
      new WidgetBridgeError('WIDGET_UNAVAILABLE', 'WidgetKit is unavailable in this Tauri iOS build'),
    )
    return _bridge
  }

  // 2. HarmonyOS NEXT：通过 invokeNative 写入 FormKit Preferences 并主动触发 updateForm（#1502）
  if (isHarmonyRuntime()) {
    if (!_debugLogged) {
      console.debug('[widget] HarmonyOS NEXT detected, using FormKit Preferences bridge (#1502)')
      _debugLogged = true
    }
    _bridge = createHarmonyWidgetBridge()
    return _bridge
  }

  // 3. Capacitor：使用 Capacitor 插件
  if (isCapacitorRuntime()) {
    if (!_debugLogged) {
      console.debug('[widget] Capacitor detected, using MiniHbutWidget plugin')
      _debugLogged = true
    }
    _bridge = getCapacitorWidgetPlugin()
    return _bridge
  }

  // 3. 其他环境（桌面 Tauri / Web dev）：no-op
  if (!_debugLogged) {
    console.debug('[widget] Non-mobile environment, widget bridge is no-op')
    _debugLogged = true
  }
  _bridge = createUnavailableProxy()
  return _bridge
}

// ─── 公开 API ────────────────────────────────────────────────────────────

/**
 * 写入快照到原生 Widget 共享存储。
 * 执行 strict-CSP-safe 静态 schema 校验 + UTF-8 字节数校验（≤ 512 KB）后委托写入。
 */
export async function writeSnapshot(snapshot: TodayCourseSnapshot): Promise<void> {
  // 1. strict-CSP-safe 静态 schema 校验
  const valid = validateSnapshot(snapshot)
  if (!valid) {
    const errors = validateSnapshot.errors
      ?.map(e => `${e.instancePath} ${e.message}`)
      .join('; ')
    throw new WidgetBridgeError('INVALID_SNAPSHOT', `Schema validation failed: ${errors}`)
  }

  // 2. 序列化 + 字节数校验
  const json = JSON.stringify(snapshot)
  const byteLength = new TextEncoder().encode(json).length
  if (byteLength > MAX_SNAPSHOT_BYTES) {
    throw new WidgetBridgeError(
      'SNAPSHOT_TOO_LARGE',
      `Snapshot size ${byteLength} bytes exceeds limit of ${MAX_SNAPSHOT_BYTES} bytes`,
    )
  }

  // 3. 委托写入
  await getWidgetBridge().writeSnapshot({ snapshot })
}

/**
 * 清空 Widget 共享存储中的快照数据。
 */
export async function clearSnapshot(): Promise<void> {
  await getWidgetBridge().clearSnapshot()
  await requestRefresh()
}

export async function writeElectricitySnapshot(data: ElectricityWidgetSnapshot): Promise<void> {
  await getWidgetBridge().writeElectricity({ data })
  await requestRefresh()
}

export async function writeExamSnapshot(data: ExamWidgetSnapshot): Promise<void> {
  await getWidgetBridge().writeExam({ data })
  await requestRefresh()
}

export async function writeWidgetThemeColor(color: string): Promise<void> {
  await getWidgetBridge().writeThemeColor({ color })
}

/**
 * #758：将应用当前主题模式写入原生 Widget 存储（SharedPreferences key=theme_mode）。
 * 写入通路：
 * - Tauri Android：invokeNative('write_widget_theme_mode') 写入原生 SharedPreferences，并立即请求重绘
 * - Capacitor：MiniHbutWidget.writeThemeMode（插件尚未实现该方法时 reject）
 * - 桌面/Web：不支持，reject
 * 调用方（widget_bridge.writeWidgetThemeMode）必须静默捕获失败——通路未就绪时
 * Kotlin 端按 "system" 渲染，与旧版行为完全一致。
 */
export async function writeThemeMode(mode: WidgetThemeMode): Promise<void> {
  if (isTauriAndroid() || isTauriIOS() || isHarmonyRuntime()) {
    await getWidgetBridge().writeThemeMode({ mode })
    return
  }
  if (isCapacitorRuntime()) {
    const cap = typeof window === 'undefined' ? undefined : (window as any).Capacitor
    const plugin = cap?.Plugins?.MiniHbutWidget as
      | { writeThemeMode?: (options: { mode: string }) => Promise<void> }
      | undefined
    if (plugin && typeof plugin.writeThemeMode === 'function') {
      await plugin.writeThemeMode({ mode })
      return
    }
    throw new Error('MiniHbutWidget.writeThemeMode not implemented')
  }
  throw new Error('theme mode sync is unavailable on this runtime')
}

/**
 * 请求原生 Widget 立即刷新渲染。
 */
export async function requestRefresh(): Promise<void> {
  await getWidgetBridge().requestRefresh()
}

// ─── 重试逻辑 ────────────────────────────────────────────────────────────

const NON_RETRYABLE_CODES = new Set(['SNAPSHOT_TOO_LARGE', 'INVALID_SNAPSHOT', 'WIDGET_UNAVAILABLE'])
const RETRY_DELAYS = [250, 1000, 4000] as const

/**
 * 带指数退避重试的 writeSnapshot。
 */
export async function writeSnapshotWithRetry(snapshot: TodayCourseSnapshot): Promise<void> {
  let lastError: unknown

  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    try {
      await writeSnapshot(snapshot)
      await requestRefresh()
      return
    } catch (err: unknown) {
      lastError = err

      const code = (err as { code?: string })?.code
      if (code && NON_RETRYABLE_CODES.has(code)) {
        throw err
      }

      if (attempt === RETRY_DELAYS.length) break

      const message = err instanceof Error ? err.message : String(err)
      console.warn(`[widget] writeSnapshot retry ${attempt + 1}/3: ${message}`)
      pushDebugLog('widget', `writeSnapshot retry ${attempt + 1}/3: ${message}`, 'warn', { code })

      await new Promise(r => setTimeout(r, RETRY_DELAYS[attempt]))
    }
  }

  throw lastError
}
