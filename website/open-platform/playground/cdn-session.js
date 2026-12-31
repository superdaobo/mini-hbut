import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { randomBytes } from 'node:crypto'

export const CDN_ORIGIN = 'https://hbut.6661111.xyz'
const opaque = p => p + randomBytes(32).toString('base64url')
const error = (res, status, code) => res.status(status).json({ error: code })
const idleMs = 15 * 60_000
const absoluteMs = 8 * 60 * 60_000
const headers = ['content-type', 'authorization', 'idempotency-key', 'x-game-session-alias', 'x-game-platform-protocol', 'x-request-id']
export const burst = (name, limit) => rateLimit({ windowMs: 60_000, limit, keyGenerator: () => name,
  standardHeaders: 'draft-7', legacyHeaders: false,
  handler: (_req, res) => error(res, 429, 'TOO_MANY_REQUESTS') })

// Nothing in this module is shared between BFF replicas. A single process, or an
// equivalent shared atomic expiry/revocation store, is required in production.
export function createCdnSessions(options) {
  const origins = new Set([CDN_ORIGIN])
  if (options.cdnDevOrigin) {
    const u = new URL(options.cdnDevOrigin)
    if (!options.allowInsecureLocalhost || !['http:', 'https:'].includes(u.protocol) ||
        !['localhost', '127.0.0.1'].includes(u.hostname) || !u.port || u.origin !== options.cdnDevOrigin) {
      throw new Error('CDN development origin must be one exact, explicitly enabled loopback origin and port')
    }
    origins.add(u.origin)
  }
  const targets = new Set([...origins].map(o => o + '/playground/'))
  const tickets = new Map(), handles = new Map()
  const cap = options.maxSessions ?? 5000
  const validTarget = raw => typeof raw === 'string' && targets.has(raw)
  const clear = record => {
    record.revoked = true
    record.game.tickets.clear()
    record.game.grants.clear()
  }
  function prune(now) {
    for (const [k, t] of tickets) if (t.exp <= now) tickets.delete(k)
    for (const [k, s] of handles) if (s.idle <= now || s.max <= now) { handles.delete(k); clear(s) }
  }
  function revoke(id) {
    for (const [k, t] of tickets) if (t.id === id) tickets.delete(k)
    for (const [k, s] of handles) if (s.id === id) { handles.delete(k); clear(s) }
  }
  function issue(id, target) {
    if (!validTarget(target)) throw new Error('Unapproved CDN return target')
    const now = Date.now()
    prune(now)
    if (tickets.size >= cap) throw new Error('Ticket capacity exceeded')
    const ticket = opaque('plt_')
    tickets.set(ticket, { id, origin: new URL(target).origin, exp: now + 60_000 })
    return target + '#auth_ticket=' + ticket
  }
  const bearer = req => /^Bearer (wbs_[A-Za-z0-9_-]{43})$/.exec(req.get('authorization') || '')?.[1]
  function cors(nasOrigin, required = false) {
    return (req, res, next) => {
      const origin = req.get('origin'), method = req.method
      res.vary('Origin')
      const explicit = /^Bearer\s+wbs_/i.test(req.get('authorization') || '') || req.get('x-game-session-alias') !== undefined
      // Same-origin reads do not always carry an Origin header. Only the old
      // cookie API may use that rule, never a web bearer or an exchange.
      if (!required && !explicit && (!origin || origin === nasOrigin) && method !== 'OPTIONS') return next()
      if (!origins.has(origin)) return error(res, 403, 'ORIGIN_NOT_ALLOWED')
      res.set('Access-Control-Allow-Origin', origin)
      res.set('Access-Control-Expose-Headers', 'Retry-After, X-Request-Id')
      if (method === 'OPTIONS') {
        res.vary('Access-Control-Request-Method').vary('Access-Control-Request-Headers')
        const wants = (req.get('access-control-request-headers') || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean)
        if (!['GET', 'POST'].includes(req.get('access-control-request-method')) || wants.some(x => !headers.includes(x))) {
          return error(res, 403, 'PREFLIGHT_REJECTED')
        }
        return res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
          .set('Access-Control-Allow-Headers', headers.join(', ')).set('Access-Control-Max-Age', '300').status(204).end()
      }
      if (req.get('cookie') || !['GET', 'POST'].includes(method)) return error(res, 403, 'NON_CREDENTIALLED_CDN_ONLY')
      req.cdnOrigin = origin
      return next()
    }
  }
  const respond = (res, token, s, session) => res.json({ token_type: 'Bearer', access_token: token,
    expires_at: new Date(s.max).toISOString(), idle_expires_at: new Date(Math.min(s.idle, session.idleExpiresAt)).toISOString(),
    heartbeat_after_s: 60 })
  const active = (s, auth) => s && !s.revoked && s.idle > Date.now() && s.max > Date.now() && auth.sessionById(s.id)
  function requireWeb(auth, activity) {
    return async (req, res, next) => {
      const token = bearer(req), s = token && handles.get(token)
      if (!active(s, auth) || s.origin !== req.cdnOrigin) return error(res, 401, 'WEB_SESSION_EXPIRED')
      const now = Date.now()
      if (s.rateUntil <= now) { s.rateUntil = now + 60_000; s.calls = 0 }
      if (++s.calls > 240) {
        res.set('Retry-After', String(Math.ceil((s.rateUntil - now) / 1000)))
        return error(res, 429, 'TOO_MANY_REQUESTS')
      }
      const evaluated = await auth.resolveSession(s.id, activity)
      if (!active(s, auth) || !evaluated.session || handles.get(token) !== s) {
        return error(res, evaluated.unavailable ? 503 : 401, evaluated.unavailable ? 'GAME_GRANT_RENEWAL_UNAVAILABLE' : 'WEB_SESSION_EXPIRED')
      }
      if (activity) s.idle = Math.min(s.max, evaluated.session.idleExpiresAt, now + idleMs)
      // Never mix local game aliases from the NAS cookie transport or other web handles.
      req.campus = { ...evaluated.session, expires: Math.min(s.max, s.idle, evaluated.session.expires), game: s.game }
      req.webRecord = s
      req.webActive = () => Boolean(active(s, auth))
      next()
    }
  }
  function router(auth) {
    const r = express.Router()
    r.use(cors(auth.origin, true), express.json({ limit: '2kb' }))
    r.post('/exchange', burst('web-exchange', 360), (req, res) => {
      const now = Date.now(), ticket = req.body?.login_ticket
      prune(now)
      if (req.get('authorization') || !/^plt_[A-Za-z0-9_-]{43}$/.test(typeof ticket === 'string' ? ticket : '')) return error(res, 400, 'INVALID_LOGIN_TICKET')
      const t = tickets.get(ticket)
      if (!t || t.exp <= now || t.origin !== req.cdnOrigin) return error(res, 400, 'INVALID_LOGIN_TICKET')
      tickets.delete(ticket) // Consume synchronously in this process before any asynchronous operation.
      const session = auth.sessionById(t.id)
      if (!session?.gameGrant || session.gameGrant.expires <= now) return error(res, 400, 'INVALID_LOGIN_TICKET')
      if (handles.size >= cap) return error(res, 503, 'TRY_LATER')
      const max = Math.min(session.maxExpiresAt, now + absoluteMs, session.gameGrant.renewHandle ? Infinity : session.gameGrant.expires)
      const s = { id: t.id, origin: t.origin, max, idle: Math.min(now + idleMs, session.idleExpiresAt, max),
        rateUntil: now + 60_000, calls: 0, game: { tickets: new Map(), grants: new Map() } }
      const token = opaque('wbs_')
      handles.set(token, s)
      return respond(res, token, s, session)
    })
    // A heartbeat is the parent's signal of foreground user input. Do not
    // schedule it from an unconditional interval; absence of input expires the session.
    r.post('/heartbeat', burst('web-heartbeat', 1800), requireWeb(auth, 'force'), (req, res) => {
      const s = req.webRecord
      handles.delete(bearer(req))
      const next = opaque('wbs_')
      handles.set(next, s)
      return respond(res, next, s, req.campus)
    })
    r.post('/logout', burst('web-logout', 360), (req, res) => {
      const s = handles.get(bearer(req))
      if (!active(s, auth) || s.origin !== req.cdnOrigin) return error(res, 401, 'WEB_SESSION_EXPIRED')
      auth.destroySession(s.id)
      return res.sendStatus(204)
    })
    return r
  }
  return { origins, validTarget, issue, revoke, cors, requireWeb, router }
}
