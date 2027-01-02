// Native-container adapter for the poster lobby: uses the same-origin HttpOnly session
// cookie managed by the native WKWebView/Android container, never external navigation.
import {apiBase} from './catalog.js'

const API_ORIGIN = location.origin
const isMiniContainer = () => {
  try {
    return new URLSearchParams(location.search).get('container') === 'miniapp' ||
      /MiniHBUT-AppCenter\//.test(navigator.userAgent || '') ||
      document.documentElement.dataset.miniappContainer === '1'
  } catch { return false }
}
const CLASSIC_GAMES = new Set([
  'hecheng_hugongda', 'hbut_2048', 'jump_out_hbut', 'hbut_stack', 'clumsy_bird_hbut',
  'hbut_match3', 'hbut_miner', 'hbut_parking', 'hbut_memory_match'
])
const SCHOOL_NAME = '湖北工业大学'

async function http(path, opts = {}) {
  const headers = { ...(opts.headers || {}) }
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    credentials: 'same-origin',
    cache: 'no-store',
    signal: opts.signal || AbortSignal.timeout(12000)
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || data?.success === false) {
    const code = data?.error?.code || data?.error_code || data?.code || (typeof data?.error === 'string' ? data.error : '') || `HTTP_${res.status}`
    const err = new Error(code); err.code = code; err.status = res.status
    throw err
  }
  return { status: res.status, data }
}

/** 拉取一次单游戏真实排行榜，归一成新 UI 消费的 entries（老游戏走真实旧榜、新游戏走真实 verified 榜）。 */
export async function fetchRealBoard(id, scope = 'school') {
  const params = new URLSearchParams({ game_id: id, scope, school_name: SCHOOL_NAME, limit: '20' })
  params.set('board', CLASSIC_GAMES.has(id) ? 'classic' : 'verified')
  const { data } = await http(`${apiBase}/leaderboards?` + params.toString())
  if (Array.isArray(data.entries) && (data.board === 'verified' || data.source === 'legacy_official')) {
    return data
  }
  const rows = data.leaderboard || data.items || []
  return { ...data, entries: Array.isArray(rows) ? rows : [] }
}

/** 同源原生容器内挂载游戏：直接使用本地同源 /games/<id>/ 包与 welcome 握手，无 parent_rpc、无外部 CDN。 */
export function mountSameOriginGame({ id, frame, getSession, onLeave, onReady, signal }) {
  const ctrl = new AbortController()
  const abort = () => ctrl.abort()
  signal?.addEventListener('abort', abort, { once: true })
  let destroyed = false
  let currentTicket = ''
  let wantTicket = id !== 'hbut_gomoku'

  const reply = (requestId, payload) => {
    if (!destroyed) frame.contentWindow?.postMessage({ protocol_version: 1, game_id: id, request_id: requestId, ...payload }, API_ORIGIN)
  }
  const issueTicket = async () => {
    const { data } = await http(`${apiBase}/launch/${encodeURIComponent(id)}`, { method: 'POST', body: {}, signal: ctrl.signal })
    currentTicket = data.ticket
    return data
  }

  const onMessage = async e => {
    if (destroyed || e.origin !== API_ORIGIN || e.source !== frame.contentWindow) return
    const m = e.data
    if (!m || m.protocol_version !== 1 || m.game_id !== id || typeof m.type !== 'string') return
    if (m.type === 'mini-hbut:game-sdk:hello' && wantTicket) {
      try {
        const t = currentTicket ? { ticket: currentTicket, expires_at: '' } : await issueTicket()
        reply(m.request_id, { type: 'mini-hbut:game-sdk:welcome', features: { game_verified_session_enabled: true, run_v2: true }, capabilities: { launch_ticket: true, session_recovery: true }, ticket: t.ticket })
      } catch {
        reply(m.request_id, { type: 'mini-hbut:game-sdk:welcome', capabilities: { launch_ticket: false } })
      }
    } else if (m.type === 'mini-hbut:game-sdk:request-ticket') {
      try {
        const t = await issueTicket()
        reply(m.request_id, { type: 'mini-hbut:game-sdk:ticket', ticket: t.ticket, expires_at: t.expires_at })
      } catch { reply(m.request_id, { type: 'mini-hbut:game-sdk:ticket', ticket: '' }) }
    } else if (m.type === 'mini-hbut:game-sdk:mode') {
      if (m.mode === 'verified' || id === 'hbut_gomoku') onReady?.(m.mode)
    } else if (m.type === 'mini-hbut:game-sdk:exit') {
      onLeave?.()
    }
  }
  window.addEventListener('message', onMessage)
  frame.addEventListener('load', () => {
    try {
      const doc = frame.contentDocument
      if (!doc?.head) return
      if (!doc.getElementById('mhbut-embed-hud-inset')) {
        const s = doc.createElement('style')
        s.id = 'mhbut-embed-hud-inset'
        s.textContent = '[data-pg-hud]{top:calc(var(--pg-safe-top,0px) + 48px)!important}'
        doc.head.append(s)
      }
    } catch {}
  }, { signal: ctrl.signal })

  const params = new URLSearchParams({ game_id: id, identity_mode: 'host', host_origin: API_ORIGIN, gp_api: API_ORIGIN + apiBase, from: 'app-center', runtime: 'web', app_version: '1.5.0' })
  frame.src = `/games/${id}/index.html?` + params.toString()

  return {
    close() {
      if (destroyed) return
      destroyed = true
      ctrl.abort()
      window.removeEventListener('message', onMessage)
    },
    back() {
      try {
        const doc = frame.contentDocument
        if (doc && !doc.querySelector('[data-pg-overlay]') && typeof history !== 'undefined') {
          // Legacy modules or modules with overlay handled via pg-action restart; fall through to back dialog.
        }
      } catch {}
      return false
    }
  }
}

