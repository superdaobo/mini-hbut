import express from 'express'
import { randomBytes } from 'node:crypto'

export const GAMES = Object.freeze({
  hecheng_hugongda: '合成湖工大', hbut_2048: '湖工 2048', hbut_stack: '湖工叠塔',
  jump_out_hbut: '跳出湖工大', clumsy_bird_hbut: '校园纸飞机', hbut_match3: '湖工消消乐',
  hbut_miner: '湖工矿工', hbut_parking: '校园挪车', hbut_memory_match: '校园记忆牌',
  hbut_gomoku: '湖工五子棋', hbut_campus_dash: '湖工跑酷', hbut_fox_trap: '围住小狐'
})
const noClassic = new Set(['hbut_campus_dash', 'hbut_fox_trap'])
const duel = 'hbut_gomoku'
const API = '/api/game-platform/v1'
const alias = prefix => prefix + randomBytes(32).toString('base64url')
const err = (res, status, code) => {
  const requestId = alias('web_')
  return res.set('X-Game-Platform-Protocol', '1').set('X-Request-Id', requestId).status(status).json({ success: false, error: { code, message: code, request_id: requestId, retryable: status >= 500 || status === 429 } })
}
const opaqueKey = /^[a-zA-Z0-9_-]{16,128}$/
const routeId = /^[a-zA-Z0-9_-]{8,128}$/
const num = value => Number.isSafeInteger(value) && value >= 0 ? value : 0
const finiteNum = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
const optionalInt = value => value === undefined || value === null ? null : num(value)
const optionalNum = value => value === undefined || value === null ? null : finiteNum(value)
const safeName = (value, fallback) => typeof value === 'string' && value.length > 0 && value.length <= 48 &&
  !/\d{10}/.test(value) && /^[\p{L}\p{N} _.·-]+$/u.test(value) ? value : fallback
const safeText = (value, max = 80) => {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  return text && text.length <= max && !/\d{10}/.test(text) ? text : ''
}
const profileOf = payload => {
  const data = payload?.data
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    return data.profile && typeof data.profile === 'object' ? data.profile : data
  }
  if (payload?.profile && typeof payload.profile === 'object') return payload.profile
  return payload && typeof payload === 'object' ? payload : {}
}

function clean(value, grant) {
  if (Array.isArray(value)) return value.map(v => clean(v, grant))
  if (value && typeof value === 'object') {
    const out = Object.create(null)
    for (const [key, val] of Object.entries(value)) {
      if (/^(?:hbutstudentid|studentid|studentnumber|studentno|playerid|userid|sub|identitysub|openid|accesstoken|refreshtoken|idtoken|gameaccesstoken|sessiontoken|ticket|loginticket|authticket|authorization|cookie|setcookie|renewhandle|gamerenewhandle|clientsecret|email|phone|mobile|realname|password)$/.test(key.replace(/[_-]/g, '').toLowerCase())) continue
      out[key] = clean(val, grant)
    }
    return out
  }
  if (typeof value === 'string' && (/(?:^|\W)(?:wbs_|plt_|gpt_|gs_)[\w-]{12,}|(?:^|\D)\d{10}(?!\d)|eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/.test(value) || [grant.subject, grant.studentId, grant.token, grant.renewHandle].filter(Boolean).some(secret => value.includes(secret)))) {
    return '[已隐藏]'
  }
  return value
}

