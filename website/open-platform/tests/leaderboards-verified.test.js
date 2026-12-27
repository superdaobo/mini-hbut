import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import express from 'express'
import { createGameProxy } from '../playground/game-proxy.js'

const api = '/api/game-platform/v1'
const fakeStudent = '1234567890'
const otherStudent = '9876543210'
const enabledGames = ['hecheng_hugongda', 'hbut_stack', 'hbut_campus_dash', 'hbut_fox_trap', 'hbut_gomoku']

const jsonResponse = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

async function startProxy(t, { fetcher, grant = {} } = {}) {
  const fullGrant = {
    studentId: fakeStudent,
    token: 'grant-token-secret',
    subject: 'subject-secret-value',
    expires: Date.now() + 60_000,
    ...grant
  }
  const auth = {
    origin: 'https://bff.example',
    requireSession(req, _res, next) {
      req.campus = {
        gameGrant: fullGrant,
        game: { tickets: new Map(), grants: new Map() },
        expires: Date.now() + 60_000
      }
      next()
    },
    requireOrigin(_req, _res, next) { next() }
  }
  const app = express()
  app.use(api, createGameProxy({ auth, upstreamOrigin: 'https://game.example', enabledGames, fetcher }))
  const server = http.createServer(app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => {
    server.closeAllConnections()
    server.close(resolve)
  }))
  const origin = 'http://127.0.0.1:' + server.address().port
  return (path, opts = {}) => fetch(origin + api + path, { ...opts, headers: { origin: 'https://bff.example', ...(opts.headers || {}) } })
}

test('catalog 标记新游戏使用 verified 榜，老游戏 classic，五子棋 none', async t => {
  const request = await startProxy(t, { fetcher: async () => { throw new Error('no upstream expected') } })
  const body = await (await request('/catalog')).json()
  const boardOf = id => body.games.find(g => g.id === id).score_board
  assert.equal(boardOf('hbut_campus_dash'), 'verified')
  assert.equal(boardOf('hbut_fox_trap'), 'verified')
  assert.equal(boardOf('hbut_stack'), 'classic')
  assert.equal(boardOf('hecheng_hugongda'), 'classic')
  assert.equal(boardOf('hbut_gomoku'), 'none')
  assert.ok(body.games.every(g => g.score_board !== 'unavailable'))
})

test('新游戏 verified 代理到上游 V2 /leaderboards，透传白名单 query 并脱敏', async t => {
  const calls = []
  const fetcher = async (url, init) => {
    calls.push({ url: new URL(url), init })
    return jsonResponse({
      success: true, board: 'verified', scope_applied: 'school', game_id: 'hbut_campus_dash',
      metric: { name: 'distance_m', label: '米' },
      entries: [
        { rank: 1, player_ref: 'abc123def456', player_name: '冲刺王', score: 1520, student_id: fakeStudent,
          player_id: 'player-id-secret', metric: { name: 'distance_m', value: 1500 }, is_self: false, note: 'id=' + fakeStudent },
        { rank: 2, player_ref: 'fed654cba321', player_name: '其他选手', score: 980, student_id: otherStudent, is_self: false }
      ],
      next_cursor: 'opaque-next-cursor',
      token: 'grant-token-secret'
    }, 200, { 'Retry-After': '12' })
  }
  const request = await startProxy(t, { fetcher })
  const response = await request('/leaderboards?game_id=hbut_campus_dash&board=verified&scope=school&limit=20&cursor=cur_abc123&student_id=' + fakeStudent + '&class_name=' + encodeURIComponent('伪造班级'))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('retry-after'), '12')
  assert.equal(calls.length, 1)
  const sent = calls[0]
  assert.equal(sent.url.origin, 'https://game.example')
  assert.equal(sent.url.pathname, api + '/leaderboards')
  assert.equal(sent.url.searchParams.get('board'), 'verified')
  assert.equal(sent.url.searchParams.get('game_id'), 'hbut_campus_dash')
  assert.equal(sent.url.searchParams.get('scope'), 'school')
  assert.equal(sent.url.searchParams.get('limit'), '20')
  assert.equal(sent.url.searchParams.get('cursor'), 'cur_abc123')
  assert.equal(sent.url.searchParams.has('student_id'), false)
  assert.equal(sent.url.searchParams.has('class_name'), false)
  assert.equal(sent.init.headers.Authorization, 'Bearer grant-token-secret')

  const body = await response.json()
  assert.equal(body.board, 'verified')
  assert.equal(body.entries.length, 2)
  assert.equal(body.entries[0].score, 1520)
  assert.equal(body.entries[0].metric.value, 1500)
  assert.equal(body.next_cursor, 'opaque-next-cursor')
  const serialized = JSON.stringify(body)
  for (const secret of [fakeStudent, otherStudent, 'student_id', 'player_id', 'player-id-secret', 'grant-token-secret', 'subject-secret-value']) {
    assert.equal(serialized.includes(secret), false, `响应不应包含 ${secret}`)
  }
})

