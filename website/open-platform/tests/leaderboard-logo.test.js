import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import express from 'express'
import { readFile, readdir } from 'node:fs/promises'
import { createGameProxy } from '../playground/game-proxy.js'

const fakeStudent = '1234567890'
const otherStudent = '9876543210'
const boardPath = '/api/game-rank/leaderboard'

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function makeAuth(grant) {
  return {
    requireSession(req, _res, next) {
      req.campus = {
        gameGrant: grant,
        game: { tickets: new Map(), grants: new Map() },
        expires: Date.now() + 60_000
      }
      next()
    },
    requireOrigin(_req, _res, next) {
      next()
    }
  }
}

async function startProxy(t, { grant, fetcher }) {
  const app = express()
  app.use('/api/game-platform/v1', createGameProxy({
    auth: makeAuth(grant),
    upstreamOrigin: 'https://game.example',
    enabledGames: ['hecheng_hugongda'],
    fetcher
  }))
  const server = http.createServer(app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => {
    server.closeAllConnections()
    server.close(resolve)
  }))
  const origin = 'http://127.0.0.1:' + server.address().port
  return path => fetch(origin + path)
}

const defaultGrant = () => ({
  studentId: fakeStudent,
  token: 'real-game-token',
  subject: 'subject-secret',
  expires: Date.now() + 60_000
})

const profile = {
  class_name: '计算机2301班',
  school_name: '湖北工业大学',
  player_name: '张三',
  student_id: fakeStudent,
  player_id: 'player-secret-id',
  access_token: 'secret-token'
}

const schoolRows = [
  { rank: 1, student_id: fakeStudent, player_name: '张三', class_name: '计算机2301班', score: 88, max_level: 7, duration_ms: 65000 },
  { rank: 2, student_id: otherStudent, player_name: '李四', class_name: '软件2301班', score: 72, max_level: 6, duration_ms: 54000 },
  { rank: 3, student_id: '1111111111', player_name: '<script>alert(1)</script>', class_name: '网络2301班', score: 60, max_level: 5, duration_ms: 43000 }
]

const classTotalRows = [
  { rank: 1, class_name: '计算机2301班', total_score: 1200, player_count: 32, avg_score: 37.5, max_level: 8, duration_ms: 90000 },
  { rank: 2, class_name: '软件2301班', total_score: 980, player_count: 28, avg_score: 35, max_level: 7, duration_ms: 82000 }
]

test('legacyBoard 三种 scope 保留完整展示字段且不泄露学号', async t => {
  const queries = []
  const fetcher = async url => {
    const parsed = new URL(url)
    if (parsed.pathname.endsWith('/me/profile')) return jsonResponse(profile)
    if (parsed.pathname.endsWith(boardPath)) {
      queries.push(Object.fromEntries(parsed.searchParams))
      const scope = parsed.searchParams.get('scope')
      return jsonResponse({
        success: true,
        refreshed_at: '2026-12-24T10:00:00Z',
        player: {
          student_id: fakeStudent,
          player_name: '张三',
          class_name: '计算机2301班',
          score: 88,
          class_rank: 2,
          school_rank: 12,
          class_total_rank: 3,
          max_level: 7,
          duration_ms: 65000
        },
        leaderboard: scope === 'class_total' ? classTotalRows : schoolRows
      })
    }
    return jsonResponse({ success: false }, 404)
  }
  const request = await startProxy(t, { grant: defaultGrant(), fetcher })

  for (const scope of ['school', 'class', 'class_total']) {
    const response = await request(
      '/api/game-platform/v1/leaderboards?game_id=hecheng_hugongda&board=classic&scope=' + scope +
      '&class_name=' + encodeURIComponent('浏览器伪造班级')
    )
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.success, true)
    assert.equal(body.board, 'classic')
    assert.equal(body.source, 'legacy_official')
    assert.equal(body.scope_applied, scope)
    assert.ok(Array.isArray(body.entries))
    assert.ok(Array.isArray(body.leaderboard))
    assert.ok(body.entries.length > 0)
    assert.equal(body.entries.length, body.leaderboard.length)

    for (const entry of body.entries) {
      assert.ok(Object.hasOwn(entry, 'rank'))
      assert.ok(Object.hasOwn(entry, 'score'))
      assert.ok(Object.hasOwn(entry, 'class_name'))
      assert.ok(Object.hasOwn(entry, 'max_level'))
      assert.ok(Object.hasOwn(entry, 'duration_ms'))
      assert.ok(Object.hasOwn(entry, 'player_ref'))
      assert.equal(Object.hasOwn(entry, 'student_id'), false)
    }
    for (const item of body.leaderboard) {
      for (const field of ['rank', 'player_name', 'class_name', 'score', 'max_level', 'duration_ms',
        'total_score', 'player_count', 'avg_score', 'is_self', 'player_ref']) {
        assert.ok(Object.hasOwn(item, field), `${scope} leaderboard 缺少字段 ${field}`)
      }
      assert.equal(Object.hasOwn(item, 'student_id'), false)
    }
    const serialized = JSON.stringify(body)
    assert.equal(serialized.includes(fakeStudent), false)
    assert.equal(serialized.includes(otherStudent), false)
    assert.equal(serialized.includes('player-secret-id'), false)
    assert.equal(serialized.includes('subject-secret'), false)
    assert.equal(serialized.includes('real-game-token'), false)
    assert.equal(body.player.student_id, undefined)
    assert.equal(body.refreshed_at, '2026-12-24T10:00:00Z')

    if (scope === 'class') {
      const lastQuery = queries.at(-1)
      assert.equal(lastQuery.class_name, profile.class_name)
      assert.notEqual(lastQuery.class_name, '浏览器伪造班级')
    }
    if (scope === 'class_total') {
      assert.equal(body.entries[0].player_count, 32)
      assert.equal(body.entries[0].avg_score, 37.5)
      assert.equal(body.entries[0].total_score, 1200)
      assert.equal(body.leaderboard[0].player_count, 32)
      assert.equal(body.leaderboard[0].avg_score, 37.5)
      assert.equal(body.leaderboard[0].total_score, 1200)
    } else {
      assert.equal(body.leaderboard[0].is_self, true)
      assert.equal(body.leaderboard[1].is_self, false)
      assert.equal(body.leaderboard[0].max_level, 7)
      assert.equal(body.leaderboard[0].duration_ms, 65000)
      assert.equal(body.entries[0].metric.value, 7)
      assert.equal(body.entries[0].duration_ms, 65000)
    }
  }

  const schoolBody = await (await request(
    '/api/game-platform/v1/leaderboards?game_id=hecheng_hugongda&board=classic&scope=school'
  )).json()
  // 非 10 位学号但含非法字符的昵称也必须回落到安全默认名。
  assert.equal(schoolBody.entries[2].player_name, '湖工学子')
  assert.equal(schoolBody.leaderboard[2].player_name, '湖工学子')
  assert.deepEqual(
    schoolBody.leaderboard.map(item => item.rank),
    [...new Set(schoolBody.leaderboard.map(item => item.rank))]
  )
})

