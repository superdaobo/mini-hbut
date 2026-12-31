import { detectRuntime, getHarmonyBridge, isHarmonyRuntime } from './runtime'
import { invokeNativeRaw } from './raw_invoke'
import type { NativeEvent, NativeUnlistenFn, NativeWindowLogicalSize } from './types'
import { isTestAccountSession } from '../utils/test_account.js'
import { resolveTestAccountNativeResponse } from '../utils/test_account_fixtures.js'
import { validTrace } from '../utils/diagnostics/schema'

type InvokeArgs = Record<string, unknown> | undefined

export { isHarmonyRuntime }

/**
 * 判断当前是否运行在 Tauri 容器中。
 */
export const isTauriRuntime = () => detectRuntime() === 'tauri'

// 仅通知本机启动看门狗。即使在离线演示会话也需要确认界面已显示，此调用不触发联网。
export const signalShellRendered = () => invokeNativeRaw('shell_hotfix', { action: 'confirm' })

/**
 * 判断当前是否运行在 Capacitor 原生容器中。
 */
export const isCapacitorRuntime = () => detectRuntime() === 'capacitor'

/**
 * 判断当前是否运行在支持核心命令 invoke 的原生宿主（Tauri / HarmonyOS）。
 */
export const isNativeHostRuntime = () => isTauriRuntime() || isHarmonyRuntime()

export const isLikelyIOSUserAgent = () =>
  /(iphone|ipad|ipod)/i.test(String(globalThis?.navigator?.userAgent || ''))

export const isLikelyAndroidUserAgent = () =>
  /android/i.test(String(globalThis?.navigator?.userAgent || ''))

export const isLikelyHarmonyUserAgent = () =>
  isHarmonyRuntime() || /openharmony|harmonyos/i.test(String(globalThis?.navigator?.userAgent || ''))

/**
 * 获取本地 HTTP / 进程内 Scheme Bridge 基址：
 * - Tauri 五端：走本地 127.0.0.1:4399 环回桥；
 * - HarmonyOS NEXT：走同源 `/bridge`（由 ArkWeb WebSchemeHandler 内存转发至 Rust，零明文 TCP 端口）；
 * - 浏览器/预览：走相对 `/bridge`。
 */
export const getLocalBridgeBase = () => (isTauriRuntime() ? 'http://127.0.0.1:4399' : '/bridge')

export const isTauriDesktopRuntime = () =>
  isTauriRuntime() && !isLikelyIOSUserAgent() && !isLikelyAndroidUserAgent()

export const isTauriMobileRuntime = () =>
  isTauriRuntime() && (isLikelyIOSUserAgent() || isLikelyAndroidUserAgent())

/**
 * 调试命令不得递归记录；Widget JSON 可能包含学号、课表、考场等隐私，
 * 原生调用也禁止把完整 args 写入本地调试日志（#1029）。
 */
const SILENT_NATIVE_COMMANDS = new Set([
  // #1163 T02：桥会话令牌命令只取值，命令名也不必进调试日志（减少痕迹面）
  'bridge_session_token',
  // #1167 T06：模块受控请求由宿主转发，参数可能含个人查询条件，同样不写调试日志
  'module_session_fetch',
  'module_instance_register',
  'module_instance_unregister',
  'module_instances_clear',
  'diag_get_runtime_snapshot',
  'diag_upload_diagnostic_report',
  'push_runtime_log',
  'get_runtime_logs',
  'clear_runtime_logs',
  'get_runtime_diag',
  'write_widget_snapshot',
  'write_electricity_snapshot',
  'write_exam_snapshot',
  'write_widget_events',
  'clear_widget_snapshot',
  'write_widget_theme_color',
  'write_widget_theme_mode',
  'request_widget_refresh'
])

const TRACE_ID_NATIVE_COMMANDS = new Set([
  'sync_grades',
  'sync_schedule',
  'fetch_exams',
  'fetch_ranking',
  'fetch_student_info',
  'fetch_personal_login_access_info',
  'fetch_classrooms',
  'fetch_training_plan_options',
  'fetch_training_plan_jys',
  'fetch_training_plan_courses',
  'fetch_calendar_data',
  'fetch_academic_progress'
])