/** 第一方 BFF 代理；不把真实游戏 token/ticket/session bearer 发给游戏网页。 */
export function createGameProxy({ auth, cdn, cdnEntries = {}, localGames = [], upstreamOrigin, enabledGames, fetcher = fetch, allowInsecureLocalhost = false }) {
  const base = new URL(upstreamOrigin)
  if (base.pathname !== '/' || base.search || base.hash || base.username || base.password ||
      (base.protocol !== 'https:' && !(allowInsecureLocalhost && base.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)))) throw new Error('Invalid game service origin')
  const games = new Set(enabledGames)
  if (!games.size || [...games].some(id => !Object.hasOwn(GAMES, id))) throw new Error('Unknown/empty official game registry')
  const router = express.Router()
  if (cdn) {
    const webAuth = cdn.requireWeb(auth, 'force')
    router.use(cdn.cors(auth.origin))
    router.use((req, res, next) => req.cdnOrigin ? webAuth(req, res, next) : auth.requireSession(req, res, next))
  } else {
    // Standalone legacy proxy has no CDN transport and never accepts a web handle.
    router.use((req, res, next) => {
      if ((req.get('origin') && req.get('origin') !== auth.origin) || /^Bearer\s+wbs_/i.test(req.get('authorization') || '') ||
          req.get('x-game-session-alias')) return err(res, 403, 'ORIGIN_NOT_ALLOWED')
      return auth.requireSession(req, res, next)
    })
  }
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!req.campus.gameGrant || req.campus.gameGrant.expires <= Date.now()) {
      return err(res, 401, 'APP_APPROVAL_REQUIRED')
    }
    if (!req.cdnOrigin && req.method === 'POST') return auth.requireOrigin(req, res, next)
    return next()
  })
  router.use(express.json({ limit: '64kb' }))

  async function send(req, path, { method = 'GET', query, bearer, body, key } = {}) {
    const url = new URL(path.startsWith('/api/game-rank/') ? path : API + path, base)
    if (query) url.search = query
    const headers = { Accept: 'application/json', 'X-Game-Platform-Protocol': '1', 'X-Request-Id': alias('web_') }
    if (bearer) headers.Authorization = 'Bearer ' + bearer
    if (key) headers['Idempotency-Key'] = key
    if (body) headers['Content-Type'] = 'application/json'
    const response = await fetcher(url, { method, headers, body: body ? JSON.stringify(body) : undefined,
      redirect: 'error', signal: AbortSignal.timeout(9500) })
    const len = Number(response.headers.get('content-length') || 0)
    if (len > 2_000_000) throw new Error('Game response too large')
    const chunks = []
    let bytes = 0
    for await (const chunk of response.body || []) {
      bytes += chunk.byteLength
      if (bytes > 2_000_000) throw new Error('Game response too large')
      chunks.push(chunk)
    }
    if (req.webActive && !req.webActive()) throw new Error('WEB_SESSION_EXPIRED')
    const raw = Buffer.concat(chunks).toString('utf8')
    const data = raw ? JSON.parse(raw) : {}
    return { status: response.status, data, ok: response.ok, retryAfter: response.headers.get('retry-after') }
  }
  const wrap = handler => async (req, res) => {
    try { await handler(req, res) }
    catch { if (!res.headersSent) {
      if (req.webActive && !req.webActive()) err(res, 401, 'WEB_SESSION_EXPIRED')
      else err(res, 502, 'GAME_SERVICE_UNAVAILABLE')
    } }
  }
  const forward = (req, res, result) => {
    res.set('X-Game-Platform-Protocol', '1')
    if (/^\d{1,5}$/.test(result.retryAfter || '')) res.set('Retry-After', result.retryAfter)
    return res.status(result.status).json(clean(result.data, req.campus.gameGrant))
  }
  const granted = req => req.campus.gameGrant.token
  const gameStore = req => req.campus.game
  const getKey = req => {
    const value = req.get('Idempotency-Key')
    return typeof value === 'string' && opaqueKey.test(value) ? value : undefined
  }
  const getBearer = req => {
    const value = req.cdnOrigin ? req.get('x-game-session-alias') : /^Bearer (gs_[A-Za-z0-9_-]+)$/.exec(req.get('authorization') || '')?.[1]
    if (!value || !/^gs_[A-Za-z0-9_-]{43}$/.test(value)) return null
    const entry = gameStore(req).grants.get(value)
    return entry && entry.expires > Date.now() ? entry : null
  }
  const queryText = (req, allowed) => {
    const params = new URLSearchParams()
    for (const name of allowed) {
      const value = req.query[name]
      if (typeof value === 'string' && value.length <= 160) params.set(name, value)
    }
    return params.toString()
  }
  const bounded = (map, count) => {
    for (const [k, v] of map) if (v.expires <= Date.now()) map.delete(k)
    return map.size < count
  }

  // 游戏启动前先签发票据。Host 握手只发送 BFF 本会话生成的 alias。
  // Never forward new-game writes to installations that can mirror them into classic scores.
  // Re-read on finish as rollout/config may have changed after the ticket was issued.
  async function projectionSafe(req, id) {
    if (!noClassic.has(id)) return true
    try {
      const m = await send(req, '/meta')
      return m.ok && m.data?.success === true && (m.data.features?.legacy_dual_write === false ||
        m.data.capabilities?.classic_projection_filtered_by_game === true)
    } catch { return false }
  }
  router.post('/launch/:id', wrap(async (req, res) => {
    const id = req.params.id
    if (!games.has(id)) return err(res, 404, 'GAME_DISABLED')
    if (!await projectionSafe(req, id)) return err(res, 503, 'CLASSIC_PROJECTION_UNCONFIRMED')
    const store = gameStore(req)
    if (!bounded(store.tickets, 20)) return err(res, 429, 'TOO_MANY_TICKETS')
    const result = await send(req, '/tickets', {
      method: 'POST', bearer: granted(req), key: alias('ticket_'),
      body: { protocol_version: 1, game_id: id, client_version: '0.1.0' }
    })
    if (!result.ok) return forward(req, res, result)
    const { ticket } = result.data
    const exp = Date.parse(result.data.expires_at)
    if (typeof ticket !== 'string' || !ticket.startsWith('gpt_') || !Number.isFinite(exp) || exp <= Date.now()) {
      return err(res, 502, 'BAD_GAME_TICKET')
    }
    const publicAlias = alias('gpt_')
    store.tickets.set(publicAlias, { token: ticket, gameId: id, expires: Math.min(exp, req.campus.expires) })
    return res.json({ ticket: publicAlias, expires_at: new Date(Math.min(exp, req.campus.expires)).toISOString() })
  }))
  router.get('/catalog', (req, res) => res.json({ games: [...games].filter(id => req.cdnOrigin || !localGames.length || localGames.includes(id))
    .map(id => ({ id, name: GAMES[id], section: id === duel ? 'duel' : 'arcade',
      score_board: id === duel ? 'none' : noClassic.has(id) ? 'verified' : 'classic',
      ...(req.cdnOrigin && cdnEntries[id] ? { cdn_entry: cdnEntries[id] } : {}) })) }))
  router.get('/meta', wrap(async (req, res) => forward(req, res, await send(req, '/meta'))))
  for (const resource of ['/me/wallet', '/me/wallet/ledger', '/me/daily-tasks']) {
    router.get(resource, wrap(async (req, res) =>
      forward(req, res, await send(req, resource, { bearer: granted(req), query: queryText(req, ['cursor', 'limit', 'offset', 'page', 'page_size']) }))))
  }
  // 游戏上下文只返回展示所需字段，绝不透传学号、内部用户 ID 或任何令牌。
  router.get('/me/play-context', wrap(async (req, res) => {
    const result = await send(req, '/me/profile', { bearer: granted(req) })
    if (!result.ok || result.data?.success === false) return forward(req, res, result)
    const profile = profileOf(result.data)
    return res.set('X-Game-Platform-Protocol', '1').json({
      class_name: safeText(profile.class_name, 48),
      school_name: safeText(profile.school_name, 64) || '湖北工业大学',
      player_name: safeName(profile.player_name, '')
    })
  }))

  router.post('/sessions', wrap(async (req, res) => {
    const { ticket, game_id } = req.body || {}
    const store = gameStore(req)
    const saved = store.tickets.get(ticket)
    const key = getKey(req)
    if (!saved || saved.expires <= Date.now() || saved.gameId !== game_id || !games.has(game_id) || !key) {
      return err(res, 403, 'GAME_TICKET_INVALID')
    }
    const result = await send(req, '/sessions', {
      method: 'POST', key, body: { protocol_version: 1, ticket: saved.token, game_id }
    })
    if (!result.ok) return forward(req, res, result)
    const { session_id, session_token, expires_at } = result.data
    const expires = Math.min(Date.parse(expires_at), req.campus.expires)
    if (typeof session_id !== 'string' || typeof session_token !== 'string' ||
        !session_token.startsWith('gs_') || !Number.isFinite(expires) || expires <= Date.now()) {
      return err(res, 502, 'BAD_GAME_SESSION')
    }
    let publicAlias
    for (const [key, g] of store.grants) {
      if (g.sessionId === session_id && g.gameId === game_id && g.token === session_token) publicAlias = key
    }
    if (!publicAlias) {
      if (!bounded(store.grants, 20)) return err(res, 429, 'TOO_MANY_SESSIONS')
      publicAlias = alias('gs_')
      store.grants.set(publicAlias, { token: session_token, sessionId: session_id, gameId: game_id, expires, runs: new Set(), pending: new Map() })
    }
    return res.status(result.status).json({ ...clean(result.data, req.campus.gameGrant),
      session_token: publicAlias, expires_at: new Date(expires).toISOString() })
  }))

  // SDK 自己发送会话 alias；后端仅映射当前独立 Web session 所辖的真实凭证。
  const runHandler = (pathBuilder, method) => wrap(async (req, res) => {
    const g = getBearer(req)
    if (!g) return err(res, 401, 'GAME_SESSION_EXPIRED')
    if (g.gameId === duel) return err(res, 409, 'GAME_NOT_RANKED')
    const path = pathBuilder(req)
    if (!path) return err(res, 404, 'INVALID_RUN')
    if (method === 'POST' && !path.endsWith('/start') && (!req.body || req.body.game_id !== g.gameId ||
       (req.body.session_id && req.body.session_id !== g.sessionId))) return err(res, 403, 'GAME_SCOPE_REJECTED')
    const key = getKey(req)
    const runId = path === '/runs' ? req.body?.run_id : req.params.runId
    if (req.cdnOrigin) {
      if (!routeId.test(runId || '') || (req.body?.run_id !== undefined && req.body.run_id !== runId) ||
          (req.body?.session_id !== undefined && req.body.session_id !== g.sessionId) ||
          (req.body?.game_id !== undefined && req.body.game_id !== g.gameId)) return err(res, 403, 'GAME_SCOPE_REJECTED')
      if (method === 'POST' && !key) return err(res, 400, 'IDEMPOTENCY_KEY_REQUIRED')
      if (path === '/runs') {
        if (g.runs.size + g.pending.size >= 256 && !g.runs.has(runId)) return err(res, 429, 'TOO_MANY_RUNS')
        for (const other of gameStore(req).grants.values()) if (other !== g && (other.runs.has(runId) || other.pending.has(runId))) return err(res, 403, 'GAME_SCOPE_REJECTED')
      } else if (!g.runs.has(runId)) return err(res, 404, 'UNKNOWN_RUN')
    }
    if (method === 'POST' && path.endsWith('/finish') && !await projectionSafe(req, g.gameId)) return err(res, 503, 'CLASSIC_PROJECTION_UNCONFIRMED')
    const creating = req.cdnOrigin && path === '/runs'
    if (creating) g.pending.set(runId, (g.pending.get(runId) || 0) + 1)
    try {
      const sent = await send(req, path, { method, bearer: g.token, body: method === 'POST' ? req.body : undefined, key })
      if (creating && sent.ok && sent.data?.success !== false) g.runs.add(runId)
      return forward(req, res, sent)
    } finally {
      if (creating) {
        const n = g.pending.get(runId) - 1
        if (n) g.pending.set(runId, n)
        else g.pending.delete(runId)
      }
    }
  })
  const runPath = req => routeId.test(req.params.runId || '') ? '/runs/' + encodeURIComponent(req.params.runId) : null
  router.post('/runs', runHandler(() => '/runs', 'POST'))
  router.get('/runs/:runId', runHandler(runPath, 'GET'))
  router.post('/runs/:runId/start', runHandler(req => runPath(req) && runPath(req) + '/start', 'POST'))
  router.post('/runs/:runId/finish', runHandler(req => runPath(req) && runPath(req) + '/finish', 'POST'))
  // Legacy score boards and the global XP board are different official views.
  // Never present global XP as a game's score, or send a student number to a legacy GET URL.
  const legacyBoard = async (req, res, gameId, scope) => {
    if (!games.has(gameId)) return err(res, 404, 'GAME_DISABLED')
    if (gameId === duel) return err(res, 409, 'GAME_NOT_RANKED')
    if (noClassic.has(gameId)) return err(res, 501, 'SCORE_BOARD_UNAVAILABLE')
    if (!['school','class','class_total'].includes(scope)) return err(res, 400, 'SCOPE_INVALID')
    const qs = new URLSearchParams({ game_id: gameId, scope, school_name: '湖北工业大学', limit: '20' })
    if (scope === 'class') {
      // Read class only from the current actor's first-party profile, never the browser.
      const profile = await send(req, '/me/profile', { bearer: granted(req) })
      const className = safeText(profileOf(profile.data).class_name, 48)
      if (!profile.ok || profile.data?.success === false || !className) return err(res, 422, 'CLASS_UNAVAILABLE')
      qs.set('class_name', className)
    }
    const result = await send(req, '/api/game-rank/leaderboard', { query: qs.toString() })
    if (!result.ok || result.data.success === false) return err(res, result.ok ? 502 : result.status, 'LEGACY_BOARD_UNAVAILABLE')
    const data = result.data.data ?? result.data
    const rows = data.leaderboard ?? data.entries
    if (!Array.isArray(rows)) return err(res, 502, 'BAD_LEGACY_BOARD')
    const isClassTotal = scope === 'class_total'
    const usedRanks = new Set()
    // 仅保留展示字段并生成唯一脱敏引用，确保响应中绝不出现学号等身份信息。
    const leaderboard = rows.slice(0, 20).map((row, index) => {
      let rank = num(row.rank) || index + 1
      while (usedRanks.has(rank)) rank += 1
      usedRanks.add(rank)
      return {
        rank,
        player_name: safeName(row.player_name, '湖工学子'),
        class_name: safeText(row.class_name, 48) || '未公开班级',
        score: num(isClassTotal ? row.total_score : row.score),
        max_level: Number.isSafeInteger(row.max_level) && row.max_level >= 0 ? row.max_level : null,
        duration_ms: Number.isSafeInteger(row.duration_ms) && row.duration_ms >= 0 ? row.duration_ms : null,
        total_score: optionalInt(row.total_score),
        player_count: optionalInt(row.player_count),
        avg_score: optionalNum(row.avg_score),
        is_self: !isClassTotal && row.student_id === req.campus.gameGrant.studentId,
        player_ref: 'legacy-rank-' + rank
      }
    })
    const entries = leaderboard.map(row => ({
      rank: row.rank,
      score: row.score,
      player_name: row.player_name,
      class_name: row.class_name,
      max_level: row.max_level,
      duration_ms: row.duration_ms,
      player_ref: row.player_ref,
      ...(isClassTotal
        ? {
            ...(row.total_score !== null ? { total_score: row.total_score } : {}),
            ...(row.player_count !== null ? { player_count: row.player_count } : {}),
            ...(row.avg_score !== null ? { avg_score: row.avg_score } : {})
          }
        : { is_self: row.is_self }),
      ...(row.max_level !== null ? { metric: { value: row.max_level } } : {})
    }))
    const rawPlayer = data.player ?? data.my_rank ?? data.myRank ?? null
    const player = rawPlayer && typeof rawPlayer === 'object' ? {
      rank: num(rawPlayer.rank) || null,
      score: num(rawPlayer.score),
      player_name: safeName(rawPlayer.player_name, '湖工学子'),
      class_name: safeText(rawPlayer.class_name, 48) || '',
      max_level: Number.isSafeInteger(rawPlayer.max_level) && rawPlayer.max_level >= 0 ? rawPlayer.max_level : null,
      duration_ms: Number.isSafeInteger(rawPlayer.duration_ms) && rawPlayer.duration_ms >= 0 ? rawPlayer.duration_ms : null,
      class_rank: Number.isSafeInteger(rawPlayer.class_rank) && rawPlayer.class_rank > 0 ? rawPlayer.class_rank : null,
      school_rank: Number.isSafeInteger(rawPlayer.school_rank) && rawPlayer.school_rank > 0 ? rawPlayer.school_rank : null,
      class_total_rank: Number.isSafeInteger(rawPlayer.class_total_rank) && rawPlayer.class_total_rank > 0 ? rawPlayer.class_total_rank : null,
      is_self: true
    } : null
    const refreshedAt = safeText(data.refreshed_at, 64)
    return res.json({
      success: true, source: 'legacy_official', board: 'classic', scope_applied: scope,
      entries, leaderboard, player,
      ...(refreshedAt ? { refreshed_at: refreshedAt } : {})
    })
  }
  router.get('/leaderboards', wrap(async (req, res) => {
    const id = req.query.game_id
    if (id !== undefined && (typeof id !== 'string' || !games.has(id))) return err(res, 404, 'GAME_DISABLED')
    const g = getBearer(req)
    if (id === duel) return err(res, 409, 'GAME_NOT_RANKED')
    if ((req.cdnOrigin ? req.get('x-game-session-alias') : req.get('authorization')) && (!g || (id && g.gameId !== id))) return err(res, 401, 'GAME_SESSION_EXPIRED')
    const board = typeof req.query.board === 'string' ? req.query.board : ''
    const scope = req.query.scope === undefined ? 'school' : req.query.scope
    if (id && !noClassic.has(id) && board === 'classic') {
      return legacyBoard(req, res, id, typeof scope === 'string' ? scope : 'school')
    }
    // 新游戏没有 Legacy 旧榜，classic 友好映射为 V2 verified；老游戏显式 verified 也直接读 V2。
    const targetBoard = noClassic.has(id) && (!board || board === 'classic') ? 'verified' : board
    if (id && targetBoard === 'verified') {
      if (!['school', 'class', 'class_total'].includes(scope)) return err(res, 400, 'SCOPE_INVALID')
      const qs = new URLSearchParams({ board: 'verified', scope, game_id: id })
      const limit = req.query.limit
      if (typeof limit === 'string' && /^\d{1,3}$/.test(limit)) qs.set('limit', String(Math.min(100, Math.max(1, Number(limit)))))
      const cursor = queryText(req, ['cursor'])
      if (cursor) qs.set('cursor', req.query.cursor)
      if (scope === 'class') {
        // 班级榜只采用当前登录用户本人资料中的班级，忽略浏览器传入的 class_name。
        const profile = await send(req, '/me/profile', { bearer: granted(req) })
        const className = safeText(profileOf(profile.data).class_name, 48)
        if (!profile.ok || profile.data?.success === false || !className) return err(res, 422, 'CLASS_UNAVAILABLE')
        qs.set('class_name', className)
      }
      return forward(req, res, await send(req, '/leaderboards', { query: qs.toString(), bearer: g?.token ?? granted(req) }))
    }
    if (board !== 'global_xp') return err(res, 400, 'BOARD_REQUIRED')
    return forward(req, res, await send(req, '/leaderboards', { query: queryText(req, ['board', 'scope', 'game_id', 'limit', 'cursor']), bearer: g?.token ?? granted(req) }))
  }))
  router.get('/legacy-leaderboard', wrap((req,res) => legacyBoard(req,res,req.query.game_id,'school')))
  router.use((_req, res) => err(res, 404, 'NO_SUCH_RESOURCE'))
  return router
}