test('play-context 只返回脱敏后的班级、学校与玩家展示名', async t => {
  let currentProfile = profile
  const fetcher = async url => {
    if (new URL(url).pathname.endsWith('/me/profile')) return jsonResponse({ success: true, data: currentProfile })
    return jsonResponse({ success: false }, 404)
  }
  const request = await startProxy(t, { grant: defaultGrant(), fetcher })

  const first = await request('/api/game-platform/v1/me/play-context')
  assert.equal(first.status, 200)
  assert.deepEqual(await first.json(), {
    class_name: '计算机2301班',
    school_name: '湖北工业大学',
    player_name: '张三'
  })

  currentProfile = { ...profile, player_name: fakeStudent }
  const second = await request('/api/game-platform/v1/me/play-context')
  assert.equal(second.status, 200)
  const secondBody = await second.json()
  assert.equal(secondBody.player_name, '')
  assert.equal(JSON.stringify(secondBody).includes(fakeStudent), false)
  assert.deepEqual(Object.keys(secondBody).sort(), ['class_name', 'player_name', 'school_name'])
})

test('play-context 缺少有效 gameGrant 时返回 401', async t => {
  const request = await startProxy(t, { grant: null, fetcher: async () => jsonResponse(profile) })
  const response = await request('/api/game-platform/v1/me/play-context')
  assert.equal(response.status, 401)
  const body = await response.json()
  assert.equal(body.success, false)
  assert.equal(body.error.code, 'APP_APPROVAL_REQUIRED')
})

test('发布配置保留原版学校 Logo 贴图并注入班级上下文', async () => {
  const dockerfile = await readFile(new URL('../Dockerfile', import.meta.url), 'utf8')
  const dockerignore = await readFile(new URL('../Dockerfile.dockerignore', import.meta.url), 'utf8')
  const appJs = await readFile(new URL('../playground/public/app.js', import.meta.url), 'utf8')
  const logos = await readdir(new URL('../../modules-src/hecheng_hugongda/project/public/logos/', import.meta.url))
  const expectedLogos = [
    'beida.png', 'fudan.png', 'huake.png', 'hugongda.png', 'nanda.png',
    'qinghua.png', 'shangjiao.png', 'wuda.png', 'zheda.png', 'zhongkeda.png'
  ]

  assert.equal(dockerfile.includes('VITE_PLAYGROUND_TEXT_BADGES'), false)
  assert.equal(dockerignore.includes('**/public/logos/'), false)
  assert.ok(appJs.includes("api('/me/play-context')"))
  assert.ok(appJs.includes("params.set('class_name'"))
  assert.ok(appJs.includes("params.set('school_name'"))
  assert.deepEqual([...logos].sort(), expectedLogos)
})