// 与 COMMAND_DEBUG_MAP 中已接入的非敏感学术/校园查询保持一致（同步命令在上方集合中）。
const TRACE_ID_DIAGNOSTIC_COMMANDS = new Set([
  'electricity_query_account',
  'school_inbox_fetch',
  'fetch_weather',
  'search_library_books',
  'library_reserve_my_reservations',
  'chaoxing_fetch_courses',
  'list_schedule_events_range'
])

/**
 * 透传 traceId 的原生命令范围：以诊断映射表中的非敏感业务命令为主，
 * 额外包含已支持 trace_id 的同步命令；排除敏感凭据、会话与日志轮询命令。
 */
const shouldAttachTraceId = (command: string, traceId?: string): traceId is string =>
  typeof traceId === 'string' &&
  validTrace(traceId) &&
  !SILENT_NATIVE_COMMANDS.has(command) &&
  (TRACE_ID_NATIVE_COMMANDS.has(command) || TRACE_ID_DIAGNOSTIC_COMMANDS.has(command))

/**
 * 统一的原生命令调用入口（支持 Tauri 与 HarmonyOS 宿主，演示账号 100% 离线拦截）。
 */
export const invokeNative = async <T = unknown>(
  command: string,
  args?: InvokeArgs
): Promise<T> => {
  const silent = SILENT_NATIVE_COMMANDS.has(command)
  if (isTestAccountSession()) {
    if (!silent) {
      void import('../utils/diagnostics/commands')
        .then(m => m.recordSkippedCommand(command, args, true))
        .catch(() => {})
    }
    const testAccountResponse = resolveTestAccountNativeResponse(command, args)
    if (testAccountResponse !== null && testAccountResponse !== undefined) {
      return testAccountResponse as T
    }
    return {
      success: false,
      demo_disabled: true,
      error: '未知测试账号 invoke 已拦截'
    } as T
  }
  const runtime = detectRuntime()
  if (runtime !== 'tauri' && runtime !== 'harmony') {
    if (!silent) {
      void import('../utils/diagnostics/commands')
        .then(m => m.recordSkippedCommand(command, args, false))
        .catch(() => {})
    }
    throw new Error(`当前运行时不支持 invoke: ${command}`)
  }
  const transport = (traceId?: string) => invokeNativeRaw<T>(command,
    shouldAttachTraceId(command, traceId) ? { ...args, traceId } : args)
  if (silent) return transport()
  // 动态加载诊断映射表，避免让命令摘要字典进入首屏 runtime-bridge 包。
  const { observeNativeCall } = await import('../utils/diagnostics/commands')
  return observeNativeCall(command, args, transport)
}

/**
 * 统一的原生事件监听入口：
 * - Tauri：转发 `@tauri-apps/api/event` 的 `listen`；
 * - HarmonyOS：若宿主桥提供 `listen` 则转发订阅，否则返回空退订函数；
 * - Capacitor / Web：安全空操作并返回无副作用退订函数。
 */
export const listenNativeEvent = async <T = unknown>(
  eventName: string,
  handler: (event: NativeEvent<T>) => void
): Promise<NativeUnlistenFn> => {
  const runtime = detectRuntime()
  if (runtime === 'tauri') {
    const eventApi = await import('@tauri-apps/api/event')
    return eventApi.listen<T>(eventName, (event) => {
      handler({
        event: event.event || eventName,
        payload: event.payload
      })
    })
  }

  if (runtime === 'harmony') {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.listen === 'function') {
      const unlisten = await bridge.listen(eventName, (payload) => {
        handler({
          event: eventName,
          payload: payload as T
        })
      })
      return typeof unlisten === 'function' ? unlisten : () => {}
    }
    return () => {}
  }

  return () => {}
}

