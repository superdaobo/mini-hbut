const hidden = '***'
const sensitive = /password|passwd|cookie|authorization|token|secret|handoff|credential|private[_-]?key|api[_-]?key|signature|^(?:enc|fidenc|uid|mappidenc|seatidenc|ticket|session|device_id|body|headers|public_key_jwk)$/i
// Match dates/epoch before numeric IDs, so a timestamp cannot consume an adjacent student ID.
// 第 1 组保护日期与 epoch，第 2 组保护毫秒度量键值对/毫秒单位，避免学号正则误伤耗时与缓存年龄。
const student = /(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])|1\d{9}(?:\d{3})?)(?!\d|-\d)|(\b[a-zA-Z][\w-]*_ms\b["']?\s*[:=]\s*\d+(?:\.\d+)?|\b\d+(?:\.\d+)?\s*ms\b)|((?:hbut_)?\d(?:[ \t\r\n-]*\d){7,})/gi
const explicitStudent = /((?:学号|student[_ -]?(?:id|no|number))\s*[=:：]?\s*)((?:hbut_)?\d(?:[ \t-]*\d){7,})/gi
const hideId = (s: string) => s.replace(/\D/g, '').slice(0, 4) + hidden
const termPattern = /^20(\d{2})-20(\d{2})-[1-3]$/
const isTerm = (s: string) => {
  const m = termPattern.exec(s)
  return !!m && Number(m[1]) + 1 === Number(m[2])
}
const maskStudent = (s: string, preserved?: string, metric?: string) => preserved ?? metric ?? (isTerm(s) ? s : hideId(s))
// 仅保留明确错误码形状（蛇形标识符或 1-5 位业务码），OAuth 票据、6 位验证码与 PRIVATE 等仍脱敏。
const safeCodePattern = /^(?:[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+|[a-z][a-z0-9]*(?:_[a-z0-9]+)+|\d{1,5})$/
const isSafeCodeValue = (value: unknown): boolean =>
  typeof value === 'number' ? Number.isInteger(value) && value >= 0 && value <= 99999
    : typeof value === 'string' && value.length <= 64 && safeCodePattern.test(value)
const maskKv = (match: string, lead: string, prefix: string, rawValue: string) => {
  const keyMatch = /^["']?([^"':=\s]+)["']?\s*[:=]/.exec(prefix)
  if (keyMatch?.[1]?.toLowerCase() !== 'code') return lead + prefix + hidden
  if (rawValue.length >= 2 && (rawValue[0] === '"' || rawValue[0] === "'") && rawValue.endsWith(rawValue[0])) {
    return isSafeCodeValue(rawValue.slice(1, -1)) ? match : lead + prefix + hidden
  }
  // 未加引号的 code= 只按首个 token 判断错误码，避免后面跟的自然语言说明使错误码也被整段丢弃。
  return isSafeCodeValue(rawValue.trim().split(/\s+/)[0]) ? match : lead + prefix + hidden
}
const safeCustomProtocols = new Set(['ipc:', 'asset:', 'capacitor:', 'tauri:', 'minihbut:'])

export const safePath = (value: string): string => {
  try {
    const base = typeof location === 'undefined' ? 'https://diagnostics.invalid' : location.origin
    const u = new URL(value, base)
    const isHttp = /^https?:$/.test(u.protocol)
    if (!isHttp && (!safeCustomProtocols.has(u.protocol) || !u.host)) return '[url]'
    // URL.origin does not contain userinfo. Decode once so escaped student IDs are also masked.
    let path = u.pathname
    try { path = decodeURIComponent(path) } catch { return '[url]' }
    const clean = path.replace(/(?:hbut_)?\d(?:[ \t\r\n-]*\d){7,}/gi, hideId)
      .replace(/(\/(?:token|ticket|session|secret|signature|password|credential|code)\/)[^/]+/gi, '$1***')
      .replace(/[?#].*$/, '').replace(/[\u0000-\u001f]/g, '')
    // 自定义协议用 protocol//host 重建前缀，避免非标准协议 origin 为 "null" 或夹带 userinfo。
    const origin = isHttp ? (u.origin === 'https://diagnostics.invalid' ? '' : u.origin) : u.protocol + '//' + u.host
    return (origin + clean).slice(0, 512)
  } catch { return '[url]' }
}

export function redactText(value: string): string {
  let text = value.slice(0, 12000)
  text = text.replace(/\b(?:set-cookie|cookie|authorization|proxy-authorization)\s*:[^\r\n]*/gi, header => header.split(':')[0] + ': ***')
    .replace(/https?:\/\/[^\s<>"'）)]+/gi, url => safePath(url))
    .replace(/\b(?:ipc|asset|capacitor|tauri|minihbut):\/\/[^\s<>"'）)]+/gi, url => safePath(url))
    .replace(/(^|[\s("'=])(\/(?!\/)[^\s<>"')#?]*[?#][^\s<>"')]+)/gi, (_, lead:string, url:string) => lead + safePath(url))
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
    .replace(/([?&](?:[^&=\s]*(?:token|secret|cookie|signature|credential)[^&=\s]*|code|enc|fidenc|ticket|session|uid|mappidenc|seatidenc)=)[^&#\s"']*/gi, '$1***')
    // 非引号值在下一个键值对或分隔符前停止，避免吞掉后续 age_ms 等上下文字段。
    .replace(/(^|[^\w.-])(["']?(?:[\w.-]*(?:password|passwd|cookie|authorization|token|secret|handoff|credential|private[_-]?key|api[_-]?key|signature)[\w.-]*|code|enc|fidenc|uid|mappidenc|seatidenc|ticket|session)["']?\s*[:=]\s*)("(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s,;&}\]"'][^\r\n,;&}\]"']*?(?=\s+(?:[\w.-]+=|["'][^"'\s]+["']\s*:)|[,;&}\]"']|\r?\n|$))/gi, maskKv)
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
        if (key.toLowerCase() === 'code') { result[k] = isSafeCodeValue(d.value) ? visit(d.value, depth + 1) : hidden; continue }
        if (/^(?:url|href|uri|endpoint)$/i.test(key) && typeof d.value === 'string') { result[k] = safePath(d.value); continue }
        if (typeof d.value === 'number' && Number.isFinite(d.value) && /_ms$/i.test(key)) { result[k] = d.value; continue }
        // 不要将经过严格校验的学期（例如 2026-2027-1）误判为学号。
        const term = key === 'semester' && typeof d.value === 'string' ? /^(20\d\d)-(20\d\d)-[1-3]$/.exec(d.value) : null
        result[k] = term && Number(term[2]) === Number(term[1]) + 1 ? d.value : visit(d.value, depth + 1)
      }
    }
    return result
  }
  try { return visit(input, 0) } catch { return '[unavailable]' }
}