export function createCookieSession(onExpired) {
  let sessionData = null, generation = 0
  const live = () => !!sessionData?.authenticated
  const api = async (path, opts = {}) => {
    const g = generation
    const r = await http(apiBase + path, opts).catch(error => {
      // 只清空当前会话。单局过期和旧窗口迟到的错误不能结束新的大厅登录。
      if (g === generation && live() && (error.status === 401 || error.status === 403) &&
          (['/catalog', '/me/wallet', '/me/daily-tasks'].includes(path) ||
            ['APP_APPROVAL_REQUIRED', 'WEB_SESSION_EXPIRED'].includes(error.code))) onExpired?.()
      throw error
    })
    if (g !== generation) { const e = new Error('STALE_SESSION'); e.code = 'STALE_SESSION'; throw e }
    return r
  }
  const requestSignal = signal => AbortSignal.any?.([signal, AbortSignal.timeout(12000)])
  const fetchSession = async signal => (await http('/auth/session', { signal: requestSignal(signal) })).data
  const login = async ({ auto, signal }) => {
    const mini = isMiniContainer()
    const qs = mini ? ('?container=miniapp' + (auto ? '&reuse=1' : '')) : ''
    const { data } = await http('/auth/login' + qs, { method: 'POST', body: {},
      signal: requestSignal(signal) })
    if (signal.aborted) return
    if (!data?.authorization_url || typeof data.authorization_url !== 'string') throw Error('INVALID_LOGIN_URL')
    const url = new URL(data.authorization_url, location.href)
    if (!['https:', 'http:'].includes(url.protocol)) throw Error('INVALID_LOGIN_URL')
    location.replace(url.href)
  }
  const logout = async () => {
    const { data } = await http('/auth/logout', { method: 'POST', body: {} })
    if (data?.authenticated !== false) throw Error('LOGOUT_UNCONFIRMED')
  }
  return Object.freeze({
    // Shape-compatible surface with createSession used by app.js when in native cookie mode.
    cookieMode: true,
    api,
    fetchSession,
    login,
    logout,
    activate: state => { sessionData = state },
    live,
    epoch: () => generation,
    interact: async () => {},
    dispose: () => { sessionData = null; generation++ },
    isMiniContainer
  })
}