/**
 * 获取当前 Tauri 窗口对象。非 Tauri 运行时返回 null。
 */
export const getCurrentNativeWindow = async () => {
  if (!isTauriRuntime()) return null
  const windowApi = await import('@tauri-apps/api/window')
  return windowApi.getCurrentWindow()
}

/**
 * 读取当前原生窗口逻辑尺寸（用于内嵌子 WebView 边界兜底测算）。
 * 非 Tauri 运行时或读取异常时返回 null。
 */
export const getCurrentNativeWindowLogicalSize =
  async (): Promise<NativeWindowLogicalSize | null> => {
    const win = await getCurrentNativeWindow()
    if (!win) return null
    try {
      const scaleFactor = await win.scaleFactor()
      const innerSize = await win.innerSize()
      const innerLogical = innerSize.toLogical(scaleFactor)
      return {
        width: innerLogical.width,
        height: innerLogical.height
      }
    } catch {
      return null
    }
  }

/**
 * 统一退出应用行为：
 * - Tauri：走 Rust `exit_app`
 * - Capacitor：调用 App.exitApp（iOS 可能被系统忽略）
 * - Web：尝试关闭浏览器窗口
 */
export const exitNativeApp = async () => {
  if (isHarmonyRuntime()) {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.exitApp === 'function') {
      await bridge.exitApp()
      return
    }
    window.close()
    return
  }

  if (isTauriRuntime()) {
    await invokeNative('exit_app')
    return
  }

  if (isCapacitorRuntime()) {
    try {
      const app = await import('@capacitor/app')
      await app.App.exitApp()
      return
    } catch {
      // Capacitor 不可用时继续走浏览器兜底
    }
  }

  window.close()
}

/**
 * 获取应用版本号：
 * - Tauri：@tauri-apps/api/app.getVersion
 * - Capacitor：App.getInfo().version
 * - Web：返回空字符串（由上层使用默认值）
 */
export const getNativeAppVersion = async (): Promise<string> => {
  if (isHarmonyRuntime()) {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.getAppVersion === 'function') {
      try {
        return String((await bridge.getAppVersion()) || '')
      } catch {
        return ''
      }
    }
    return ''
  }

  if (isTauriRuntime()) {
    const app = await import('@tauri-apps/api/app')
    return (await app.getVersion()) || ''
  }

  if (isCapacitorRuntime()) {
    try {
      const app = await import('@capacitor/app')
      const info = await app.App.getInfo()
      return info?.version || ''
    } catch {
      return ''
    }
  }

  return ''
}

/**
 * 将 Tauri 本地绝对路径转换为可用于 <img>/<video> 的资源地址。
 * 非 Tauri 运行时直接返回原路径。
 */
export const toNativeFileSrc = async (filePath: string): Promise<string> => {
  if (isTauriRuntime()) {
    const core = await import('@tauri-apps/api/core')
    return core.convertFileSrc(filePath)
  }
  if (isCapacitorRuntime()) {
    const core = await import('@capacitor/core')
    return core.Capacitor.convertFileSrc(filePath)
  }
  return filePath
}

/**
 * 读取本地二进制文件内容（仅 Tauri 可用）。
 */
export const readNativeBinaryFile = async (filePath: string): Promise<Uint8Array> => {
  if (!isTauriRuntime()) {
    throw new Error('当前运行时不支持读取本地文件')
  }
  const fsPlugin = await import('@tauri-apps/plugin-fs')
  return fsPlugin.readFile(filePath)
}

// ── Identity 设备命令封装（#622 Rust identity_ 命令；#623 消费） ─────────────
// 安全约定：任何 identity_ 命令都不接受/返回私钥材料；签名在 Rust 侧完成。
//
// ⚠️ 参数命名（Tauri v2 硬约束）：`#[tauri::command]` 默认把 Rust 参数名转成
// lowerCamelCase 作为 payload 查找键（tauri-macros/src/command/wrapper.rs
// `ArgumentCase::Camel`）。因此 Rust 的 `base_url` 必须由 JS 传 `baseUrl`，
// 传 `base_url` 会在运行时以 missing required key 失败，且 TypeScript 与
// vitest（mock 掉 invoke）都发现不了。改这里时请同步核对 Rust 侧参数名。
// 对照：正确写法见 app/coordinators/IdentityCoordinator.ts 的 enroll 分支。

