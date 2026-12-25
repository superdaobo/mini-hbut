import express from 'express'
import * as oidc from 'openid-client'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { createHash, randomBytes } from 'node:crypto'

const MAX_AGE = 300_000
const DEFAULT_MAX_TTL = 8 * 60 * 60 * 1000
const DEFAULT_IDLE_TTL = 15 * 60 * 1000
const DEFAULT_HEARTBEAT_INTERVAL = 60_000
const IDLE_TOUCH_REMAINING_MS = 5 * 60 * 1000
const RENEW_TIMEOUT_MS = 8_000
const REVOKE_TIMEOUT_MS = 2_000
const opaque = () => randomBytes(32).toString('base64url')
const publicId = /^oid_[0-9a-f]{64}$/
const time = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(x) ? Date.parse(x) : NaN
const validTimes = (c, now) => [c.iat, c.nbf, c.exp].every(Number.isSafeInteger) && c.iat <= now/1000 + 5 && c.nbf <= now/1000 + 5 && c.exp > c.iat && c.exp - c.iat <= 300 && c.exp * 1000 > now

// 环境变量或 options 中的毫秒数：非数字回退默认值，越界收敛到安全上下限。
function boundedTtl(value, fallback, min, max) {
  const n = value === undefined || value === '' ? NaN : Number(value)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

function exactHttps(value, label, local) {
  const url = new URL(value)
  if (url.username || url.password || url.hash || (url.protocol !== 'https:' &&
      !(local && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error(label + ' must be HTTPS (explicit loopback HTTP is development-only)')
  }
  return url
}

function configuration(options) {
  const local = options.allowInsecureLocalhost === true
  const issuer = exactHttps(options.issuer, 'issuer', local)
  const base = exactHttps(options.publicUrl, 'publicUrl', local)
  if (base.pathname !== '/' || base.search || issuer.search) throw new Error('publicUrl must be an origin; issuer must not contain query')
  if (!options.clientId || !options.clientSecret || options.clientSecret.length < 16) throw new Error('A registered confidential client is required')
  const origin = base.origin
  const env = options.env ?? process.env
  const sessionMaxTtlMs = boundedTtl(options.sessionMaxTtlMs ?? env.BFF_SESSION_MAX_TTL_MS, DEFAULT_MAX_TTL, 60_000, 24 * 60 * 60 * 1000)
  const sessionIdleTtlMs = Math.min(sessionMaxTtlMs, boundedTtl(options.sessionIdleTtlMs ?? env.BFF_SESSION_IDLE_TTL_MS, DEFAULT_IDLE_TTL, 10_000, DEFAULT_MAX_TTL))
  const heartbeatIntervalMs = boundedTtl(options.heartbeatIntervalMs ?? env.BFF_HEARTBEAT_INTERVAL_MS, DEFAULT_HEARTBEAT_INTERVAL, 5_000, sessionIdleTtlMs)
  return { ...options, local, issuer, origin, redirectUri: origin + '/auth/callback', secure: base.protocol === 'https:',
    sessionMaxTtlMs, sessionIdleTtlMs, heartbeatIntervalMs }
}

export async function createProvider(options) {
  const c = configuration(options)
  const clientAuth = oidc.ClientSecretPost(c.clientSecret)
  const config = await oidc.discovery(c.issuer, c.clientId,
    { client_secret: c.clientSecret, id_token_signed_response_alg: 'RS256' },
    clientAuth, c.local ? { execute: [oidc.allowInsecureRequests] } : undefined)
  const metadata = config.serverMetadata()
  for (const endpoint of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) {
    if (!metadata[endpoint] || exactHttps(metadata[endpoint], endpoint, c.local).origin !== c.issuer.origin) {
      throw new Error('Unexpected OIDC endpoint origin: ' + endpoint)
    }
  }
  oidc.enableNonRepudiationChecks(config)
  const jwks = createRemoteJWKSet(new URL(metadata.jwks_uri))
  // 与授权码交换一致的 game_access_token 验签标准（有效期不得超过 300s）。
  const verifyGameToken = async token => {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: metadata.issuer, audience: 'mini-hbut-game-api', algorithms: ['RS256'],
      requiredClaims: ['sub', 'exp', 'iat', 'nbf', 'jti', 'client_id']
    })
    if (payload.client_id !== c.clientId || payload.aud !== 'mini-hbut-game-api' ||
        payload.scope !== 'game.play' || payload.token_use !== 'game_access' ||
        payload.hbut_verification_method !== 'school_verify' || !payload.sub ||
        typeof payload.hbut_student_id !== 'string' || !/^\d{10}$/.test(payload.hbut_student_id) ||
        !validTimes(payload, Date.now())) {
      throw new Error('Invalid game authorization')
    }
    return payload
  }

  return {
    async start(tx) {
      return oidc.buildAuthorizationUrl(config, {
        redirect_uri: c.redirectUri,
        scope: 'openid',
        response_type: 'code',
        state: tx.state,
        nonce: tx.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(tx.verifier),
        code_challenge_method: 'S256'
      }).href
    },
    async complete(callback, tx) {
      const tokens = await oidc.authorizationCodeGrant(config, callback, {
        pkceCodeVerifier: tx.verifier, expectedState: tx.state, expectedNonce: tx.nonce, idTokenExpected: true
      })
      const claims = tokens.claims()
      if (!claims) throw new Error('ID token missing')
      let gameGrant
      if (c.playground === true) {
        if (typeof tokens.game_access_token !== 'string') throw new Error('Game authorization missing')
        const payload = await verifyGameToken(tokens.game_access_token)
        const renewHandle = typeof tokens.game_renew_handle === 'string' && tokens.game_renew_handle ? tokens.game_renew_handle : undefined
        gameGrant = { token: tokens.game_access_token, expires: payload.exp * 1000,
          studentId: payload.hbut_student_id, subject: payload.sub, ...(renewHandle ? { renewHandle } : {}) }
      }
      // 不返回任何 OIDC Access/Refresh Token 给浏览器或一般社团业务。
      return { claims, gameGrant }
    },
    // 服务端持 renewHandle 向 student-auth 换取新的短时 game_access_token；失败抛错由上层拒绝请求。
    async renewGameGrant(session) {
      const renewHandle = session?.gameGrant?.renewHandle
      if (typeof renewHandle !== 'string' || !renewHandle) return null
      const response = await fetch(c.issuer.origin + '/oidc/open-sdk/renew-game-grant', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(RENEW_TIMEOUT_MS),
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ client_id: c.clientId, client_secret: c.clientSecret, renew_handle: renewHandle })
      })
      if (!response.ok) throw new Error('Game grant renewal failed: ' + response.status)
      const body = await response.json()
      if (!body || typeof body.game_access_token !== 'string') throw new Error('Game grant renewal missing token')
      const payload = await verifyGameToken(body.game_access_token)
      const nextHandle = typeof body.game_renew_handle === 'string' && body.game_renew_handle ? body.game_renew_handle : renewHandle
      return { token: body.game_access_token, expires: payload.exp * 1000,
        studentId: payload.hbut_student_id, subject: payload.sub, renewHandle: nextHandle }
    },
    // 会话注销时撤销续签句柄；尽力而为，不阻塞浏览器响应。
    async revokeGameGrant(renewHandle) {
      if (typeof renewHandle !== 'string' || !renewHandle) return
      await fetch(c.issuer.origin + '/oidc/open-sdk/revoke-game-grant', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ client_id: c.clientId, client_secret: c.clientSecret, renew_handle: renewHandle })
      }).catch(() => {})
    }
  }
}

