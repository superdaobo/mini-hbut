/**
 * Module addresses can be restored from older navigation snapshots as well as
 * active manifests. Strip personal data before caching, framing or handing off.
 * Keep unrelated parameters byte-for-byte (including signed links and %20).
 */
const privateKeys = new Set([
  'studentid', 'hbutstudentid', 'studentno', 'studentnumber', 'studentname',
  'playername', 'realname', 'classname', 'schoolname', 'major', 'xh', 'xm',
  'gpt', 'ticket', 'launchticket', 'gamelaunchticket'
])

const cleanQuery = (query: string) => query.split('&').filter(part => {
  const encoded = part.split('=', 1)[0]
  try {
    const key = decodeURIComponent(encoded.replace(/\+/g, ' ')).replace(/[\s_-]/g, '').toLowerCase()
    return !privateKeys.has(key)
  } catch {
    return false
  }
}).join('&')

const cleanPart = (part: string, fragment = false) => {
  const marker = part.indexOf('?')
  if (marker < 0) return fragment && part.includes('=') ? cleanQuery(part) : part
  const query = cleanQuery(part.slice(marker + 1))
  return part.slice(0, marker) + (query ? '?' + query : '')
}

export const sanitizeModuleLaunchUrl = (value: unknown): string => {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  try {
    const parsed = new URL(raw, 'https://tauri.localhost')
    if (parsed.username || parsed.password || ['javascript:', 'data:', 'vbscript:'].includes(parsed.protocol)) return ''
    const hash = raw.indexOf('#')
    if (hash < 0) return cleanPart(raw)
    const fragment = cleanPart(raw.slice(hash + 1), true)
    return cleanPart(raw.slice(0, hash)) + (fragment ? '#' + fragment : '')
  } catch {
    return ''
  }
}

export const moduleOriginForLog = (value: unknown): string => {
  try {
    const parsed = new URL(String(value ?? ''))
    return parsed.origin === 'null' ? parsed.protocol : parsed.origin
  } catch {
    return ''
  }
}
