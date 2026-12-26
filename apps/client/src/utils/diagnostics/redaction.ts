const hidden = '***'
const sensitive = /password|passwd|cookie|authorization|token|secret|handoff|credential|private[_-]?key|api[_-]?key|signature|^(?:code|enc|fidenc|uid|mappidenc|seatidenc|ticket|session|device_id|body|headers|public_key_jwk)$/i
// Match dates/epoch before numeric IDs, so a timestamp cannot consume an adjacent student ID.
const student = /(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])|1\d{9}(?:\d{3})?)(?!\d|-\d)|(?:hbut_)?\d(?:[ \t\r\n-]*\d){7,}/gi
const explicitStudent = /((?:学号|student[_ -]?(?:id|no|number))\s*[=:：]?\s*)((?:hbut_)?\d(?:[ \t-]*\d){7,})/gi
const hideId = (s: string) => s.replace(/\D/g, '').slice(0, 4) + hidden
const maskStudent = (s: string, preserved?: string) => preserved ?? hideId(s)

export const safePath = (value: string): string => {
  try {
    const base = typeof location === 'undefined' ? 'https://diagnostics.invalid' : location.origin
    const u = new URL(value, base)
    if (!/^https?:$/.test(u.protocol)) return '[url]'
    // URL.origin does not contain userinfo. Decode once so escaped student IDs are also masked.
    let path = u.pathname
    try { path = decodeURIComponent(path) } catch { return '[url]' }
    const clean = path.replace(/(?:hbut_)?\d(?:[ \t\r\n-]*\d){7,}/gi, hideId)
      .replace(/(\/(?:token|ticket|session|secret|signature|password|credential|code)\/)[^/]+/gi, '$1***')
      .replace(/[?#].*$/, '').replace(/[\u0000-\u001f]/g, '')
    return ((u.origin === 'https://diagnostics.invalid' ? '' : u.origin) + clean).slice(0, 512)
  } catch { return '[url]' }
}

export function redactText(value: string): string {
  let text = value.slice(0, 12000)
  text = text.replace(/\b(?:set-cookie|cookie|authorization|proxy-authorization)\s*:[^\r\n]*/gi, header => header.split(':')[0] + ': ***')
    .replace(/https?:\/\/[^\s<>"'）)]+/gi, url => safePath(url))
    .replace(/(^|[\s("'=])(\/(?!\/)[^\s<>"')#?]*[?#][^\s<>"')]+)/gi, (_, lead:string, url:string) => lead + safePath(url))
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
    .replace(/([?&](?:[^&=\s]*(?:token|secret|cookie|signature|credential)[^&=\s]*|code|enc|fidenc|ticket|session|uid|mappidenc|seatidenc)=)[^&#\s"']*/gi, '$1***')
    .replace(/(^|[^\w.-])(["']?(?:[\w.-]*(?:password|passwd|cookie|authorization|token|secret|handoff|credential|private[_-]?key|api[_-]?key|signature)[\w.-]*|code|enc|fidenc|uid|mappidenc|seatidenc|ticket|session)["']?\s*[:=]\s*)("(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^,;&}\]\r\n]+)/gi, '$1$2***')
    .replace(explicitStudent, (_, label: string, id: string) => label + hideId(id))
    .replace(student, maskStudent)
  return text.slice(0, 2000)
}

export function redactDiagnostic(input: unknown): unknown {
  const seen = new WeakSet<object>()
  let budget = 100, remaining = 8192
  const limited = (s:string) => {
    const clean = redactText(s).slice(0, Math.max(0,remaining))
    remaining -= clean.length
    return clean
  }
  const visit = (value: unknown, depth: number): unknown => {
    if (--budget < 0 || depth > 6 || remaining <= 0) return '[…]'
    if (typeof value === 'string') return limited(value)
    if (typeof value === 'number') return Number.isFinite(value) ? (Math.abs(value) >= 10000000 ? redactText(String(value)) : value) : null
    if (typeof value === 'boolean' || value == null) return value ?? null
    if (typeof value !== 'object') return null
    if (seen.has(value)) return '[…]'
    seen.add(value)
    if (value instanceof Error) return { message: limited(value.message), stack: limited(String(value.stack || '')) }
    if (Array.isArray(value)) return value.slice(0, 24).map(v => visit(v, depth + 1))
    const result: Record<string, unknown> = Object.create(null)
    for (const key of Object.keys(value).slice(0, 32)) {
      if (budget < 0) break
      const k = redactText(key).slice(0, 96)
      if (sensitive.test(key) && key.toLowerCase() !== 'error_code') { result[k] = hidden; continue }
      // Skip accessors rather than execute arbitrary getters while logging.
      const d = Object.getOwnPropertyDescriptor(value, key)
      if (d && 'value' in d) {
        // A labelled student number is sensitive even if its shape could also be an epoch.
        if (/^(?:学号|student[_-]?(?:id|no|number)|xh)$/i.test(key)
          && (typeof d.value === 'string' || typeof d.value === 'number')
          && /^(?:hbut_)?\d(?:[ -]*\d){7,}$/i.test(String(d.value))) {
          result[k] = hideId(String(d.value)); continue
        }
        if (/^(?:url|href|uri|endpoint)$/i.test(key) && typeof d.value === 'string') { result[k] = safePath(d.value); continue }
        // 不要将经过严格校验的学期（例如 2026-2027-1）误判为学号。
        const term = key === 'semester' && typeof d.value === 'string' ? /^(20\d\d)-(20\d\d)-[1-3]$/.exec(d.value) : null
        result[k] = term && Number(term[2]) === Number(term[1]) + 1 ? d.value : visit(d.value, depth + 1)
      }
    }
    return result
  }
  try { return visit(input, 0) } catch { return '[unavailable]' }
}