function readApproval(claims, now) {
  const verified = time(claims?.hbut_verified_at)
  const approved = time(claims?.hbut_approved_at)
  const expires = Number(claims?.exp) * 1000
  if (claims?.app_approval !== true || claims.hbut_verification_method !== 'school_verify' || !validTimes(claims, now) || typeof claims.sub !== 'string' || !publicId.test(claims.sub) ||
      !Number.isFinite(verified) || !Number.isFinite(approved) || verified > approved ||
      approved > now + 5000 || now - approved >= MAX_AGE ||
      !Number.isFinite(expires) || expires <= now) throw new Error('Fresh Mini-HBUT approval is required')
  return { open_id: claims.sub, verification: { status: 'verified', verified_at: claims.hbut_verified_at,
    approved_at: claims.hbut_approved_at }, expires }
}

const cookies = (req) => {
  const map = new Map()
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) {
      const key = part.slice(0, i).trim()
      if (map.has(key)) map.set(key, null)
      else map.set(key, part.slice(i + 1).trim())
    }
  }
  return map
}
const error = (res, status, code) => res.status(status).json({ error: code })
const noCache = (_req, res, next) => {
  res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer')
  next()
}

/**
 * 单进程有界会话实现。生产多副本需共享原子存储，不得把身份/令牌写进浏览器。
 * provider 参数只供注入已验证的服务端适配器；正式应用应使用默认 createProvider。
 */
