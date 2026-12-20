import { detectRuntime, getHarmonyBridge } from './runtime'

export type RawInvokeArgs = Record<string, unknown> | undefined

const parseHarmonyInvokeResult = <T>(raw: unknown): T => {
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
        return JSON.parse(trimmed) as T
      } catch {
        // 保持原始字符串返回
      }
    }
  }
  return raw as T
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
    return parseHarmonyInvokeResult<T>(raw)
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
