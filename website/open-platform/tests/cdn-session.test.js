import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { chromium } from 'playwright-core'
import { fixtureIssuer, bindApp, web, listen, canonical, fakeStudent, login, secondOpenId } from './fixtures.js'
import { createPlayground } from '../playground/server.js'
import { CDN_ORIGIN, createCdnSessions } from '../playground/cdn-session.js'

const api = '/api/game-platform/v1'
const session = '/api/web-session'
const key = 'fixture_idempotency_001'
async function setup(t, options = {}) {
  const issuer = await fixtureIssuer(t), seen = []
  const cdnApp = express()
  cdnApp.get('/playground/', (_q, r) => r.type('html').send('<!doctype html><title>Local CDN fixture</title>'))
  const cdn = await listen(cdnApp, t)
  const upstream = express()
  upstream.use(express.json())
  const projection = { dual: false, filtered: false }
  upstream.get(api + '/meta', (_q,r) => r.json({ success: true, features: { legacy_dual_write: projection.dual },
    capabilities: { classic_projection_filtered_by_game: projection.filtered } }))
  let sequence = 0
  upstream.use((q, _r, next) => {
    seen.push({ path: q.path, url: q.originalUrl, token: q.get('authorization'), alias: q.get('x-game-session-alias'), cookie: q.get('cookie') })
    next()
  })
  upstream.get(api + '/me/wallet/ledger', (q, r) => {
    const token = q.get('authorization')?.slice(7)
    if (!issuer.grants.includes(token)) return r.sendStatus(401)
    r.json({ items: [{ amount: 32, student_id: fakeStudent, nested: { game_renew_handle: 'private-handle',
      sub: canonical, note: 'actor=' + canonical, tokenCopy: token } }] })
  })
  upstream.get(api + '/leaderboards', (q, r) => r.json({
    success: true, board: q.query.board || 'global_xp', scope_applied: q.query.scope || 'school',
    entries: [{ rank: 1, player_ref: 'ref-v2-1', player_name: '跑酷玩家', score: 320, student_id: fakeStudent, is_self: true }],
    next_cursor: null
  }))
  upstream.post(api + '/tickets', (_q, r) => r.json({ ticket: 'gpt_real_ticket_' + ++sequence, expires_at: new Date(Date.now() + 60_000).toISOString() }))
  upstream.post(api + '/sessions', (_q, r) => r.status(201).json({ session_id: 'synthetic-sid-' + ++sequence,
    session_token: 'gs_real_play_bearer_' + sequence, expires_at: new Date(Date.now() + 120_000).toISOString() }))
  upstream.post(api + '/runs', (q, r) => r.json({ run: { run_id: q.body.run_id, status: 'CREATED' } }))
  upstream.post(api + '/runs/:id/finish', (q,r) => r.json({ success: true, run: { run_id: q.params.id, status: 'SETTLED' } }))
  upstream.get(api + '/runs/:id', (q, r) => r.json({ run: { run_id: q.params.id, status: 'CREATED' } }))
  const upstreamOrigin = await listen(upstream, t)
  const origin = await bindApp(t, issuer, {}, c => createPlayground({ ...c, upstreamOrigin, apiOnly: true, cdnDevOrigin: cdn, ...options }))
  const target = cdn + '/playground/'
  const start = (jar, url = target) => web(origin, jar, '/auth/start?return_to=' + encodeURIComponent(url))
  async function approve(jar = new Map(), changes = {}, url = target) {
    const begin = await start(jar, url)
    assert.equal(begin.status, 302)
    const callback = issuer.approve(begin.headers.get('location'), changes)
    const result = await web(origin, jar, callback)
    return { result, callback, jar, ticket: new URL(result.headers.get('location'), origin).hash.slice('#auth_ticket='.length) }
  }
  function call(path, { method = 'GET', src = cdn, token, body, more = {} } = {}) {
    return fetch(origin + path, { method, redirect: 'manual', headers: { ...(src ? { Origin: src } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...more },
      body: body ? JSON.stringify(body) : undefined })
  }
  const exchange = (ticket, src = cdn) => call(session + '/exchange', { method: 'POST', body: { login_ticket: ticket }, src })
  const authorized = async jar => {
    const { ticket } = await approve(jar)
    const response = await exchange(ticket)
    assert.equal(response.status, 200)
    return response.json()
  }
  return { issuer, origin, cdn, target, start, approve, call, exchange, authorized, seen, projection }
}

test('new-game launch and settlement fail closed without classic projection isolation; old games and guarded upstreams remain usable', async t => {
  const f = await setup(t), { access_token: token } = await f.authorized(), id = 'hbut_fox_trap'
  const launch = which => f.call(api+'/launch/'+which,{method:'POST',token})
  f.projection.dual = true
  const denied = await launch(id)
  assert.equal(denied.status,503); assert.equal((await denied.json()).error.code,'CLASSIC_PROJECTION_UNCONFIRMED')
  assert.equal(f.seen.filter(q=>q.path.endsWith('/tickets')).length,0)
  assert.equal((await launch('hbut_stack')).status,200)
  f.projection.dual = false
  const {ticket} = await (await launch(id)).json()
  const g = await (await f.call(api+'/sessions',{method:'POST',token,more:{'Idempotency-Key':key},body:{game_id:id,ticket}})).json()
  const more = {'X-Game-Session-Alias':g.session_token,'Idempotency-Key':key}, run='fixture-projection-0001'
  const body={game_id:id,session_id:g.session_id,run_id:run},post = path => f.call(api+path,{method:'POST',token,more,body})
  assert.equal((await post('/runs')).status,200)
  f.projection.dual = true
  assert.equal((await post('/runs/'+run+'/finish')).status,503)
  assert.equal(f.seen.filter(q=>q.path.endsWith('/finish')).length,0)
  f.projection.filtered = true
  assert.equal((await post('/runs/'+run+'/finish')).status,200)
  assert.equal(f.seen.filter(q=>q.path.endsWith('/finish')).length,1)
})

test('only the exact canonical CDN or configured loopback /playground/ can start; denial issues no ticket', async t => {
  const f = await setup(t)
  const jar = new Map()
  for (const url of [CDN_ORIGIN, CDN_ORIGIN + '/foo', CDN_ORIGIN + '/playground/?x=1', CDN_ORIGIN + '/playground/#x',
    'http://hbut.6661111.xyz/playground/', 'https://example.invalid/playground/', 'https://hbut.6661111.xyz:443/playground/',
    'https://name@hbut.6661111.xyz/playground/', 'http://localhost:1/playground/']) {
    const r = await f.start(jar, url)
    assert.equal(r.status, 400)
    assert.equal(r.headers.get('location'), null)
    assert.equal((await r.json()).error, 'INVALID_RETURN_TO')
  }
  assert.equal((await web(f.origin, jar, '/auth/start?return_to=' + encodeURIComponent(f.target) + '&return_to=' + encodeURIComponent(f.target))).status, 400)
  assert.equal((await f.start(jar, CDN_ORIGIN + '/playground/')).status, 302)
  const denied = await f.approve(jar, { approved: false })
  assert.equal(denied.result.headers.get('location'), f.target + '#auth=failed')
  const begin = await f.start(jar)
  const state = new URL(begin.headers.get('location')).searchParams.get('state')
  const canceled = await web(f.origin, jar, '/auth/callback?error=access_denied&state=' + state)
  assert.equal(canceled.headers.get('location'), f.target + '#auth=denied')
  assert.throws(() => createCdnSessions({ allowInsecureLocalhost: false, cdnDevOrigin: f.cdn }))
})

test('approved callback binds target in server transaction; 60s expiry; parallel exchanges consume once', async t => {
  const f = await setup(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const jar = new Map(), begin = await f.start(jar)
  const cb = f.issuer.approve(begin.headers.get('location'))
  const r = await web(f.origin, jar, cb + '&return_to=' + encodeURIComponent(CDN_ORIGIN + '/playground/'))
  assert.equal(r.status, 302)
  const u = new URL(r.headers.get('location'))
  assert.equal(u.origin + u.pathname, f.target)
  assert.match(u.hash, /^#auth_ticket=plt_[\w-]{43}$/)
  assert.equal(u.search, '')
  assert.equal(r.headers.get('cache-control'), 'no-store')
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer')
  const ticket = u.hash.split('=')[1]
  assert.equal((await f.exchange(ticket, CDN_ORIGIN)).status, 400)
  const pair = await Promise.all([f.exchange(ticket), f.exchange(ticket)])
  assert.deepEqual(pair.map(x => x.status).sort(), [200, 400])
  assert.equal((await pair.find(x => x.status === 400).json()).error, 'INVALID_LOGIN_TICKET')
  const result = await pair.find(x => x.status === 200).json()
  assert.deepEqual(Object.keys(result).sort(), ['access_token', 'expires_at', 'heartbeat_after_s', 'idle_expires_at', 'token_type'])
  assert.match(result.access_token, /^wbs_[\w-]{43}$/)
  assert.equal(result.token_type, 'Bearer')
  assert.ok(Date.parse(result.expires_at) <= now + 300_000, 'non-renewable fixture grant limits the web session')
  assert.equal(result.heartbeat_after_s, 60)
  const expires = await f.approve()
  now += 60_000
  assert.equal((await f.exchange(expires.ticket)).status, 400)
})

test('credentialless CORS preflight/errors are origin-specific; no cookie fallback or private upstream fields', async t => {
  const f = await setup(t), jar = new Map(), { access_token: token } = await f.authorized(jar)
  for (const src of ['https://other.invalid', 'null', '']) {
    const r = await f.call(api + '/me/wallet/ledger', { token, src })
    assert.equal(r.status, 403); assert.equal(r.headers.get('access-control-allow-origin'), null)
  }
  const preflight = await f.call(api + '/runs', { method: 'OPTIONS', more: {
    'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, content-type, x-game-session-alias, idempotency-key' } })
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('access-control-allow-origin'), f.cdn)
  assert.match(preflight.headers.get('vary'), /Origin/)
  assert.equal(preflight.headers.get('access-control-allow-credentials'), null)
  assert.equal((await f.call(session + '/exchange', { method: 'OPTIONS', more: { 'Access-Control-Request-Method': 'PUT' } })).status, 403)
  const missing = await f.call(api + '/me/wallet/ledger')
  assert.equal(missing.status, 401); assert.equal(missing.headers.get('access-control-allow-origin'), f.cdn)
  assert.equal((await f.call(api + '/me/wallet/ledger', { token, src: CDN_ORIGIN })).status, 401)
  const cookie = [...jar].map(([k, v]) => k + '=' + v).join('; ')
  assert.equal((await f.call(api + '/me/wallet/ledger', { more: { Cookie: cookie } })).status, 403)
  const good = await f.call(api + '/me/wallet/ledger?student_id=not-forwarded&limit=3', { token })
  assert.equal(good.status, 200); assert.equal(good.headers.getSetCookie().length, 0)
  const data = await good.json(), serialized = JSON.stringify(data)
  assert.equal(data.items[0].amount, 32)
  for (const secret of [canonical, fakeStudent, 'private-handle', f.issuer.grants[0], token, 'student_id']) {
    assert.equal(serialized.includes(secret), false)
  }
  assert.match(f.seen.at(-1).url, /limit=3$/)
  assert.equal(f.seen.at(-1).url.includes('student_id'), false)
  assert.equal(f.seen.at(-1).token, 'Bearer ' + f.issuer.grants[0])
  assert.equal(f.seen.at(-1).cookie, undefined)
  assert.equal((await web(f.origin, jar, api + '/me/wallet/ledger')).status, 200, 'legacy first-party cookie')
})

test('rotation, explicit logout, replacement approval and late old handles do not revive an old account', async t => {
  const f = await setup(t), jar = new Map(), first = await f.authorized(jar)
  const heartbeat = await f.call(session + '/heartbeat', { token: first.access_token, method: 'POST', body: {} })
  assert.equal(heartbeat.status, 200)
  const next = await heartbeat.json()
  assert.notEqual(next.access_token, first.access_token); assert.equal(next.expires_at, first.expires_at)
  assert.equal((await f.call(api + '/catalog', { token: first.access_token })).status, 401)
  assert.equal((await f.call(api + '/catalog', { token: next.access_token })).status, 200)
  await login(t, f.issuer, f.origin, jar, { sub: secondOpenId })
  assert.equal((await f.call(api + '/catalog', { token: next.access_token })).status, 401)
  const fresh = await f.authorized(jar)
  assert.equal((await f.call(session + '/logout', { method: 'POST', token: fresh.access_token })).status, 204)
  assert.equal((await f.call(api + '/catalog', { token: fresh.access_token })).status, 401)
  assert.deepEqual(await (await web(f.origin, jar, '/auth/session')).json(), { authenticated: false })
})

test('a web bearer and the separate per-game alias bind run ownership; 12-game catalog and board routing', async t => {
  const f = await setup(t), { access_token: token } = await f.authorized()
  const games = (await (await f.call(api + '/catalog', { token })).json()).games
  assert.equal(games.length, 12)
  assert.ok(games.some(g => g.id === 'hbut_2048')); assert.ok(!games.some(g => ['hbut_monopoly', 'hugongda_escape'].includes(g.id)))
  assert.equal(games.find(g => g.id === 'hbut_gomoku').score_board, 'none')
  assert.equal(games.find(g => g.id === 'hbut_campus_dash').score_board, 'verified')
  assert.equal(games.find(g => g.id === 'hbut_fox_trap').score_board, 'verified')
  for (const id of ['hbut_campus_dash', 'hbut_fox_trap']) {
    for (const board of ['verified', 'classic']) {
      const r = await f.call(api + '/leaderboards?game_id=' + id + '&board=' + board, { token })
      assert.equal(r.status, 200)
      const body = await r.json()
      assert.equal(body.board, 'verified'); assert.equal(body.entries[0].score, 320)
      assert.equal(JSON.stringify(body).includes(fakeStudent), false)
      assert.equal(f.seen.at(-1).path, api + '/leaderboards')
      assert.ok(f.seen.at(-1).url.includes('board=verified'))
    }
    assert.equal((await f.call(api + '/legacy-leaderboard?game_id=' + id, { token })).status, 501)
  }
  const seenBeforeDuel = f.seen.length
  assert.equal((await f.call(api + '/leaderboards?game_id=hbut_gomoku&board=classic', { token })).status, 409)
  assert.equal(f.seen.length, seenBeforeDuel)
  const gameId = 'hbut_campus_dash'
  const launch = await (await f.call(api + '/launch/' + gameId, { method: 'POST', token })).json()
  const game = await (await f.call(api + '/sessions', { method: 'POST', token, more: { 'Idempotency-Key': key },
    body: { game_id: gameId, ticket: launch.ticket } })).json()
  assert.match(launch.ticket, /^gpt_[\w-]{43}$/); assert.match(game.session_token, /^gs_[\w-]{43}$/)
  const more = { 'X-Game-Session-Alias': game.session_token, 'Idempotency-Key': key }, run = 'fixture-run-id-0001'
  const body = { game_id: gameId, session_id: game.session_id, run_id: run }
  assert.equal((await f.call(api + '/runs', { method: 'POST', token, body })).status, 401)
  assert.equal((await f.call(api + '/runs', { method: 'POST', token, more, body })).status, 200)
  assert.match(f.seen.at(-1).token, /^Bearer gs_real_play_bearer_/)
  assert.equal(f.seen.at(-1).alias, undefined)
  assert.equal((await f.call(api + '/runs/' + run, { token, more })).status, 200)
  assert.equal((await f.call(api + '/runs/fixture-other-0002', { token, more })).status, 404)
  const other = await f.authorized()
  assert.equal((await f.call(api + '/runs/' + run, { token: other.access_token, more })).status, 401)
})

test('real headless Chrome, distinct loopback origins: top-level approval, fragment exchange and ledger', { timeout: 45_000 }, async t => {
  const f = await setup(t)
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
  t.after(() => browser.close())
  const p = await browser.newPage()
  await p.route(f.issuer.issuer + '/authorize?**', r => r.fulfill({ contentType: 'text/html', body: '<button>Approve fixture</button>' }))
  await p.goto(f.origin + '/auth/start?return_to=' + encodeURIComponent(f.target))
  assert.equal(new URL(p.url()).origin, f.issuer.issuer)
  await p.goto(f.origin + f.issuer.approve(p.url()))
  assert.equal(new URL(p.url()).origin, f.cdn)
  const result = await p.evaluate(async ({ origin, api, session }) => {
    let ticket = new URLSearchParams(location.hash.slice(1)).get('auth_ticket')
    history.replaceState(null, '', location.pathname)
    const exchange = await fetch(origin + session + '/exchange', { method: 'POST', credentials: 'omit',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login_ticket: ticket }) })
    ticket = null
    const handle = (await exchange.json()).access_token
    const response = await fetch(origin + api + '/me/wallet/ledger', { credentials: 'omit', headers: { Authorization: 'Bearer ' + handle } })
    return { exchange: exchange.status, ledger: response.status, amount: (await response.json()).items[0].amount,
      hash: location.hash, storage: localStorage.length + sessionStorage.length }
  }, { origin: f.origin, api, session })
  assert.deepEqual(result, { exchange: 200, ledger: 200, amount: 32, hash: '', storage: 0 })
})

