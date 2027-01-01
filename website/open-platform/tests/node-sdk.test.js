import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import express from 'express'
import { createMiniHbutClient } from '../src/browser.js'
import { createNodeAuth } from '../src/server.js'
import { createHandler } from '../examples/node/function.js'
import { start } from '../examples/node/server.js'
import { bindApp, fixtureIssuer, listen, openId, secondOpenId, SECRET, web } from './fixtures.js'

const post = (body = {}) => ({ method: 'POST', body })
const target = '/club/join?from=home#form'
const avatar = 'data:image/jpeg;base64,/9j/2Q=='
const body = { scopes: ['display_profile', 'profile_bio'], return_to: target }
const json = async response => (await response).json()

// 合成 Redis REST 契约，模拟单主 CAS 和过期，不访问任何外部服务。
async function fixture(t, overrides = {}) {
  const state = { issued: 0, checks: 0, ended: 0, writes: 0, attempts: 0, tokens: new Map(), rows: new Map() }
  const redis = express()
  redis.use(express.json())
  redis.post('/', async (req, res) => {
    if (state.storageDown || req.get('authorization') !== 'Bearer fixture') return res.sendStatus(503)
    const [op, arg, count, key, before, after, ttl] = req.body
    if (op === 'EVAL') {
      state.attempts++
      if (state.jitter) await new Promise(resolve => setTimeout(resolve, 1 + state.attempts % 2))
    }
    const index = op === 'GET' ? arg : key
    const row = state.rows.get(index)
    const raw = row?.expires > Date.now() ? row.value : null
    if (op === 'GET') return res.json({ result: raw })
    assert.equal(op, 'EVAL')
    assert.match(arg, /redis.call\('SET'/)
    assert.equal(count, 1)
    assert.ok(+ttl > 0)
    if ((raw ?? '') !== before) return res.json({ result: 0 })
    state.writes++
    if (after) state.rows.set(key, { value: after, expires: Date.now() + Number(ttl) })
    else state.rows.delete(key)
    return res.json({ result: 1 })
  })
  const f = await fixtureIssuer(t, {
    issueAccess(tx, id) {
      state.issued++
      const token = randomUUID()
      const claims = JSON.parse(Buffer.from(id.split('.')[1], 'base64url'))
      state.tokens.set(token, { ...claims, granted_scopes: ['openid', 'display_profile'],
        profile: { nickname: '合成', avatar_url: avatar, bio: 'hidden', private: 'hidden' } })
      return { access_token: token, scope: tx.scope, expires_in: state.ttl ?? 300 }
    }
  })
  f.issuerApp.get('/userinfo', async (req, res) => {
    state.checks++
    const info = state.tokens.get(req.get('authorization')?.slice(7))
    if (state.pause) await state.pause()
    if (state.status) return res.sendStatus(state.status)
    if (!info) return res.sendStatus(401)
    res.json({ ...info, ...state.extra })
  })
  f.issuerApp.post('/oidc/open-sdk/logout', express.json(), (req, res) => {
    assert.deepEqual(req.body, {})
    if (state.logoutDown) return res.sendStatus(503)
    if (!state.tokens.delete(req.get('authorization')?.slice(7))) return res.sendStatus(401)
    state.ended++
    res.json({ ok: true })
  })
  let route
  const app = express()
  if (process.argv[2] === '--browser' && process.argv[3]) {
    app.get('/club/sdk.js', (_req, res) => res.sendFile(resolve(process.argv[3])))
  }
  app.use((req, res) => route(req, res))
  const origin = await listen(app, t)
  const env = { MINI_HBUT_DEV_LOOPBACK: '1', MINI_HBUT_OIDC_ISSUER: f.issuer, PUBLIC_URL: origin,
    MINI_HBUT_CLIENT_ID: 'club-a', MINI_HBUT_CLIENT_SECRET: SECRET, REDIS_REST_URL: await listen(redis, t),
    REDIS_REST_TOKEN: 'fixture', PORT: '0', ...overrides }
  const cold = (opts = {}) => {
    route = (req, res) => createHandler({ ...env, ...opts })(req, res)
  }
  cold()
  const jar = new Map()
  const send = (path, opts, client = jar) => web(origin, client, path, opts)
  const begin = async (params = body, query = '') => {
    const launch = await send('/auth/login' + query, post(params))
    assert.equal(launch.status, 200)
    return (await launch.json()).authorization_url
  }
  const login = async (claims = {}, params = body) => send(f.approve(await begin(params), claims))
  return { ...f, origin, env, state, jar, cold, send, begin, login }
}

test('云函数冷启动、跨实例并发回调、复用、资料最小化、换号和登出', async t => {
  const { state, jar, send, cold, approve, begin, login } = await fixture(t)
  const url = await begin()
  const auth = new URL(url)
  assert.equal(auth.pathname, '/authorize')
  assert.equal(auth.searchParams.get('scope'), 'openid display_profile profile_bio')
  assert.equal(auth.searchParams.has('client_secret'), false)
  cold()
  assert.equal(await begin(body, '?reuse=1'), url)
  const cb = approve(url)
  const a = new Map(jar), b = new Map(jar)
  const first = send(cb, {}, a)
  cold()
  const both = await Promise.all([first, send(cb, {}, b)])
  const winner = both.findIndex(res => res.headers.get('location') === target)
  assert.notEqual(winner, -1)
  assert.equal(both[1 - winner].headers.has('set-cookie'), false)
  assert.equal(state.issued, 1)
  const success = both[winner]
  assert.equal(success.status, 303)
  assert.match(success.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/i)
  for (const [k, v] of [a, b][winner]) jar.set(k, v)
  assert.equal((await send(cb)).headers.get('location'), target)
  assert.equal(state.issued, 1)
  cold()
  const session = await json(send('/auth/session'))
  assert.equal(session.open_id, openId)
  assert.deepEqual(session.granted_scopes, ['openid', 'display_profile'])
  assert.deepEqual(session.profile, { nickname: '合成', avatar_url: avatar })
  assert.doesNotMatch(JSON.stringify(session), /token|secret|hidden|nonce|game|student/i)
  const old = new Map(jar)
  assert.equal((await login({ sub: secondOpenId }, { scopes: [] })).headers.get('location'), '/club')
  assert.deepEqual(await json(send('/api/me')), { open_id: secondOpenId, granted_scopes: ['openid'] })
  assert.equal((await send('/api/me', {}, old)).status, 401)
  await send(cb)
  assert.equal((await json(send('/auth/session'))).open_id, secondOpenId)
  const loggedIn = new Map(jar)
  assert.equal((await send('/auth/logout', post())).status, 200)
  cold()
  assert.equal(state.ended, 1)
  assert.equal((await send('/api/me', {}, loggedIn)).status, 401)
  assert.equal((await send('/auth/login?reuse=1', post())).status, 401)
  assert.equal((await login()).status, 303)
  assert.equal((await json(send('/auth/session'))).open_id, openId)
})

test('常驻服务重启后恢复回调和本人会话，退出后不能恢复', async t => {
  const { env, approve, origin } = await fixture(t)
  const jar = new Map()
  async function run(fn) {
    const server = await start(env)
    try {
      if (!server.listening) await once(server, 'listening')
      const host = 'http://127.0.0.1:' + server.address().port
      await fn((path, opts) => web(host, jar, path, { ...opts, headers: { origin } }))
    } finally {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
    }
  }
  let callback
  await run(async send => {
    for (const path of ['/club/join', '/club/sdk.js', '/club/client.js']) {
      const response = await send(path)
      assert.equal(response.status, 200)
      assert.ok(!(await response.text()).includes(SECRET))
    }
    callback = approve((await json(send('/auth/login', post(body)))).authorization_url)
  })
  await run(async send => assert.equal((await send(callback)).headers.get('location'), target))
  await run(async send => {
    assert.equal((await json(send('/api/me'))).open_id, openId)
    assert.equal((await send('/auth/logout', post())).status, 200)
  })
  await run(async send => assert.deepEqual(await json(send('/auth/session')), { authenticated: false }))
})

test('同源和应用路径限制，拒绝越界跳转，拒绝/异常回调保留已有身份', async t => {
  const { send, begin, login, approve } = await fixture(t)
  for (const route of ['login', 'logout', 'heartbeat']) {
    assert.equal((await send('/auth/' + route, { ...post(), headers: { origin: 'https://other.invalid' } })).status, 403)
  }
  for (const path of ['//host', '/clubs', '/club/../admin', '/club/%2e./x', '/club/%252f', '/club/%5c',
    '/club//host', '/club/\\host', '/auth/callback', 'https://example.invalid', '/club/%00', 1]) {
    assert.equal((await send('/auth/login', post({ return_to: path }))).status, 400)
  }
  assert.equal((await send('/auth/login', post({ scopes: ['game.play'] }))).status, 400)
  const clean = await login({}, { return_to: '/club/join?code=z&from=home&state=w#form' })
  assert.equal(clean.headers.get('location'), target)
  const cb = approve(await begin())
  assert.match((await send(cb + '&state=wrong')).headers.get('location'), /auth=failed/)
  const denied = await send(cb + '&error=access_denied')
  assert.equal(denied.headers.get('location'), '/club/join?from=home&auth=denied#form')
  for (const bad of [{ badNonce: true }, { badSignature: true }, { approved: false }, { rawSub: true }]) {
    assert.match((await login(bad)).headers.get('location'), /auth=failed/)
  }
  assert.equal((await json(send('/api/me'))).open_id, openId)
})

test('根路径应用拒绝认证回跳、编码空字符和超长路径，记录浏览器是否提前拦截', async t => {
  const issuer = await fixtureIssuer(t)
  const store = { read: assert.fail, compareAndSet: assert.fail }
  const origin = await bindApp(t, issuer, { clientId: 'root-test', store }, async options => {
    const auth = await createNodeAuth(options)
    return express().use('/auth', auth.router)
  })
  const jar = new Map()
  let forwarded = 0
  const client = createMiniHbutClient({
    navigate: assert.fail,
    fetcher(path, opts) {
      forwarded++
      return web(origin, jar, path, opts)
    }
  })
  t.after(() => client.destroy())
  for (const returnTo of ['/auth/callback', '/%00', '/' + 'x'.repeat(2048)]) {
    const result = await web(origin, jar, '/auth/login', post({ return_to: returnTo }))
    assert.equal(result.status, 400)
    assert.equal((await result.json()).error, 'INVALID_RETURN_TO')
    await assert.rejects(client.login({ returnTo }), { code: 'INVALID_RETURN_TO' })
  }
  t.diagnostic('三种非法路径中浏览器转发给服务端的数量 ' + forwarded)
})

test('并发十次业务复核不争写，触顶后不再写入', async t => {
  for (const idle of ['10000', '900000']) {
    const { state, send, login } = await fixture(t, { BFF_SESSION_IDLE_TTL_MS: idle })
    await login()
    const { attempts, checks } = state
    state.jitter = true
    const responses = await Promise.all(Array.from({ length: 10 }, () => send('/api/me')))
    t.diagnostic('idle=' + idle + ' 503=' + responses.filter(r => r.status === 503).length +
      ' CAS=' + (state.attempts - attempts))
    assert.deepEqual(responses.map(r => r.status), Array(10).fill(200))
    assert.equal(state.checks - checks, 10)
    if (idle === '900000') assert.equal(state.attempts, attempts)
  }
})

test('被动读取不续期，业务活动能续期，同一批活动只更新一次', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { state, send, login } = await fixture(t, { BFF_SESSION_IDLE_TTL_MS: '10000' })
  await login()
  const snapshot = () => json(send('/auth/session'))
  const initial = await snapshot()
  const { writes } = state
  t.mock.timers.tick(6000)
  assert.equal((await snapshot()).idle_expires_at, initial.idle_expires_at)
  assert.equal(state.writes, writes)
  state.jitter = true
  const requests = await Promise.all(Array.from({ length: 10 }, () => send('/api/me')))
  assert.ok(requests.every(r => r.status === 200))
  assert.equal(state.writes - writes, 1)
  const refreshed = await snapshot()
  assert.ok(Date.parse(refreshed.idle_expires_at) > Date.parse(initial.idle_expires_at))
  t.mock.timers.tick(9000)
  assert.equal((await snapshot()).idle_expires_at, refreshed.idle_expires_at)
  t.mock.timers.tick(1001)
  assert.deepEqual(await snapshot(), { authenticated: false })
})

