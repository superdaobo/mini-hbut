import { safePath } from './redaction'
import type { Module } from './schema'

const known: readonly [RegExp,string,Module,string,string][] = [
  [/\/api\/cloud-sync\/upload\/?$/, 'POST', 'cloud_sync', 'upload', '云同步上传'],
  [/\/api\/cloud-sync\/download\/?$/, 'GET', 'cloud_sync', 'download', '云同步下载'],
  [/\/api\/game-platform\/v1\/me\/wallet\/?$/, 'GET', 'game', 'read_wallet', '游戏钱包查询'],
  [/\/api\/(?:game-platform\/v1\/leaderboards|game-rank\/leaderboard)\/?$/, 'GET', 'game', 'read_leaderboard', '游戏排行榜查询'],
]
export const readHeaderValue = (headers: unknown, name: string): string => {
  const wanted = name.toLowerCase()
  if (!headers) return ''
  try {
    if (typeof (headers as { get?: unknown }).get === 'function') return String((headers as { get(n: string): unknown }).get(wanted) ?? '')
    if (Array.isArray(headers)) {
      const hit = headers.find(entry => Array.isArray(entry) && String(entry[0]).toLowerCase() === wanted)
      return hit ? String(hit[1] ?? '') : ''
    }
    if (typeof headers === 'object') {
      for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
        if (key.toLowerCase() === wanted) return String(value ?? '')
      }
    }
  } catch { /* 读取请求头异常时按未携带处理 */ }
  return ''
}

// 只认明确的 Tauri IPC 传输标识：协议、专用 IPC 主机与 Tauri 注入的内部请求头。
export function isInternalIpcRequest(rawUrl:string, headers?: unknown): boolean {
  try {
    const url = new URL(rawUrl)
    const protocol = url.protocol.toLowerCase(), hostname = url.hostname.toLowerCase()
    if (protocol === 'ipc:' || protocol === 'tauri:') return true
    if (hostname === 'ipc.localhost' || hostname.endsWith('.ipc.localhost')) return true
  } catch { /* 相对路径继续检查请求头 */ }
  return ['tauri-invoke-key','tauri-callback','tauri-error'].some(name => readHeaderValue(headers, name).length > 0)
}

// 提取不含 query/fragment/userinfo 的可读路径，并对路径中的学号与敏感段做脱敏。
function readablePath(rawUrl:string): string {
  try {
    const parsed = new URL(rawUrl, 'https://diagnostics.invalid')
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return safePath(rawUrl)
    let path = parsed.pathname || '/'
    try { path = decodeURIComponent(path) } catch { return safePath(rawUrl) }
    // 二次编码中的分隔符不能进入日志，避免歧义。
    if (path.includes('://')) return safePath(rawUrl)
    path = path.replace(/(?:hbut_)?\d(?:[ \t\r\n-]*\d){7,}/gi, digits => digits.replace(/\D/g,'').slice(0,4) + '***')
      .replace(/(\/(?:token|ticket|session|secret|signature|password|credential|code)\/)[^/]+/gi, '$1***')
      .replace(/[\u0000-\u001f]/g, '')
    return (parsed.origin === 'https://diagnostics.invalid' ? '' : parsed.origin) + path.slice(0, 400)
  } catch { return safePath(rawUrl) }
}

// 只观察公开路由模板；不读取 Request/Response body、请求头、钱包、成绩或排名内容。
export function describeFetch(rawUrl:string,rawMethod:string) {
  const url=readablePath(rawUrl), m=rawMethod.toUpperCase()
  const method=['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(m)?m:'OTHER'
  let pathname=''
  try { pathname=new URL(rawUrl,'https://diagnostics.invalid').pathname } catch { /* unknown route */ }
  const route=known.find(([p,verb])=>verb===method && p.test(pathname))
  if (route) return {module:route[2],action:route[3],label:route[4],data:{method} as {method:string; url?:string}}
  return {module:'network.http' as Module, action:'fetch', label:method+' '+url, data:{method,url}}
}
