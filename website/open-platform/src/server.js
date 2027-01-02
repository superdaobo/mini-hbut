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
  return buildProvider(options, false)
}

async function buildProvider(options, business) {
  const c = configuration(options)
  const clientAuth = oidc.ClientSecretPost(c.clientSecret)
  const config = await oidc.discovery(c.issuer, c.clientId,
    { client_secret: c.clientSecret, id_token_signed_response_alg: 'RS256' },
    clientAuth, c.local ? { execute: [oidc.allowInsecureRequests] } : undefined)
  const metadata = config.serverMetadata()
  if (business && metadata.userinfo_endpoint !== c.issuer.origin + '/userinfo') {
    throw new Error('Unexpected UserInfo endpoint')
  }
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
        scope: business ? tx.scopes.join(' ') : 'openid',
        response_type: 'code',
        state: tx.state,
        nonce: tx.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(tx.verifier),
        code_challenge_method: 'S256'
      }).href
    },
    async complete(callback, tx) {
      const started = Date.now()
      const tokens = await oidc.authorizationCodeGrant(config, callback, {
        pkceCodeVerifier: tx.verifier, expectedState: tx.state, expectedNonce: tx.nonce, idTokenExpected: true
      })
      const claims = tokens.claims()
      if (!claims) throw new Error('ID token missing')
      // 仅普通应用的内部适配器需要短令牌，旧版公开 provider 仍不返回令牌。
      if (business) {
        if (!Number.isSafeInteger(tokens.expires_in) || tokens.expires_in <= 0 ||
            tokens.expires_in > 300 || typeof tokens.scope !== 'string' ||
            tokens.token_type?.toLowerCase() !== 'bearer' || !tokens.access_token) {
          throw new Error('Invalid access grant')
        }
        const scopes = tx.scopes.filter(scope => tokens.scope.split(' ').includes(scope))
        if (!scopes.includes('openid')) throw new Error('Missing openid scope')
        return { claims, token: tokens.access_token, scopes, deadline: started + tokens.expires_in * 1000 }
      }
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
  const cdn = c.playground === true ? options.cdnBridge : null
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
      if (exp <= now) {
        if (map === sessions) destroySession(id)
        else map.delete(id)
      }
    }
    for (const [stateKey, item] of completedCallbacks) {
      if (now - item.completedAt > 60_000) completedCallbacks.delete(stateKey)
    }
  }
  const sessionById = (id) => {
    const s = sessions.get(id)
    if (s && deadline(s) <= Date.now()) { destroySession(id); return undefined }
    return s
  }
  const sessionFor = req => sessionById(cookies(req).get(sessionName))
  // 删除会话时同步清空票据/授权别名映射，并在后台撤销上游续签句柄。
  const destroySession = (id) => {
    const s = sessions.get(id)
    if (!s) return
    sessions.delete(id)
    cdn?.revoke(id)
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
        if (!grant || typeof grant.token !== 'string' || !(grant.expires > Date.now()) ||
            grant.studentId !== session.gameGrant.studentId || grant.subject !== session.gameGrant.subject) return null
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

  // All transports resolve the same explicitly approved NAS account. Only the
  // legacy middleware below reads or writes cookies.
  const resolveSession = async (id, activity) => {
    const session = sessionById(id)
    if (!session) return {}
    if (c.playground && session.gameGrant && session.gameGrant.expires <= Date.now()) {
      const renewed = await renewGameGrantFor(session)
      if (sessionById(id) !== session) return {}
      if (!renewed || session.gameGrant.expires <= Date.now()) {
        return { unavailable: Boolean(session.gameGrant.renewHandle || options.renewGameGrant) }
      }
    }
    if (activity) touch(session, Date.now(), activity === 'force')
    return { session }
  }
  const requireSession = async (req, res, next) => {
    const { session, unavailable } = await resolveSession(cookies(req).get(sessionName), true)
    if (!session) {
      if (unavailable) return error(res, 503, 'GAME_GRANT_RENEWAL_UNAVAILABLE')
      res.clearCookie(sessionName, cookieOptions)
      return error(res, 401, 'APP_APPROVAL_REQUIRED')
    }
    req.campus = session
    next()
  }

  if (cdn) router.get('/start', async (req, res) => {
    const query = new URL(req.originalUrl, c.origin).searchParams
    const values = query.getAll('return_to')
    if (query.size !== 1 || values.length !== 1 || !cdn.validTarget(values[0])) return error(res, 400, 'INVALID_RETURN_TO')
    prune(transactions)
    if (transactions.size >= maxTransactions) return error(res, 503, 'TRY_LATER')
    transactions.delete(cookies(req).get(txName))
    const tx = { state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier(),
      expires: Date.now() + MAX_AGE, returnTo: values[0] }
    const id = opaque()
    transactions.set(id, tx)
    try {
      const url = await p.start(tx)
      if (transactions.get(id) !== tx) throw new Error('STALE_START')
      res.cookie(txName, id, { ...cookieOptions, maxAge: MAX_AGE })
      return res.redirect(302, url)
    } catch {
      transactions.delete(id)
      return error(res, 503, 'SERVICE_UNAVAILABLE')
    }
  })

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
    if (isAutoRetry && priorTx && !priorTx.returnTo && !priorTx.consuming && priorTx.expires > Date.now() && priorTx.authorizationUrl &&
        Boolean(priorTx.container) === Boolean(isContainer)) {
      return res.json({ authorization_url: priorTx.authorizationUrl })
    }
    // 显式登录（非自动重试）保持既有安全语义：撤销当前已登录会话，防止静默换号。
    if (!isAutoRetry) {
      transactions.delete(prior)
      destroySession(cookies(req).get(sessionName))
      res.clearCookie(sessionName, cookieOptions)
    }
    const flightKey = (isAutoRetry && priorTx && !priorTx.returnTo ? prior : opaque()) + ':' + (isContainer ? 'c' : 'w')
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
      // 使用相同版本的公开静态资源。首次回调必须等浏览器实际接受 Cookie 后核验会话。
      const shell = c.playground === true && options.containerShell?.()
      if (typeof shell === 'string') return res.status(200).type('html').send(shell)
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
        if (!tx.returnTo && done?.sessionId && callerSessionId === done.sessionId && callerSession) {
          return sendShellWithSession(res, done.sessionId, done.maxExpiresAt, Boolean(tx.container))
        }
      } catch { /* fall through */ }
      return res.redirect(303, '/?auth=failed')
    }
    const reject = (path) => {
      if (txId && transactions.get(txId) === tx) transactions.delete(txId)
      return res.redirect(303, tx?.returnTo ? tx.returnTo + (path.endsWith('denied') ? '#auth=denied' : '#auth=failed') : path)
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
      if (tx.returnTo) {
        let location
        try { location = cdn.issue(done.sessionId, tx.returnTo) }
        catch { destroySession(done.sessionId); throw new Error('CDN_TICKET_UNAVAILABLE') }
        res.cookie(sessionName, done.sessionId, { ...cookieOptions, maxAge: Math.max(1000, done.maxExpiresAt - Date.now()) })
        return res.redirect(302, location)
      }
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
  // 仅预备已有会话的过期游戏凭据，与后续业务读取共用同一次续期。不延长会话。
  function prepareGameSession(req) {
    const session = sessionFor(req)
    if (c.playground && session?.gameGrant?.expires <= Date.now()) {
      void renewGameGrantFor(session)
    }
  }
  return { router, requireSession, requireOrigin, sessionFor, sessionById, resolveSession, prepareGameSession,
    destroySession, origin: c.origin }
}