test('已有句柄并发自动登录只创建一个事务，reuse=0 为手动登录', async t => {
  const { state, begin, login, send, approve } = await fixture(t)
  await login()
  const { writes } = state
  state.jitter = true
  const [first, second] = await Promise.all([begin(body, '?reuse=1'), begin(body, '?reuse=1')])
  assert.ok(first === second, '自动登录地址应一致')
  assert.equal(state.writes - writes, 1)
  assert.equal((await send(approve(first))).headers.get('location'), target)
  await send('/auth/logout', post())
  assert.equal((await send('/auth/login?reuse=1', post(body))).status, 401)
  assert.equal((await send('/auth/login?reuse=0', post(body))).status, 200)
})

test('仅 access_denied 表示拒绝授权，服务端异常返回 failed', async t => {
  const { begin, send } = await fixture(t)
  for (const [reason, result] of [['server_error', 'failed'], ['access_denied', 'denied'],
    ['access_denied&error=server_error', 'failed']]) {
    const state = new URL(await begin()).searchParams.get('state')
    const response = await send('/auth/callback?state=' + state + '&error=' + reason)
    assert.equal(response.headers.get('location'), '/club/join?from=home&auth=' + result + '#form')
  }
})

test('普通应用下发的心跳周期预留复核和重试时间', async t => {
  const { login, send } = await fixture(t)
  await login()
  const session = await json(send('/auth/session'))
  assert.ok(session.heartbeat_interval_ms > 0 && session.heartbeat_interval_ms <= 20000)
})

