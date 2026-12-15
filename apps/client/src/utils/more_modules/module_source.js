import { resolveModuleCdnBase } from './cdn_guard'

export const DEFAULT_CHANNEL = 'main'
export const SHARED_CHANNEL = 'latest'
export const MODULE_CHANNELS = new Set(['main', 'dev', SHARED_CHANNEL])
export const safeText = (value) => String(value ?? '').trim()

export const normalizeChannel = (value) => {
  const normalized = safeText(value).toLowerCase()
  return MODULE_CHANNELS.has(normalized) ? normalized : DEFAULT_CHANNEL
}

export const toAbsoluteUrl = (input, base = resolveModuleCdnBase()) => {
  const value = safeText(input)
  if (!value) return ''
  try {
    return new URL(value, `${safeText(base).replace(/\/+$/, '')}/`).toString()
  } catch {
    return value
  }
}

export const toUniqueTextList = (items = []) =>
  Array.from(
    new Set(
      (Array.isArray(items) ? items : [items])
        .map((item) => safeText(item))
        .filter(Boolean)
    )
  )
