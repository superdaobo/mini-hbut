import express from 'express'
import * as oidc from 'openid-client'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { createHash, randomBytes } from 'node:crypto'

const MAX_AGE = 300_000
const opaque = () => randomBytes(32).toString('base64url')
const publicId = /^oid_[0-9a-f]{64}$/
const time = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(x) ? Date.parse(x) : NaN
const validTimes = (c, now) => [c.iat, c.nbf, c.exp].every(Number.isSafeInteger) && c.iat <= now/1000 + 5 && c.nbf <= now/1000 + 5 && c.exp > c.iat && c.exp - c.iat <= 300 && c.exp * 1000 > now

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
  return { ...options, local, issuer, origin, redirectUri: origin + '/auth/callback', secure: base.protocol === 'https:' }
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
        const { payload } = await jwtVerify(tokens.game_access_token, jwks, {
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
        gameGrant = { token: tokens.game_access_token, expires: payload.exp * 1000,
          studentId: payload.hbut_student_id, subject: payload.sub }
      }
      // 不返回任何 OIDC Access/Refresh Token 给浏览器或一般社团业务。
      return { claims, gameGrant }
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
  const cookieOptions = { httpOnly: true, secure: c.secure, sameSite: 'lax', path: '/' }
  const cookiePrefix = c.secure ? '__Host-mhbut-' : 'mhbut-local-'
  const namespace = createHash('sha256').update(c.clientId).digest('hex').slice(0, 16)
  const txName = cookiePrefix + namespace + '-tx'
  const sessionName = cookiePrefix + namespace + '-session'
  const maxSessions = options.maxSessions ?? 5000
  const maxTransactions = options.maxTransactions ?? 1000
  const router = express.Router()
  router.use(noCache)

  const prune = (map) => {
    const now = Date.now()
    for (const [id, value] of map) if (value.expires <= now) map.delete(id)
  }
  const sessionFor = (req) => {
    prune(sessions)
    return sessions.get(cookies(req).get(sessionName))
  }
  const requireOrigin = (req, res, next) => req.get('origin') === c.origin
    ? next() : error(res, 403, 'ORIGIN_REJECTED')
  const requireSession = (req, res, next) => {
    const session = sessionFor(req)
    if (!session) return error(res, 401, 'APP_APPROVAL_REQUIRED')
    req.campus = session
    next()
  }

  // 只有本应用同源页面可以启动事务；state/nonce/verifier 仅保存在服务端。
  router.post('/login', requireOrigin, async (req, res) => {
    prune(transactions)
    const prior = cookies(req).get(txName)
    transactions.delete(prior)
    sessions.delete(cookies(req).get(sessionName))
    res.clearCookie(sessionName, cookieOptions)
    if (transactions.size >= maxTransactions) return error(res, 503, 'TRY_LATER')
    const tx = { state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier(),
      expires: Date.now() + MAX_AGE }
    try {
      const url = await p.start(tx)
      const id = opaque()
      transactions.set(id, tx)
      res.cookie(txName, id, { ...cookieOptions, maxAge: MAX_AGE })
      return res.json({ authorization_url: url })
    } catch {
      return error(res, 503, 'SERVICE_UNAVAILABLE')
    }
  })

  router.get('/callback', async (req, res) => {
    const txId = cookies(req).get(txName)
    const tx = transactions.get(txId)
    // Keep an in-flight exchange cancellable by concurrent logout/new login.
    if (tx?.consuming) return res.redirect(303, '/?auth=failed')
    if (tx) tx.consuming = true
    // A stale response must not clear a newer login's cookie. The old handle is
    // consumed server-side and the browser cookie expires within five minutes.
    const reject = path => { transactions.delete(txId); return res.redirect(303, path) }
    const callback = new URL(c.redirectUri)
    callback.search = new URL(req.originalUrl, c.origin).search
    const invalid = !tx || tx.expires <= Date.now() || callback.searchParams.getAll('state').length !== 1 ||
      callback.searchParams.get('state') !== tx.state
    if (invalid) return reject('/?auth=failed')
    if (callback.searchParams.has('error')) return reject('/?auth=denied')
    if (callback.searchParams.getAll('code').length !== 1 || !callback.searchParams.get('code')) {
      return reject('/?auth=failed')
    }
    try {
      const result = await p.complete(callback, tx)
      const now = Date.now()
      if (transactions.get(txId) !== tx || tx.expires <= now) return reject('/?auth=failed')
      transactions.delete(txId)
      const identity = readApproval(result.claims, now)
      if (c.playground === true && (!result.gameGrant || result.gameGrant.expires <= now)) throw new Error('No game grant')
      const expires = Math.min(identity.expires, now + MAX_AGE, result.gameGrant?.expires ?? Infinity)
      prune(sessions)
      sessions.delete(cookies(req).get(sessionName))
      if (sessions.size >= maxSessions) throw new Error('Session capacity exceeded')
      const sessionId = opaque()
      sessions.set(sessionId, { ...identity, expires, gameGrant: c.playground === true ? result.gameGrant : undefined,
        // 可由第一方游戏宿主在同一会话内持有短期票据映射。
        game: { tickets: new Map(), grants: new Map() } })
      res.cookie(sessionName, sessionId, { ...cookieOptions, maxAge: expires - now })
      return res.redirect(303, '/')
    } catch {
      return reject('/?auth=failed')
    }
  })

  router.get('/session', (req, res) => {
    const s = sessionFor(req)
    return s ? res.json({ authenticated: true, open_id: s.open_id, verification: s.verification,
      session_expires_at: new Date(s.expires).toISOString() }) : res.json({ authenticated: false })
  })
  router.post('/logout', requireOrigin, (req, res) => {
    sessions.delete(cookies(req).get(sessionName))
    transactions.delete(cookies(req).get(txName))
    res.clearCookie(sessionName, cookieOptions).clearCookie(txName, cookieOptions)
    return res.json({ authenticated: false })
  })
  // 认证中间件：只给服务端业务；绝不将 req.campus 整体 JSON 化。
  return { router, requireSession, requireOrigin, sessionFor, origin: c.origin }
}