test('无通知时逐请求复核，平台和存储故障拒绝访问，401 永久失效', async t => {
  const { state, send, login, cold } = await fixture(t)
  await login()
  const before = state.checks
  await send('/auth/session')
  await send('/api/me')
  await send('/auth/heartbeat', post())
  assert.equal(state.checks - before, 3)
  state.extra = { granted_scopes: ['openid'] }
  assert.equal((await json(send('/auth/session'))).profile, undefined)
  state.status = 503
  for (const path of ['/api/me', '/auth/session', '/auth/heartbeat']) {
    assert.equal((await send(path, path.endsWith('heartbeat') ? post() : {})).status, 503)
  }
  state.status = 0
  state.storageDown = true
  assert.equal((await send('/api/me')).status, 503)
  state.storageDown = false
  assert.equal((await send('/api/me')).status, 200)
  state.status = 401
  assert.equal((await send('/auth/heartbeat', post())).status, 401)
  state.status = 0
  cold()
  assert.deepEqual(await json(send('/auth/session')), { authenticated: false })
  await login()
  state.extra = { sub: secondOpenId }
  assert.equal((await send('/api/me')).status, 401)
})

test('退出优先于在途复核和授权，平台注销失败可重试', async t => {
  const { state, send, begin, login, approve } = await fixture(t)
  await login()
  const cb = approve(await begin())
  const entered = Promise.withResolvers(), release = Promise.withResolvers()
  state.pause = () => { entered.resolve(); return release.promise }
  const pending = send('/api/me')
  await entered.promise
  state.logoutDown = true
  assert.equal((await send('/auth/logout', post())).status, 503)
  release.resolve()
  assert.equal((await pending).status, 401)
  assert.match((await send(cb)).headers.get('location'), /auth=failed/)
  assert.equal((await send('/auth/login?reuse=1', post())).status, 409)
  assert.equal((await send('/api/me')).status, 401)
  state.logoutDown = false
  assert.equal((await send('/auth/logout', post())).status, 200)
  assert.equal(state.ended, 1)
})

