import { detectRuntime, getHarmonyBridge } from './runtime'

export type RawInvokeArgs = Record<string, unknown> | undefined

type HarmonyInvokeError = Error & { code?: string }

const unwrapHarmonyEnvelope = <T>(parsed: unknown, command: string): T => {
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const record = parsed as Record<string, unknown>
    // 标准 mini-hbut-ohos 失败信封：{ ok: false, code, error } -> reject 为结构化 Error
    if (record.ok === false && typeof record.error === 'string') {
      const err = new Error(record.error || `HarmonyOS 命令调用失败: ${command}`) as HarmonyInvokeError
      if (typeof record.code === 'string' && record.code.trim()) {
        err.code = record.code.trim()
      }
      throw err
    }
    // 标准 mini-hbut-ohos 成功信封：{ ok: true, data } -> 自动解包 data（同时保留非信封对象透传兼容）
    const keys = Object.keys(record)
    if (record.ok === true && 'data' in record && keys.every((k) => k === 'ok' || k === 'data')) {
      return record.data as T
    }
  }
  return parsed as T
}

const parseHarmonyInvokeResult = <T>(raw: unknown, command: string): T => {
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
      trimmed === 'null' ||
      trimmed === 'true' ||
      trimmed === 'false'
    ) {
      try {
        return unwrapHarmonyEnvelope<T>(JSON.parse(trimmed), command)
      } catch (err) {
        if (err instanceof Error && !(err instanceof SyntaxError)) {
          throw err
        }
        // 非法 JSON 文本保持原始字符串返回
      }
    }
  }
  return unwrapHarmonyEnvelope<T>(raw, command)
}

/**
 * 底层原生命令直调（不写 debug_logger，供 `platform/native.ts` 与 `debug_logger.ts` 复用，
 * 避免日志系统与 native 桥之间形成循环依赖或递归日志）。
 */
export const invokeNativeRaw = async <T = unknown>(
  command: string,
  args?: RawInvokeArgs
): Promise<T> => {
  const runtime = detectRuntime()
  if (runtime === 'harmony') {
    const bridge = getHarmonyBridge()
    if (typeof bridge?.invoke !== 'function') {
      throw new Error(`HarmonyOS 宿主桥未实现 invoke: ${command}`)
    }
    const raw = await bridge.invoke(command, JSON.stringify(args ?? {}))
    return parseHarmonyInvokeResult<T>(raw, command)
  }

  if (runtime === 'tauri') {
    const core = await import('@tauri-apps/api/core')
    if (typeof args === 'undefined') {
      return core.invoke<T>(command)
    }
    return core.invoke<T>(command, args)
  }

  throw new Error(`当前运行时不支持 invoke: ${command}`)
}

/**
 * 静默原生调用：仅在 Tauri / Harmony 宿主下执行，任何异常均安全吞掉并返回 null，
 * 专供运行期日志轮询/上报链路使用，避免递归触发 `pushDebugLog`。
 */
export const invokeNativeSilent = async <T = unknown>(
  command: string,
  args?: RawInvokeArgs
): Promise<T | null> => {
  const runtime = detectRuntime()
  if (runtime !== 'tauri' && runtime !== 'harmony') {
    return null
  }
  try {
    return await invokeNativeRaw<T>(command, args)
  } catch {
    return null
  }
}
