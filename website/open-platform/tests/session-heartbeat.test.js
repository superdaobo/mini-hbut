import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { randomBytes } from 'node:crypto'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SignJWT, exportJWK, generateKeyPair } from 'jose'
import { createCampusAuth, createProvider } from '../src/server.js'
import { createPlayground } from '../playground/server.js'
import { listen, web, login, CLIENT, SECRET, fakeStudent, openId } from './fixtures.js'

const tick = () => new Promise(resolve => setImmediate(resolve))

async function makeAuthApp(t, fixture, options = {}, providerOverrides = {}) {
  const baseClaims = () => {
    const now = Math.floor(Date.now() / 1000)
    const stamp = new Date(now * 1000).toISOString()
    return { sub: openId, app_approval: true, hbut_verification_method: 'school_verify',
      hbut_verified_at: stamp, hbut_approved_at: stamp, iat: now, nbf: now, exp: now + 300 }
  }
  let grantSeq = 0
  const provider = {
    async start(tx) { return 'https://issuer.example/authorize?state=' + tx.state },
    async complete() {
      grantSeq += 1
      const now = Date.now()
      return {
        claims: baseClaims(),
        gameGrant: options.playground === false ? undefined : {
          token: 'grant-' + grantSeq, expires: now + 300_000, studentId: fakeStudent,
          subject: 'subject-' + grantSeq, renewHandle: options.withHandle === false ? undefined : 'handle-' + grantSeq
        }
      }
    },
    ...providerOverrides
  }
  let handler
  const server = (await import('node:http')).default.createServer((req, res) => handler(req, res))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) }))
  const publicUrl = 'http://127.0.0.1:' + server.address().port
  const auth = await createCampusAuth({
    issuer: fixture.issuer, publicUrl, clientId: CLIENT, clientSecret: SECRET,
    allowInsecureLocalhost: true, playground: true, ...options
  }, provider)
  const app = express()
  app.use('/auth', auth.router)
  app.get('/protected', auth.requireSession, (req, res) => res.json({ ok: true, token: req.campus.gameGrant?.token }))
  handler = app
  return { origin: publicUrl, auth, provider, port: Number(new URL(publicUrl).port) }
}

const fakeFixture = () => ({
  issuer: 'https://issuer.example',
  approve: u => '/auth/callback?code=c&state=' + new URL(u).searchParams.get('state')
})

test('session survives +310s via heartbeat/business touch and hides renewHandle', async t => {
  const fixture = { issuer: 'https://issuer.example' }
  const start = Date.now()
  let fakeNow = start
  t.mock.method(Date, 'now', () => fakeNow)
  const { origin, auth } = await makeAuthApp(t, fixture, { playground: false })
  const jar = new Map()
  const loginResult = await login(t, fakeFixture(), origin, jar)
  assert.equal(loginResult.done.headers.get('location'), '/')
  const first = await (await web(origin, jar, '/auth/session')).json()
  assert.equal(first.authenticated, true)
  assert.equal(Date.parse(first.max_expires_at) - start, 8 * 60 * 60 * 1000)
  assert.equal(Date.parse(first.idle_expires_at) - start, 15 * 60 * 1000)
  assert.ok(!JSON.stringify(first).includes('handle-'))

  fakeNow = start + 310_000
  const hb = await web(origin, jar, '/auth/heartbeat', { method: 'POST' })
  assert.equal(hb.status, 200)
  const body = await hb.json()
  assert.equal(body.ok, true)
  assert.equal(Date.parse(body.idle_expires_at), fakeNow + 15 * 60 * 1000)
  assert.equal(Date.parse(body.max_expires_at), start + 8 * 60 * 60 * 1000)
  assert.ok(!JSON.stringify(body).includes('renew'))

  // Origin 不精确匹配时拒绝心跳。
  assert.equal((await web(origin, jar, '/auth/heartbeat', { method: 'POST', headers: { origin: 'https://evil.example' } })).status, 403)

  // 普通业务请求在 idle 剩余小于 5 分钟时才刷新，避免写放大；绝不越过 maxExpiresAt。
  fakeNow = start + 18 * 60 * 1000 // 距上次心跳（310s）过去 12m50s，idle 剩余 2m10s < 5m 且尚未过期
  assert.equal((await web(origin, jar, '/protected')).status, 200)
  assert.equal((await auth.sessionFor({ headers: { cookie: [...jar].map(([k, v]) => k + '=' + v).join('; ') } })).idleExpiresAt, fakeNow + 15 * 60 * 1000)
})