test('不同应用共用同一存储和浏览器时，身份和退出互不影响', async t => {
  const { cold, login, send } = await fixture(t)
  await login()
  cold({ MINI_HBUT_CLIENT_ID: 'club-b' })
  assert.equal((await send('/api/me')).status, 401)
  await login({ sub: secondOpenId })
  assert.equal((await json(send('/api/me'))).open_id, secondOpenId)
  await send('/auth/logout', post())
  cold()
  assert.equal((await json(send('/api/me'))).open_id, openId)
})

test('换票中退出不能恢复旧会话，过期事务不能发起换票', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { state, send, begin, approve } = await fixture(t)
  const stale = approve(await begin())
  t.mock.timers.tick(300001)
  assert.match((await send(stale)).headers.get('location'), /auth=failed/)
  assert.equal(state.issued, 0)
  const entered = Promise.withResolvers(), release = Promise.withResolvers()
  state.pause = () => { entered.resolve(); return release.promise }
  const cb = approve(await begin())
  const pending = send(cb)
  await entered.promise
  assert.equal((await send('/auth/logout', post())).status, 200)
  release.resolve()
  const result = await pending
  assert.match(result.headers.get('location'), /auth=failed/)
  assert.equal(result.headers.has('set-cookie'), false)
  assert.deepEqual(await json(send('/auth/session')), { authenticated: false })
})