test('新游戏请求 board=classic 映射为 verified，且不访问 Legacy 旧榜', async t => {
  const paths = []
  const fetcher = async url => {
    const u = new URL(url)
    paths.push(u)
    assert.notEqual(u.pathname, '/api/game-rank/leaderboard')
    return jsonResponse({ success: true, board: 'verified', entries: [{ rank: 1, score: 7, player_name: '狐友' }] })
  }
  const request = await startProxy(t, { fetcher })
  for (const id of ['hbut_campus_dash', 'hbut_fox_trap']) {
    const response = await request('/leaderboards?game_id=' + id + '&board=classic&scope=school')
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.board, 'verified')
    assert.equal(body.entries[0].score, 7)
    assert.equal(paths.at(-1).pathname, api + '/leaderboards')
    assert.equal(paths.at(-1).searchParams.get('board'), 'verified')
    assert.equal(paths.at(-1).searchParams.get('game_id'), id)
  }
})

test('新游戏 scope=class 只使用本人 profile 班级，拒绝伪造 class_name；无班级返回 422', async t => {
  const queries = []
  let className = '计算机2301班'
  const fetcher = async url => {
    const u = new URL(url)
    if (u.pathname.endsWith('/me/profile')) {
      return jsonResponse({ success: true, profile: { class_name: className, student_id: fakeStudent } })
    }
    queries.push(Object.fromEntries(u.searchParams))
    return jsonResponse({ success: true, board: 'verified', scope_applied: 'class', entries: [] })
  }
  const request = await startProxy(t, { fetcher })
  const ok = await request('/leaderboards?game_id=hbut_fox_trap&board=verified&scope=class&class_name=' + encodeURIComponent('他人班级9999'))
  assert.equal(ok.status, 200)
  assert.equal(queries[0].class_name, className)
  assert.equal(queries[0].board, 'verified')
  assert.equal(queries[0].game_id, 'hbut_fox_trap')

  className = ''
  const missing = await request('/leaderboards?game_id=hbut_fox_trap&board=verified&scope=class')
  assert.equal(missing.status, 422)
  assert.equal((await missing.json()).error.code, 'CLASS_UNAVAILABLE')
  assert.equal(queries.length, 1)

  const badScope = await request('/leaderboards?game_id=hbut_fox_trap&board=verified&scope=galaxy')
  assert.equal(badScope.status, 400)
  assert.equal((await badScope.json()).error.code, 'SCOPE_INVALID')
})