test('renewable approval: a foreground heartbeat can rotate, but 15m inactivity or 8h absolute limit wins', async t => {
  let now = Date.now()
  const beginning = now
  t.mock.method(Date, 'now', () => now)
  const fixture = { issuer: 'https://issuer.invalid' }
  const provider = {
    async start(tx) { return fixture.issuer + '/authorize?state=' + tx.state },
    async complete() {
      const at = Math.floor(now / 1000), stamp = new Date(at * 1000).toISOString()
      return { claims: { sub: 'oid_' + 'a'.repeat(64), app_approval: true, hbut_verification_method: 'school_verify',
        hbut_verified_at: stamp, hbut_approved_at: stamp, iat: at, nbf: at, exp: at + 300 },
        gameGrant: { token: 'synthetic-grant', subject: 'synthetic-actor', studentId: fakeStudent, expires: now + 300_000, renewHandle: 'synthetic-renew' } }
    },
    async renewGameGrant(s) { return { ...s.gameGrant, expires: now + 300_000 } }
  }
  const cdn = 'http://127.0.0.1:33119'
  const origin = await bindApp(t, fixture, {}, c => createPlayground({ ...c, apiOnly: true, upstreamOrigin: c.publicUrl,
    sessionMaxTtlMs: 24 * 3600_000, sessionIdleTtlMs: 3600_000, cdnDevOrigin: cdn }, { provider }))
  const post = (path, body, token) => fetch(origin + session + path, { method: 'POST', headers: { origin: cdn,
    'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) })
  const get = async () => {
    const jar = new Map(), r = await web(origin, jar, '/auth/start?return_to=' + encodeURIComponent(cdn + '/playground/'))
    const state = new URL(r.headers.get('location')).searchParams.get('state')
    const back = await web(origin, jar, '/auth/callback?code=fixture&state=' + state)
    const ticket = new URLSearchParams(new URL(back.headers.get('location')).hash.slice(1)).get('auth_ticket')
    return (await post('/exchange', { login_ticket: ticket })).json()
  }
  const idle = await get()
  assert.equal(Date.parse(idle.idle_expires_at), beginning + 15 * 60_000)
  now += 15 * 60_000
  assert.equal((await post('/heartbeat', {}, idle.access_token)).status, 401)
  const start = now
  let grant = await get()
  assert.equal(Date.parse(grant.expires_at), start + 8 * 3600_000)
  for (let step = 14; step < 480; step += 14) {
    now = start + step * 60_000
    const r = await post('/heartbeat', {}, grant.access_token)
    assert.equal(r.status, 200)
    grant = await r.json()
    assert.equal(Date.parse(grant.expires_at), start + 8 * 3600_000)
  }
  now = start + 8 * 3600_000
  assert.equal((await post('/heartbeat', {}, grant.access_token)).status, 401)
})

test('only reviewed official CDN game entries are advertised, and API-only needs no games-dist', async t => {
  const path = CDN_ORIGIN + '/modules/stable/hbut_stack/1.2.3/site/index.html'
  const f = await setup(t, { cdnEntries: { hbut_stack: path } })
  const { access_token: token } = await f.authorized()
  const data = await (await f.call(api + '/catalog', { token })).json()
  assert.equal(data.games.find(g => g.id === 'hbut_stack').cdn_entry, path)
  for (const url of [path.replace('hbut_stack', 'other_game'), path.replace(CDN_ORIGIN, 'https://other.invalid'), path + '?token=x']) {
    await assert.rejects(createPlayground({ apiOnly: true, cdnEntries: { hbut_stack: url } }), /Invalid pinned CDN/)
  }
})