test('会话、心跳和业务接口只保留 JPEG Data URL 头像，不影响其他已授权字段', async t => {
  const { state, send, login } = await fixture(t)
  await login()
  const fields = { nickname: '合成', bio: '简介' }
  for (const avatar_url of [avatar, 'https://example.invalid/avatar.jpg', 'data:image/png;base64,AAAA',
    'data:image/svg+xml;base64,AAAA', 'data:image/jpeg;base64,', avatar + '#extra', null]) {
    state.extra = { granted_scopes: body.scopes.concat('openid'), profile: { ...fields, avatar_url } }
    const expected = avatar_url === avatar ? { ...fields, avatar_url } : fields
    for (const path of ['/auth/session', '/auth/heartbeat', '/api/me']) {
      const response = await send(path, path === '/auth/heartbeat' ? post() : {})
      assert.equal(response.status, 200)
      assert.deepEqual((await response.json()).profile, expected)
    }
  }
})

test('仅透传已授权字段，缺少授权或核验资料时关闭访问', async t => {
  const { state, send, login } = await fixture(t)
  state.extra = { granted_scopes: ['openid', 'profile_bio', 'other'] }
  await login()
  const me = await json(send('/api/me'))
  assert.deepEqual(me.profile, { bio: 'hidden' })
  assert.deepEqual(me.granted_scopes, ['openid', 'profile_bio'])
  for (const bad of [{ granted_scopes: null }, { app_approval: false }, { hbut_approved_at: null }]) {
    state.extra = bad
    assert.match((await login()).headers.get('location'), /auth=failed/)
    assert.equal((await send('/api/me')).status, 401)
  }
})

test('空闲、心跳、绝对上限、平台短令牌到期与重新授权', async t => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const { state, send, login, begin, approve } = await fixture(t, {
    BFF_SESSION_IDLE_TTL_MS: '10000', BFF_SESSION_MAX_TTL_MS: '60000'
  })
  await login()
  const beat = () => send('/auth/heartbeat', post())
  t.mock.timers.tick(10001)
  assert.equal((await beat()).status, 401)
  await login()
  for (let i = 0; i < 6; i++) {
    t.mock.timers.tick(9000)
    assert.equal((await beat()).status, 200)
  }
  t.mock.timers.tick(6001)
  assert.equal((await beat()).status, 401)
  state.ttl = 4
  const cb = approve(await begin(body, '?reuse=1'))
  assert.equal((await send(cb)).headers.get('location'), target)
  t.mock.timers.tick(4001)
  assert.equal((await beat()).status, 401)
  state.ttl = 301
  assert.match((await login()).headers.get('location'), /auth=failed/)
})

// 与浏览器候选包联调时可显式指定其单文件入口，仅读取，不改工作树。
if (process.argv[2] === '--browser') test('真实浏览器登录、恢复、重登及无通知撤权', { timeout: 55000 }, async t => {
  const { chromium } = await import('playwright-core')
  const { origin, issuer, issuerApp, approve, state } = await fixture(t)
  issuerApp.get('/authorize', (req, res) => res.redirect(303, origin + approve(issuer + req.originalUrl)))
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.route('**/*', route => [origin, issuer].includes(new URL(route.request().url()).origin)
    ? route.continue() : route.abort())
  page.setDefaultTimeout(5000)
  await page.goto(origin + target)
  const wait = text => page.getByText(text, { exact: true }).waitFor()
  await wait('尚未登录')
  await page.click('#login')
  await wait('已登录 · 合成')
  assert.equal(page.url(), origin + target)
  await page.reload()
  await wait('已登录 · 合成')
  assert.equal(state.issued, 1)
  assert.equal(await page.evaluate(() => document.cookie), '')
  await page.click('#logout')
  await wait('已退出')
  await page.reload()
  await wait('尚未登录')
  assert.equal(state.ended, 1)
  await page.click('#login')
  await wait('已登录 · 合成')
  assert.equal(state.issued, 2)
  // 通过前台可见事件提前触发一次心跳，验证短暂故障后定时器仍能自行恢复。
  state.status = 503
  const heartbeat = () => page.waitForResponse(r => r.url() === origin + '/auth/heartbeat', { timeout: 25000 })
  const unavailable = heartbeat()
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  assert.equal((await unavailable).status(), 503)
  state.status = 0
  await page.waitForLoadState()
  assert.equal(await page.locator('[role=status]').textContent(), '已登录 · 合成')
  assert.equal((await heartbeat()).status(), 200)
  await wait('已登录 · 合成')
  // 模拟撤回，无推送、无手动刷新，等待真实前台心跳。
  const revoked = Date.now()
  state.status = 401
  await page.getByText('请重新登录', { exact: true }).waitFor({ timeout: 25000 })
  const elapsed = Date.now() - revoked
  assert.ok(elapsed < 60000)
  t.diagnostic('无通知撤权至前台失效 ' + elapsed + ' ms')
})