test('idle timeout after 15m, 8h max cap, and heartbeat on expired session returns 401 + clears cookie', async t => {
  const fixture = { issuer: 'https://issuer.example' }
  let fakeNow = Date.now()
  t.mock.method(Date, 'now', () => fakeNow)
  const start = fakeNow

  // 闲置超过 15 分钟回收。
  const idleApp = await makeAuthApp(t, fixture, { playground: false })
  const jar1 = new Map()
  await login(t, fakeFixture(), idleApp.origin, jar1)
  fakeNow = start + 15 * 60 * 1000 + 1
  assert.deepEqual(await (await web(idleApp.origin, jar1, '/auth/session')).json(), { authenticated: false })
  const expiredHb = await web(idleApp.origin, jar1, '/auth/heartbeat', { method: 'POST' })
  assert.equal(expiredHb.status, 401)
  assert.ok(expiredHb.headers.getSetCookie().some(c => /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(c)))
  assert.equal((await web(idleApp.origin, jar1, '/protected')).status, 401)

  // 持续心跳也无法突破 8 小时总上限。
  fakeNow = start
  const maxApp = await makeAuthApp(t, fixture, { playground: false })
  const jar2 = new Map()
  await login(t, fakeFixture(), maxApp.origin, jar2)
  for (let elapsed = 10 * 60 * 1000; elapsed <= 7 * 60 * 60 * 1000 + 50 * 60 * 1000; elapsed += 10 * 60 * 1000) {
    fakeNow = start + elapsed
    const res = await web(maxApp.origin, jar2, '/auth/heartbeat', { method: 'POST' })
    assert.equal(res.status, 200)
    const data = await res.json()
    assert.equal(Date.parse(data.max_expires_at), start + 8 * 60 * 60 * 1000)
  }
  fakeNow = start + 8 * 60 * 60 * 1000 + 1
  assert.equal((await web(maxApp.origin, jar2, '/auth/heartbeat', { method: 'POST' })).status, 401)
  assert.equal((await (await web(maxApp.origin, jar2, '/auth/session')).json()).authenticated, false)
})

test('logout and new login destroy old session, clear game aliases and revoke renewHandle', async t => {
  const fixture = { issuer: 'https://issuer.example' }
  const revoked = []
  const app = await makeAuthApp(t, fixture, {}, {
    async revokeGameGrant(handle) { revoked.push(handle) }
  })
  const jar = new Map()
  const fakeFixture = { ...fixture, approve: u => '/auth/callback?code=c&state=' + new URL(u).searchParams.get('state') }
  await login(t, fakeFixture, app.origin, jar)
  assert.equal((await web(app.origin, jar, '/auth/logout', { method: 'POST' })).status, 200)
  await tick()
  assert.equal((await web(app.origin, jar, '/protected')).status, 401)
  assert.deepEqual(revoked, ['handle-1'])

  await login(t, fakeFixture, app.origin, jar)
  assert.equal((await web(app.origin, jar, '/protected')).status, 200)
  await web(app.origin, jar, '/auth/login', { method: 'POST' })
  await tick()
  assert.ok(revoked.includes('handle-2'))
  assert.equal((await (await web(app.origin, jar, '/auth/session')).json()).authenticated, false)
})

test('expired gameGrant renews lazily in requireSession with single-flight, and fails closed on renewal errors', async t => {
  const gamesDist = await mkdtemp(join(tmpdir(), 'minihbut-heartbeat-games-'))
  await mkdir(join(gamesDist, 'hbut_stack'))
  await writeFile(join(gamesDist, 'hbut_stack', 'index.html'), '<!doctype html><title>fixture</title>')
  const upstream = express()
  upstream.get('/api/game-platform/v1/me/wallet', (req, res) => {
    if (req.get('authorization') !== 'Bearer fresh-grant') return res.sendStatus(401)
    res.json({ success: true, wallet: { xp_total: 42 } })
  })
  const upstreamOrigin = await listen(upstream, t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  let renewCalls = 0, failRenew = false
  const authOpts = {
    issuer: 'https://issuer.example', upstreamOrigin, gamesDist, enabledGames: ['hbut_stack'],
    async renewGameGrant(session) {
      renewCalls += 1
      await new Promise(resolve => setTimeout(resolve, 20))
      if (failRenew) throw new Error('upstream down')
      return { ...session.gameGrant, token: 'fresh-grant', expires: now + 250_000 }
    }
  }
  let handler
  const server = (await import('node:http')).default.createServer((req, res) => handler(req, res))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) }))
  const publicUrl = 'http://127.0.0.1:' + server.address().port
  const fullApp = await createPlayground({ ...authOpts, publicUrl, clientId: CLIENT, clientSecret: SECRET, allowInsecureLocalhost: true }, { provider: {
    async start(tx) { return 'https://issuer.example/authorize?state=' + tx.state },
    async complete() {
      const stamp = new Date(now).toISOString()
      return { claims: { sub: openId, app_approval: true, hbut_verification_method: 'school_verify',
        hbut_verified_at: stamp, hbut_approved_at: stamp, iat: Math.floor(now / 1000), nbf: Math.floor(now / 1000), exp: Math.floor(now / 1000) + 300 },
        gameGrant: { token: 'old-grant', expires: now + 300_000, studentId: fakeStudent, subject: 'subj', renewHandle: 'rh-1' } }
    }
  } })
  handler = fullApp
  const jar = new Map()
  await login(t, fakeFixture(), publicUrl, jar)

  now += 310_000
  const entry = await fetch(publicUrl + '/?container=miniapp', {
    headers: { cookie: [...jar].map(([k, v]) => k + '=' + v).join('; '),
      'sec-fetch-site': 'none', 'sec-fetch-dest': 'document' }
  })
  assert.doesNotMatch(await entry.text(), /data-lobby-games/)
  assert.equal(renewCalls, 1)
  // 导航预备与 5 个并发业务请求只触发一次续签。
  const responses = await Promise.all(Array.from({ length: 5 }, () => web(publicUrl, jar, '/api/game-platform/v1/me/wallet')))
  assert.ok(responses.every(r => r.status === 200))
  assert.equal(renewCalls, 1)

  // 新 grant 再次过期且续签失败：返回 503（绝不透传坏票）。
  now += 300_000
  failRenew = true
  const failed = await web(publicUrl, jar, '/api/game-platform/v1/me/wallet')
  assert.equal(failed.status, 503)
})