test('上游 V2 报错状态码与脱敏错误体透传，网络异常返回 502', async t => {
  let mode = 'upstream-503'
  const fetcher = async () => {
    if (mode === 'network') throw new Error('socket closed with gs_secret_' + 'x'.repeat(40))
    if (mode === 'upstream-503') {
      return jsonResponse({ success: false, error: { code: 'STORAGE_BUSY', message: '暂时不可用' }, student_id: fakeStudent }, 503, { 'Retry-After': '3' })
    }
    return jsonResponse({ success: false, error: { code: 'BOARD_INVALID' } }, 400)
  }
  const request = await startProxy(t, { fetcher })
  const busy = await request('/leaderboards?game_id=hbut_campus_dash&board=verified')
  assert.equal(busy.status, 503)
  assert.equal(busy.headers.get('retry-after'), '3')
  const busyBody = await busy.json()
  assert.equal(busyBody.error.code, 'STORAGE_BUSY')
  assert.equal(JSON.stringify(busyBody).includes(fakeStudent), false)

  mode = 'upstream-400'
  const badReq = await request('/leaderboards?game_id=hbut_campus_dash&board=verified')
  assert.equal(badReq.status, 400)
  assert.equal((await badReq.json()).error.code, 'BOARD_INVALID')

  mode = 'network'
  const down = await request('/leaderboards?game_id=hbut_campus_dash&board=verified')
  assert.equal(down.status, 502)
  assert.equal((await down.json()).error.code, 'GAME_SERVICE_UNAVAILABLE')
})

test('game_id 校验、五子棋 409、旧游戏 classic 走 legacyBoard 且 global_xp 保持不变', async t => {
  const calls = []
  const fetcher = async (url, init) => {
    const u = new URL(url)
    calls.push({ path: u.pathname, query: Object.fromEntries(u.searchParams), auth: init.headers.Authorization })
    if (u.pathname.endsWith('/me/profile')) return jsonResponse({ class_name: '软件2301班' })
    if (u.pathname === '/api/game-rank/leaderboard') {
      return jsonResponse({ success: true, leaderboard: [{ rank: 1, player_name: '老玩家', score: 88, student_id: fakeStudent }] })
    }
    return jsonResponse({ success: true, board: 'global_xp', items: [{ rank: 1, display_name: '经验王', xp_total: 999 }], me: { xp_total: 50 } })
  }
  const request = await startProxy(t, { fetcher })

  for (const id of ['hbut_unknown_game', 'hugongda_escape', '', 'a', '1234567890']) {
    const r = await request('/leaderboards?game_id=' + encodeURIComponent(id) + '&board=verified')
    assert.equal(r.status, 404, `game_id=${id} 应为 404`)
    assert.equal((await r.json()).error.code, 'GAME_DISABLED')
  }
  for (const board of ['classic', 'verified', 'global_xp']) {
    const r = await request('/leaderboards?game_id=hbut_gomoku&board=' + board)
    assert.equal(r.status, 409)
    assert.equal((await r.json()).error.code, 'GAME_NOT_RANKED')
  }
  assert.equal(calls.length, 0, '非法 game_id 与五子棋不应打到上游')

  const classic = await request('/leaderboards?game_id=hbut_stack&board=classic&scope=class')
  assert.equal(classic.status, 200)
  const legacy = await classic.json()
  assert.equal(legacy.board, 'classic')
  assert.equal(legacy.source, 'legacy_official')
  assert.equal(legacy.scope_applied, 'class')
  assert.equal(legacy.leaderboard[0].score, 88)
  const legacyCall = calls.find(c => c.path === '/api/game-rank/leaderboard')
  assert.equal(legacyCall.query.game_id, 'hbut_stack')
  assert.equal(legacyCall.query.class_name, '软件2301班')

  const xp = await request('/leaderboards?board=global_xp&limit=10')
  assert.equal(xp.status, 200)
  const xpBody = await xp.json()
  assert.equal(xpBody.board, 'global_xp')
  assert.equal(xpBody.items[0].xp_total, 999)
  const xpCall = calls.at(-1)
  assert.equal(xpCall.path, api + '/leaderboards')
  assert.equal(xpCall.query.board, 'global_xp')
  assert.equal(xpCall.query.limit, '10')
  assert.equal(xpCall.query.game_id, undefined)

  const invalidBoard = await request('/leaderboards?game_id=hbut_stack&board=season')
  assert.equal(invalidBoard.status, 400)
  assert.equal((await invalidBoard.json()).error.code, 'BOARD_REQUIRED')

  const legacyDirect = await request('/legacy-leaderboard?game_id=hbut_campus_dash')
  assert.equal(legacyDirect.status, 501)
  assert.equal((await legacyDirect.json()).error.code, 'SCORE_BOARD_UNAVAILABLE')
})