export async function createCampusAuth(options, provider) {
  const c = configuration(options)
  const p = provider ?? await createProvider(options)
  const sessions = new Map(), transactions = new Map()
  // 已完成回调幂等缓存（按 state 关联 60s 内创建的 sessionId，防止 WKWebView 对一次性 code 回调重放导致跳失败页）。
  // value = { sessionId, maxExpiresAt, txId, completedAt }
  const completedCallbacks = new Map()
  const cookieOptions = { httpOnly: true, secure: c.secure, sameSite: 'lax', path: '/' }
  const cookiePrefix = c.secure ? '__Host-mhbut-' : 'mhbut-local-'
  const namespace = createHash('sha256').update(c.clientId).digest('hex').slice(0, 16)
  const txName = cookiePrefix + namespace + '-tx'
  const sessionName = cookiePrefix + namespace + '-session'
  const maxSessions = options.maxSessions ?? 5000
  const maxTransactions = options.maxTransactions ?? 1000
  const router = express.Router()
  router.use(noCache)

  const deadline = s => Math.min(s.idleExpiresAt, s.maxExpiresAt)
  const touch = (s, now, force = false) => {
    if (force || deadline(s) - now < IDLE_TOUCH_REMAINING_MS) {
      s.idleExpiresAt = Math.min(s.maxExpiresAt, now + c.sessionIdleTtlMs)
    }
    s.expires = deadline(s)
  }
  const prune = (map) => {
    const now = Date.now()
    for (const [id, value] of map) {
      const exp = value.idleExpiresAt !== undefined ? deadline(value) : value.expires
      if (exp <= now) map.delete(id)
    }
    for (const [stateKey, item] of completedCallbacks) {
      if (now - item.completedAt > 60_000) completedCallbacks.delete(stateKey)
    }
  }
  const sessionFor = (req) => {
    prune(sessions)
    const s = sessions.get(cookies(req).get(sessionName))
    if (s && (s.maxExpiresAt <= Date.now() || s.idleExpiresAt <= Date.now())) {
      destroySession(cookies(req).get(sessionName))
      return undefined
    }
    return s
  }
  // 删除会话时同步清空票据/授权别名映射，并在后台撤销上游续签句柄。
  const destroySession = (id) => {
    const s = sessions.get(id)
    if (!s) return
    sessions.delete(id)
    s.game?.tickets?.clear()
    s.game?.grants?.clear()
    const revoke = options.revokeGameGrant ?? p.revokeGameGrant?.bind(p)
    if (revoke && s.gameGrant?.renewHandle) {
      Promise.resolve().then(() => revoke(s.gameGrant.renewHandle)).catch(() => {})
    }
  }
  const requireOrigin = (req, res, next) => req.get('origin') === c.origin
    ? next() : error(res, 403, 'ORIGIN_REJECTED')

  // 单次续签 single-flight，避免并发业务请求同时消耗 renew_handle 造成冲突。
  const renewGameGrantFor = (session) => {
    if (session.renewing) return session.renewing
    const adapter = options.renewGameGrant ?? p.renewGameGrant?.bind(p)
    session.renewing = (async () => {
      try {
        if (typeof adapter !== 'function') return null
        const grant = await adapter(session)
        if (!grant || typeof grant.token !== 'string' || !(grant.expires > Date.now())) return null
        session.gameGrant = grant
        return grant
      } catch {
        return null
      } finally {
        session.renewing = null
      }
    })()
    return session.renewing
  }

  // 游戏凭证续签职责放在这里：game-proxy 在其后仍检查 gameGrant.expires，无需改动 game-proxy。
  const requireSession = async (req, res, next) => {
    const session = sessionFor(req)
    if (!session) {
      res.clearCookie(sessionName, cookieOptions)
      return error(res, 401, 'APP_APPROVAL_REQUIRED')
    }
    if (c.playground === true && session.gameGrant && session.gameGrant.expires <= Date.now()) {
      const renewed = await renewGameGrantFor(session)
      // 续签期间会话可能已被 logout 或达到闲置/总时长上限回收。
      if (!sessionFor(req)) return error(res, 401, 'APP_APPROVAL_REQUIRED')
      if (!renewed || session.gameGrant.expires <= Date.now()) {
        return session.gameGrant.renewHandle || options.renewGameGrant
          ? error(res, 503, 'GAME_GRANT_RENEWAL_UNAVAILABLE')
          : error(res, 401, 'APP_APPROVAL_REQUIRED')
      }
    }
    touch(session, Date.now())
    req.campus = session
    next()
  }

  // 只有本应用同源页面可以启动事务；state/nonce/verifier 仅保存在服务端。
  // 单飞合并：自动登录重试复用未过期事务，避免并发触发互相顶掉 tx cookie 导致回调 state 不匹配。
  const loginInFlight = new Map()
  router.post('/login', requireOrigin, async (req, res) => {
    prune(transactions)
    if (transactions.size >= maxTransactions) return error(res, 503, 'TRY_LATER')
    const isContainer = req.query?.container === 'miniapp' || req.get('x-mhbut-container') === 'miniapp' ||
      req.body?.container === 'miniapp'
    const isAutoRetry = req.query?.reuse === '1' || req.body?.reuse === true
    const prior = cookies(req).get(txName)
    const priorTx = prior ? transactions.get(prior) : null
    if (isAutoRetry && priorTx && !priorTx.consuming && priorTx.expires > Date.now() && priorTx.authorizationUrl &&
        Boolean(priorTx.container) === Boolean(isContainer)) {
      return res.json({ authorization_url: priorTx.authorizationUrl })
    }
    // 显式登录（非自动重试）保持既有安全语义：撤销当前已登录会话，防止静默换号。
    if (!isAutoRetry) {
      destroySession(cookies(req).get(sessionName))
      res.clearCookie(sessionName, cookieOptions)
    }
    const flightKey = (isAutoRetry ? (prior || 'fresh') : opaque()) + ':' + (isContainer ? 'c' : 'w')
    let pending = loginInFlight.get(flightKey)
    if (!pending) {
      pending = (async () => {
        const tx = { state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier(),
          expires: Date.now() + MAX_AGE,
          ...(isContainer ? { container: 'miniapp' } : {}) }
        const url = await p.start(tx)
        tx.authorizationUrl = url
        const id = opaque()
        transactions.set(id, tx)
        return { id, url }
      })().finally(() => loginInFlight.delete(flightKey))
      loginInFlight.set(flightKey, pending)
    }
    let created
    try { created = await pending }
    catch { return error(res, 503, 'SERVICE_UNAVAILABLE') }
    res.cookie(txName, created.id, { ...cookieOptions, maxAge: MAX_AGE })
    return res.json({ authorization_url: created.url })
  })

  // 容器专用：直接在原始 200 响应中携带 session Set-Cookie 返回首页 HTML（不经过 303 重定向）。
  // 配合前端 history.replaceState 清理 URL 中的 code/state，消除 WKWebView 303 卡顿与一次性 code 重放问题。
  function sendShellWithSession(res, sessionId, maxExpiresAt, isContainer) {
    const now = Date.now()
    res.cookie(sessionName, sessionId, { ...cookieOptions, maxAge: Math.max(1000, maxExpiresAt - now) })
    if (isContainer && c.shellHtmlPath) {
      res.set('Cache-Control', 'no-store')
      return res.status(200).sendFile(c.shellHtmlPath)
    }
    return res.redirect(303, isContainer ? '/?container=miniapp' : '/')
  }

  router.get('/callback', async (req, res) => {
    const txId = cookies(req).get(txName)
    const tx = transactions.get(txId)
    const incomingState = (() => {
      const states = new URL(req.originalUrl, c.origin).searchParams.getAll('state')
      return states.length === 1 ? states[0] : ''
    })()
    // 同一事务正在并发换 token：合并到同一个 Promise 等待，不并发二次调用 /token。
    if (tx?.consuming) {
      try {
        const done = await tx.donePromise
        // 并发并发请求若是浏览器重发（持有有效会话）则返回当前会话页面；否则遵循一次性防重放跳失败。
        const callerSessionId = cookies(req).get(sessionName)
        const callerSession = callerSessionId ? sessions.get(callerSessionId) : null
        if (done?.sessionId && callerSessionId === done.sessionId && callerSession) {
          return sendShellWithSession(res, done.sessionId, done.maxExpiresAt, Boolean(tx.container))
        }
      } catch { /* fall through */ }
      return res.redirect(303, '/?auth=failed')
    }
    const reject = (path) => {
      if (txId && transactions.get(txId) === tx) transactions.delete(txId)
      return res.redirect(303, path)
    }
    const callback = new URL(c.redirectUri)
    callback.search = new URL(req.originalUrl, c.origin).search
    const invalid = !tx || tx.expires <= Date.now() || callback.searchParams.getAll('state').length !== 1 ||
      callback.searchParams.get('state') !== tx.state
    if (invalid) return reject('/?auth=failed')
    if (callback.searchParams.has('error')) return reject('/?auth=denied')
    if (callback.searchParams.getAll('code').length !== 1 || !callback.searchParams.get('code')) {
      return reject('/?auth=failed')
    }
    tx.consuming = true
    const work = (async () => {
      const result = await p.complete(callback, tx)
      const now = Date.now()
      if (transactions.get(txId) !== tx || tx.expires <= now) throw new Error('STALE_CALLBACK')
      const identity = readApproval(result.claims, now)
      if (c.playground === true && (!result.gameGrant || result.gameGrant.expires <= now)) throw new Error('No game grant')
      const maxExpiresAt = now + c.sessionMaxTtlMs
      const idleExpiresAt = Math.min(maxExpiresAt, now + c.sessionIdleTtlMs)
      prune(sessions)
      // 会话替换放在换票成功之后：半途放弃授权不会丢失原有老会话。
      destroySession(cookies(req).get(sessionName))
      if (sessions.size >= maxSessions) throw new Error('Session capacity exceeded')
      const sessionId = opaque()
      sessions.set(sessionId, { ...identity, maxExpiresAt, idleExpiresAt, expires: idleExpiresAt,
        gameGrant: c.playground === true ? result.gameGrant : undefined,
        game: { tickets: new Map(), grants: new Map() } })
      transactions.delete(txId)
      if (incomingState) completedCallbacks.set(incomingState, { sessionId, maxExpiresAt, container: Boolean(tx.container), completedAt: now })
      return { sessionId, maxExpiresAt }
    })()
    tx.donePromise = work
    try {
      const done = await work
      return sendShellWithSession(res, done.sessionId, done.maxExpiresAt, Boolean(tx.container))
    } catch {
      return reject('/?auth=failed')
    }
  })
  router.get('/session', (req, res) => {
    const s = sessionFor(req)
    return s ? res.json({ authenticated: true, open_id: s.open_id, verification: s.verification,
      session_expires_at: new Date(deadline(s)).toISOString(),
      idle_expires_at: new Date(s.idleExpiresAt).toISOString(),
      max_expires_at: new Date(s.maxExpiresAt).toISOString(),
      heartbeat_interval_ms: c.heartbeatIntervalMs }) : res.json({ authenticated: false })
  })
  router.post('/heartbeat', requireSession, requireOrigin, (req, res) => {
    const s = req.campus
    touch(s, Date.now(), true)
    return res.json({ ok: true, session_expires_at: new Date(deadline(s)).toISOString(),
      idle_expires_at: new Date(s.idleExpiresAt).toISOString(),
      max_expires_at: new Date(s.maxExpiresAt).toISOString() })
  })
  router.post('/logout', requireOrigin, (req, res) => {
    destroySession(cookies(req).get(sessionName))
    transactions.delete(cookies(req).get(txName))
    res.clearCookie(sessionName, cookieOptions).clearCookie(txName, cookieOptions)
    return res.json({ authenticated: false })
  })
  // 认证中间件：只给服务端业务；绝不将 req.campus 整体 JSON 化。
  return { router, requireSession, requireOrigin, sessionFor, origin: c.origin }
}