test('default provider renewGameGrant and revokeGameGrant follow frozen S6 contract and strict verification', async t => {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true })
  const jwk = { ...(await exportJWK(publicKey)), use: 'sig', alg: 'RS256', kid: 'renew-fixture' }
  const issuerApp = express()
  issuerApp.use(express.json())
  const requests = []
  let rejectWithBadTtl = false
  issuerApp.get('/.well-known/openid-configuration', (req, res) => {
    const issuer = 'http://' + req.get('host')
    res.json({ issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
      jwks_uri: issuer + '/jwks.json', id_token_signing_alg_values_supported: ['RS256'],
      token_endpoint_auth_methods_supported: ['client_secret_post'] })
  })
  issuerApp.get('/jwks.json', (_req, res) => res.json({ keys: [jwk] }))
  issuerApp.post('/oidc/open-sdk/renew-game-grant', async (req, res) => {
    requests.push({ path: req.path, body: req.body })
    if (req.body.client_secret !== SECRET || req.body.renew_handle !== 'valid-handle') return res.sendStatus(401)
    const now = Math.floor(Date.now() / 1000)
    const token = await new SignJWT({ scope: 'game.play', client_id: CLIENT, token_use: 'game_access',
      hbut_verification_method: 'school_verify', hbut_student_id: fakeStudent })
      .setProtectedHeader({ alg: 'RS256', kid: 'renew-fixture' }).setIssuer('http://' + req.get('host'))
      .setAudience('mini-hbut-game-api').setSubject('renewed-subject').setJti(randomBytes(8).toString('hex'))
      .setIssuedAt(now).setNotBefore(now).setExpirationTime(now + (rejectWithBadTtl ? 600 : 300)).sign(privateKey)
    res.json({ game_access_token: token, token_type: 'Bearer', expires_in: 300 })
  })
  issuerApp.post('/oidc/open-sdk/revoke-game-grant', (req, res) => {
    requests.push({ path: req.path, body: req.body })
    res.json({ ok: true })
  })
  const issuer = await listen(issuerApp, t)
  const provider = await createProvider({ issuer, publicUrl: 'http://127.0.0.1:49999', clientId: CLIENT,
    clientSecret: SECRET, allowInsecureLocalhost: true, playground: true })
  const session = { gameGrant: { renewHandle: 'valid-handle' } }
  const renewed = await provider.renewGameGrant(session)
  assert.ok(renewed.token)
  assert.equal(renewed.studentId, fakeStudent)
  assert.equal(renewed.subject, 'renewed-subject')
  assert.equal(renewed.renewHandle, 'valid-handle')
  assert.equal(renewed.expires - Date.now() <= 300_000, true)
  assert.deepEqual(requests[0].body, { client_id: CLIENT, client_secret: SECRET, renew_handle: 'valid-handle' })

  rejectWithBadTtl = true
  await assert.rejects(() => provider.renewGameGrant(session))
  assert.equal(await provider.renewGameGrant({ gameGrant: {} }), null)

  await provider.revokeGameGrant('valid-handle')
  assert.equal(requests.at(-1).path, '/oidc/open-sdk/revoke-game-grant')
  assert.deepEqual(requests.at(-1).body, { client_id: CLIENT, client_secret: SECRET, renew_handle: 'valid-handle' })
})

test('miniapp container login preserves container=miniapp through OIDC callback redirect', async t => {
  const fixture = { issuer: 'https://issuer.example' }
  const { origin } = await makeAuthApp(t, fixture, { playground: false })
  const jar = new Map()
  const tx = await (await web(origin, jar, '/auth/login?container=miniapp', { method: 'POST', headers: { origin } })).json()
  const state = new URL(tx.authorization_url).searchParams.get('state')
  const cb = await web(origin, jar, '/auth/callback?code=c&state=' + encodeURIComponent(state))
  assert.equal(cb.headers.get('location'), '/?container=miniapp')
  const session = await (await web(origin, jar, '/auth/session')).json()
  assert.equal(session.authenticated, true)

  // 普通网页登录（不带 container 参数）仍保持回 '/'
  const jarWeb = new Map()
  const webLogin = await (await web(origin, jarWeb, '/auth/login', { method: 'POST', headers: { origin } })).json()
  const webState = new URL(webLogin.authorization_url).searchParams.get('state')
  const webCb = await web(origin, jarWeb, '/auth/callback?code=c&state=' + encodeURIComponent(webState))
  assert.equal(webCb.headers.get('location'), '/')
})