const businessScopes = ['openid', 'display_profile', 'profile_bio']
const digest = value => createHash('sha256').update(value).digest('hex')

// 目标仅由服务端配置的应用路径决定。禁止认证路由、二次解码及路径规范化绕出目录。
function returnPath(value, base, origin) {
  if (typeof value !== 'string' || value.length > 2048 || !value.startsWith('/') ||
      /[\\\x00-\x1f\x7f]/.test(value)) return null
  const path = value.split(/[?#]/, 1)[0]
  if (/\/\/|%(?:2f|5c|25|0[ad])|(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path)) return null
  const url = new URL(value, origin)
  let decoded
  try { decoded = decodeURIComponent(url.pathname) } catch { return null }
  if (url.origin !== origin || /^\/auth(?:\/|$)/i.test(decoded) || /[\x00-\x1f\x7f]/.test(decoded) ||
      (base !== '/' && url.pathname !== base && !url.pathname.startsWith(base + '/'))) return null
  for (const name of ['auth', 'code', 'state', 'error', 'error_description', 'access_token', 'id_token']) {
    if (url.searchParams.has(name)) url.searchParams.delete(name)
  }
  if (url.hash.startsWith('#auth=')) url.hash = ''
  return url.pathname + url.search + url.hash
}

async function platform(origin, token, logout = false) {
  const response = await fetch(origin + (logout ? '/oidc/open-sdk/logout' : '/userinfo'), {
    method: logout ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(4000),
    headers: { authorization: 'Bearer ' + token, accept: 'application/json',
      ...(logout && { 'content-type': 'application/json' }) },
    ...(logout && { body: '{}' })
  })
  if (response.status === 401 || (logout && response.ok)) {
    await response.body?.cancel()
    return null
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error('Platform unavailable')
  }
  return response.json()
}

// 不持久化资料，也不把平台返回的其他字段透传给应用。
async function currentIdentity(origin, s) {
  const info = await platform(origin, s.token)
  if (!info || info.sub !== s.open_id || info.app_approval !== true ||
      info.hbut_verification_method !== 'school_verify' ||
      info.hbut_verified_at !== s.verification.verified_at ||
      info.hbut_approved_at !== s.verification.approved_at ||
      !Array.isArray(info.granted_scopes) || !info.granted_scopes.includes('openid')) return null
  const granted_scopes = s.scopes.filter(scope => info.granted_scopes.includes(scope))
  const profile = {}
  for (const key of ['nickname', 'avatar_url', 'bio']) {
    const value = info.profile?.[key]
    if (!granted_scopes.includes(key === 'bio' ? 'profile_bio' : 'display_profile') || typeof value !== 'string') continue
    if (key === 'avatar_url' && !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) continue
    profile[key] = value
  }
  return { open_id: s.open_id, verification: s.verification, granted_scopes,
    ...(Object.keys(profile).length ? { profile } : {}) }
}

// 同一个浏览器的事务和会话共用一个原子记录。登录成功轮换凭据，旧请求不能覆盖新账号。
function records(store, namespace) {
  const key = id => 'mhbut:' + namespace + ':' + id
  const ttl = row => Math.ceil(Math.max(row.tx?.expires ?? 0, row.session?.idle ?? 0,
    row.pendingLogout?.max ?? 0) - Date.now())
  async function read(handle) {
    if (!handle) return null
    const raw = await store.read(key(handle.id))
    if (raw === null) return null
    const row = JSON.parse(raw)
    return row.proof === digest(handle.secret) && ttl(row) > 0 ? { raw, row } : null
  }
  async function edit(handle, change) {
    for (let retry = 0; retry < 5; retry++) {
      const entry = await read(handle)
      if (!entry) return null
      const { row, raw } = entry
      if (!change(row)) return null
      const ms = ttl(row)
      const next = ms > 0 ? JSON.stringify(row) : null
      // 已重新读取并验证最新记录。值未变时无需争抢写锁或刷新存储 TTL。
      if (next === raw) return row
      if (await store.compareAndSet(key(handle.id), raw, next, Math.max(1, ms))) return row
    }
    throw new Error('Busy store')
  }
  async function create(tx) {
    const id = opaque(), secret = opaque()
    const row = { proof: digest(secret), tx }
    if (!await store.compareAndSet(key(id), null, JSON.stringify(row), ttl(row))) {
      throw new Error('Record unavailable')
    }
    return { id, secret }
  }
  return { read, edit, create }
}

/** 普通机密客户端。store 必须跨实例强一致，禁止用进程缓存代替。 */
export async function createNodeAuth(options) {
  options = { ...options }
  const c = configuration(options)
  const path = c.appPath ?? '/'
  const base = path === '/' ? path : path.replace(/\/$/, '')
  if (c.playground || path.includes('//') || !/^\/(?:[\w~-]+(?:\/[\w~-]+)*)?$/.test(base) ||
      returnPath(base, base, c.origin) !== base || typeof c.store?.read !== 'function' ||
      typeof c.store?.compareAndSet !== 'function') throw new Error('Invalid application path or store')
  const namespace = digest(JSON.stringify([c.issuer.href, c.clientId, c.origin, base]))
  const db = records(c.store, namespace)
  const name = (c.secure ? '__Host-' : '') + 'mhbut-app-' + namespace.slice(0, 20)
  const cookie = { path: '/', httpOnly: true, sameSite: 'lax', secure: c.secure }
  function handle(req) {
    const value = cookies(req).get(name)
    if (!value || !/^[\w-]{43}\.[\w-]{43}$/.test(value)) return null
    const [id, secret] = value.split('.')
    return { id, secret }
  }
  function setHandle(res, h) {
    res.cookie(name, h.id + '.' + h.secret, { ...cookie, maxAge: Math.max(c.sessionMaxTtlMs, MAX_AGE) })
  }
  // 已建立的会话只需 UserInfo；冷启动或发现服务暂时故障不能阻断本地退出。
  let provider
  const oidcClient = () => provider ??= buildProvider(options, true).catch(err => {
    provider = undefined
    throw err
  })
  const router = express.Router()
  const unavailable = res => error(res, 503, 'SERVICE_UNAVAILABLE')
  const requireOrigin = (req, res, next) => req.get('origin') === c.origin
    ? next() : error(res, 403, 'ORIGIN_REJECTED')
  router.use(noCache)
  router.post('/login', requireOrigin, express.json({ limit: '4kb' }), async (req, res) => {
    const requested = req.body?.scopes ?? []
    if (!Array.isArray(requested) || requested.some(scope => !businessScopes.includes(scope))) {
      return error(res, 400, 'INVALID_SCOPES')
    }
    const scopes = [...new Set(['openid', ...requested])]
    const target = returnPath(req.body?.return_to ?? base, base, c.origin)
    if (!target) return error(res, 400, 'INVALID_RETURN_TO')
    const auto = req.query.reuse === '1'
    if (auto && cookies(req).get(name) === 'out') return error(res, 401, 'LOGGED_OUT')
    const h = handle(req)
    const prior = (await db.read(h))?.row
    if (prior?.pendingLogout) return error(res, 409, 'LOGOUT_PENDING')
    const reusable = tx => auto && tx?.expires > Date.now() && !tx.busy &&
      tx.target === target && tx.scopes.join(' ') === scopes.join(' ')
    if (reusable(prior?.tx)) return res.json({ authorization_url: prior.tx.url })
    const tx = { target, scopes, state: oidc.randomState(), nonce: oidc.randomNonce(),
      verifier: oidc.randomPKCECodeVerifier(), expires: Date.now() + MAX_AGE }
    tx.url = await (await oidcClient()).start(tx)
    if (prior) {
      const saved = await db.edit(h, row => {
        if (row.pendingLogout || (auto && row.tx?.busy && row.tx.expires > Date.now())) return false
        // 发现服务请求或 CAS 重试期间，另一个实例可能已创建同一事务。
        if (reusable(row.tx)) return true
        row.tx = tx
        return true
      })
      if (!saved) return error(res, 409, 'LOGIN_CHANGED')
      if (saved.tx.state !== tx.state) return res.json({ authorization_url: saved.tx.url })
      setHandle(res, h)
    } else {
      setHandle(res, await db.create(tx))
    }
    return res.json({ authorization_url: tx.url })
  })

  router.get('/callback', async (req, res) => {
    const h = handle(req)
    const callback = new URL(c.redirectUri)
    callback.search = new URL(req.originalUrl, c.origin).search
    const q = callback.searchParams
    const state = q.getAll('state').length === 1 && q.get('state')
    const fail = (target = base, reason = 'failed') => {
      const url = new URL(target, c.origin)
      url.searchParams.set('auth', reason)
      return res.redirect(303, url.pathname + url.search + url.hash)
    }
    if (!state) return fail()
    const row = (await db.read(h))?.row
    const s = row?.session
    if (s?.state === state && s.idle > Date.now()) return res.redirect(303, s.target)
    if (row?.tx?.state !== state) return fail()
    const valid = !q.has('error') && q.getAll('code').length === 1 && q.get('code')
    // 先抢占再换票。其他实例重放回调不能再次消费 code 或清除 Cookie。
    const locked = await db.edit(h, current => {
      const tx = current.tx
      if (tx?.state !== state || tx.busy || tx.expires <= Date.now()) return false
      if (valid) tx.busy = true
      else delete current.tx
      return true
    })
    if (!locked) return fail()
    if (!valid) {
      const denied = q.getAll('error').length === 1 && q.get('error') === 'access_denied'
      return fail(row.tx.target, denied ? 'denied' : 'failed')
    }
    const { tx } = locked
    try {
      const { claims, token, scopes, deadline } = await (await oidcClient()).complete(callback, tx)
      const now = Date.now()
      const identity = readApproval(claims, now)
      const expires = Math.min(identity.expires, deadline)
      const max = Math.min(expires, now + c.sessionMaxTtlMs)
      const session = { ...identity, expires, state, target: tx.target, token, scopes, max,
        idle: Math.min(max, now + c.sessionIdleTtlMs) }
      if (!await currentIdentity(c.issuer.origin, session)) return fail(tx.target)
      const secret = opaque()
      if (!await db.edit(h, current => {
        if (current.tx?.state !== state || tx.expires <= Date.now() || session.idle <= Date.now()) return false
        delete current.tx
        current.proof = digest(secret)
        current.session = session
        return true
      })) return fail(tx.target)
      setHandle(res, { id: h.id, secret })
      return res.redirect(303, tx.target)
    } catch {
      return fail(tx.target)
    }
  })

  async function resolve(req, activity) {
    const h = handle(req)
    const session = (await db.read(h))?.row.session
    if (!session || session.idle <= Date.now()) return null
    const identity = await currentIdentity(c.issuer.origin, session)
    // 复核期间可能已退出、换号或过期。写回必须再次核对当前版本及期限。
    const updated = await db.edit(h, row => {
      const now = Date.now()
      if (row.session?.state !== session.state || row.session.idle <= now) return false
      if (!identity) delete row.session
      else if (activity && row.session.idle < session.max) {
        // 只把心跳和业务请求视为活动。同一秒内的并发活动合并续期，竞争失败后重读即可。
        const next = Math.min(now + c.sessionIdleTtlMs, session.max)
        if (next === session.max || next - row.session.idle >= 1000) row.session.idle = next
      }
      return true
    })
    const active = updated?.session
    if (!active || active.idle <= Date.now()) return null
    return { ...identity, authenticated: true,
      heartbeat_interval_ms: Math.min(20_000, c.heartbeatIntervalMs, Math.floor(c.sessionIdleTtlMs / 2)),
      session_expires_at: new Date(active.idle).toISOString(), idle_expires_at: new Date(active.idle).toISOString(),
      max_expires_at: new Date(active.max).toISOString() }
  }
  async function requireSession(req, res, next) {
    res.set('Cache-Control', 'no-store')
    try {
      req.campus = await resolve(req, true)
    } catch {
      return unavailable(res)
    }
    if (!req.campus) return error(res, 401, 'APP_APPROVAL_REQUIRED')
    next()
  }
  router.get('/session', async (req, res) => res.json(await resolve(req, false) ?? { authenticated: false }))
  router.post('/heartbeat', requireOrigin, requireSession, (req, res) => res.json({ ok: true, ...req.campus }))
  router.post('/logout', requireOrigin, async (req, res) => {
    const h = handle(req)
    // 先关闭本地访问。平台暂不可用时仅保留重试所需信息，不能再读取资料。
    const row = await db.edit(h, current => {
      if (current.session) {
        const { token, expires } = current.session
        current.pendingLogout = { token, max: expires }
      }
      delete current.session
      delete current.tx
      return true
    })
    if (row?.pendingLogout) {
      await platform(c.issuer.origin, row.pendingLogout.token, true)
      await db.edit(h, current => {
        delete current.pendingLogout
        return true
      })
    }
    res.cookie(name, 'out', { ...cookie, maxAge: 365 * 86400_000 })
    return res.json({ authenticated: false })
  })
  router.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') return error(res, 400, 'BAD_REQUEST')
    return unavailable(res)
  })
  return { router, requireSession, requireOrigin, origin: c.origin }
}
