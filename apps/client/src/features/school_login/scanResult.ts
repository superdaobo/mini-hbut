import { parseMiniHbutDeepLink } from '../../platform/deep_link'

export type Preview = { kind: 'url'; text: string; host: string } | { kind: 'text'; text: string }
export type ScanResult = Preview | { kind: 'invalid' } |
  { kind: 'login'; request: { requestId: string; code: string } }

export type CameraResult = { status: 'cancel' | 'denied' | 'unavailable' | 'more' | 'notFound' } |
  { status: 'ok'; text: string }

// 只解析，不请求。登录凭证绝不进入通用预览或剪贴板。
export function classifyScan(raw: string): ScanResult {
  const value = raw.trim()
  if (!value || raw.length > 16384 || raw.includes('\0')) return { kind: 'invalid' }
  if (/^minihbut:/i.test(value)) {
    const result = parseMiniHbutDeepLink(value)
    if (!result.ok || result.link.kind !== 'school-login') return { kind: 'invalid' }
    const { requestId, code } = result.link
    return { kind: 'login', request: { requestId, code } }
  }
  // 仅绝对网页地址可以提供打开操作，禁止凭证、反斜杠与不可见方向控制符。
  if (/^https?:\/\//i.test(value) && !/[\s\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)) {
    try {
      const url = new URL(value)
      if (!url.username && !url.password && url.host) return { kind: 'url', host: url.host, text: url.href }
    } catch { /* 不可导航的内容作为纯文本处理。 */ }
  }
  return { kind: 'text', text: raw }
}
