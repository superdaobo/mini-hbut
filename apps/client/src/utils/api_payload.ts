export interface ApiPayload extends Record<string, unknown> {
  success?: boolean
  offline?: boolean
  error?: unknown
  msg?: unknown
  message?: unknown
  sync_time?: unknown
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export const errorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message
  if (isRecord(error) && typeof error.message === 'string') return error.message
  return String(error ?? '')
}

export const asApiPayload = (value: unknown): ApiPayload => (isRecord(value) ? value : {})

export const classroomRejectsFallback = (key: string, data: ApiPayload): boolean => {
  if (!key.startsWith('classroom:') || data.success !== false) return false
  const code = String(data.error_code ?? '')
  return data.need_login === true || data.availability === 'unauthorized' ||
    (isRecord(data.meta) && data.meta.availability === 'unauthorized') ||
    code.startsWith('invalid_') || code === 'classroom_rejected' || code === 'classroom_response'
}
