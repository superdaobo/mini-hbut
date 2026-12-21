/**
 * OCR 运行时端点持久化与原生下发模块（从 remote_config.ts 抽离以严守单文件行数门禁）。
 */
import { invokeNative as invoke } from '../platform/native'
import {
  DEFAULT_LOCAL_OCR_FALLBACK_ENDPOINTS,
  persistOcrConfig
} from './remote_config_defaults.js'

export const applyOcrRuntimeConfig = async (
  configLike: unknown
): Promise<{ endpoints: string[]; localFallbackEndpoints: string[] }> => {
  const cfg = configLike && typeof configLike === 'object'
    ? (configLike as { ocr?: Record<string, unknown> })
    : {}
  const ocrBlock = cfg.ocr && typeof cfg.ocr === 'object' ? cfg.ocr : {}
  const enabled = ocrBlock.enabled !== false
  const ocrPayload = enabled ? ocrBlock : null
  const persisted = persistOcrConfig({
    endpoints: enabled
      ? (ocrPayload?.endpoints as unknown[] | undefined) || (ocrPayload?.endpoint ? [ocrPayload.endpoint] : [])
      : [],
    local_fallback_endpoints: enabled
      ? (ocrPayload?.local_fallback_endpoints as unknown[] | undefined) || []
      : [...DEFAULT_LOCAL_OCR_FALLBACK_ENDPOINTS]
  })

  const runtimePayload = {
    endpoints: enabled ? persisted.endpoints : [],
    localFallbackEndpoints: persisted.localFallbackEndpoints
  }

  try {
    await invoke('set_ocr_runtime_config', {
      endpoints: runtimePayload.endpoints,
      local_fallback_endpoints: runtimePayload.localFallbackEndpoints,
      localFallbackEndpoints: runtimePayload.localFallbackEndpoints
    })
  } catch {
    try {
      await invoke('set_ocr_endpoint', { endpoint: enabled ? persisted.primary : '' })
    } catch {
      // ignore
    }
  }

  return runtimePayload
}