/** 查询本机设备身份状态（keyring 可用性 + 是否已有密钥） */
export const identityDeviceStatus = <T = Record<string, unknown>>() =>
  invokeNative<T>('identity_device_status')

/** 获取本机设备公钥（首次调用自动创建密钥；无私钥材料） */
export const identityGetPublicKey = <T = Record<string, unknown>>() =>
  invokeNative<T>('identity_get_public_key')

/** 设备注册（enrollment）：Rust 用新私钥签名 assertion 并提交 Core */
export const identityEnrollDevice = <T = Record<string, unknown>>(args: {
  baseUrl: string
  challenge: string
  deviceName: string
  handoff: string
}) => invokeNative<T>('identity_enroll_device', args)

/** 对 AuthRequest 授权上下文签名（approve；私钥不进 JS） */
export const identitySignAuthRequest = <T = Record<string, unknown>>(args: {
  /** Rust 侧是单个结构体参数 `input: SignAuthRequestInput`（键名 `input` 单词不变） */
  input: {
    request_id: string
    challenge: string
    client_id: string
    scopes: string[]
    device_id: string
  }
}) => invokeNative<T>('identity_sign_auth_request', args)

/** 撤销当前设备（提供 baseUrl 时先调 Core revoke 成功后再删本地 key） */
export const identityRevokeCurrentDeviceLocal = <T = Record<string, unknown>>(args: {
  baseUrl?: string | null
  deviceId?: string | null
}) => invokeNative<T>('identity_revoke_current_device_local', args)

/**
 * #902 设备换票：challenge → 设备私钥签名 → 换取 resource-scoped JWT Access Token。
 * 安全：私钥只在 Rust 进程内使用；返回的 AT **仅内存持有**（绝不落 localStorage/日志）；
 * V1 无 refresh token，AT 到期后由调用方再次调用本命令重新换取。
 */
export const identityDeviceToken = <T = Record<string, unknown>>(args: {
  baseUrl: string
  deviceId: string
}) => invokeNative<T>('identity_device_token', args)

/**
 * identity_fetch_auth_history 输出（#777 结构化错误分类）：
 * - status=0：原生层失败（未到达 HTTP），error_kind/error_message 携带失败分类与脱敏文案；
 * - status>0：Core HTTP 状态码（200 成功，body 为响应体；非 2xx 见 #776 错误体透传）。
 * 安全约定：error_message 只含已脱敏的 IdentityError Display 文本，绝无私钥/签名/token。
 */
export interface IdentityAuthHistoryNativeOutput {
  status: number
  body: string
  error_kind: string | null
  error_message: string | null
}

/** 拉取本机授权历史（设备签名认证；「授权记录」页数据源） */
export const identityFetchAuthHistory = (args: {
  baseUrl?: string
  deviceId: string
}): Promise<IdentityAuthHistoryNativeOutput> =>
  invokeNative<IdentityAuthHistoryNativeOutput>('identity_fetch_auth_history', args)

/** 设备展示名（enrollment device_name 用；不包含任何敏感信息） */
export const getIdentityDeviceDisplayName = (): string => {
  const ua = String(globalThis?.navigator?.userAgent || '')
  if (isHarmonyRuntime() || /openharmony|harmonyos/i.test(ua)) return 'HarmonyOS 设备'
  if (/iphone|ipad|ipod/i.test(ua)) return 'iOS 设备'
  if (/android/i.test(ua)) return 'Android 设备'
  if (/windows/i.test(ua)) return 'Windows PC'
  if (/mac/i.test(ua)) return 'Mac'
  if (/linux/i.test(ua)) return 'Linux'
  return 'Mini-HBUT 设备'
}
