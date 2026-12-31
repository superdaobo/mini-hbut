import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import express from 'express'
import { chromium } from 'playwright-core'
import { createPlayground } from '../playground/server.js'
import { fixtureIssuer, listen, bindApp, login as fixtureLogin } from './fixtures.js'
import { GAMES } from '../playground/game-proxy.js'

test('native mini-app container renders the poster lobby with 12 games, real wallet/board data and embedded same-origin games', { timeout: 60000 }, async t => {
  const f = await fixtureIssuer(t)
  const ids = Object.keys(GAMES)
  const gamesDist = await mkdtemp(join(tmpdir(), 'poster-embed-games-'))
  for (const id of ids) {
    await mkdir(join(gamesDist, id), { recursive: true })
    const duel = id === 'hbut_gomoku'
    await writeFile(join(gamesDist, id, 'index.html'), '<!doctype html><meta charset="utf-8"><div id="app">game:' + id + '</div><script src="./g.js"></script>')
    const hello = duel ? '' : 'parent.postMessage({protocol_version:1,game_id:"' + id + '",request_id:"r1",type:"mini-hbut:game-sdk:hello"},location.origin);'
    await writeFile(join(gamesDist, id, 'g.js'), hello + 'window.addEventListener("message",e=>{if(e.data&&e.data.type==="mini-hbut:game-sdk:welcome")parent.postMessage({protocol_version:1,game_id:"' + id + '",type:"mini-hbut:game-sdk:mode",mode:"verified"},location.origin)});')
  }

  const upstream = express()
  upstream.use(express.json())
  const api = '/api/game-platform/v1'
  upstream.get(api + '/me/profile', (_q, r) => r.json({ success: true, class_name: '计算机2301班', school_name: '湖北工业大学', player_name: '测试同学' }))
  upstream.get(api + '/me/wallet', (_q, r) => r.json({ success: true, wallet: { xp_total: 580, level: 6, coin_balance: 42 } }))
  upstream.get(api + '/me/daily-tasks', (_q, r) => r.json({ success: true, tasks: [{ title: '完成一局', completed: true }, { title: '再玩一局', completed: false }] }))
  upstream.get(api + '/me/wallet/ledger', (_q, r) => r.json({ success: true, items: [] }))
  upstream.get('/api/game-rank/leaderboard', (_q, r) => r.json({ success: true, leaderboard: [{ rank: 1, player_name: '真实老榜玩家', class_name: '24软件1', score: 12175, max_level: 73, duration_ms: 1000 }], player: { rank: 5, score: 8800, class_name: '计算机2301班' } }))
  upstream.get(api + '/leaderboards', (q, r) => r.json({ success: true, board: q.query.board, scope: q.query.scope, entries: [], me: null }))
  upstream.post(api + '/tickets', (_q, r) => r.json({ success: true, ticket: 'gpt_' + 'a'.repeat(32), expires_at: new Date(Date.now() + 120000).toISOString() }))
  const upstreamOrigin = await listen(upstream, t)
  const origin = await bindApp(t, f, {}, c => createPlayground({
    ...c, upstreamOrigin, gamesDist, enabledGames: ids, localGames: ids, cdnRedirect: true
  }))

  const br = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
  t.after(() => br.close())
  const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 MiniHBUT-AppCenter/1.0' })
  const page = await ctx.newPage()
  const errors = [], navs = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navs.push(frame.url()) })

  await page.goto(origin + '/?container=miniapp', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(300)
  for (const u of navs) assert.notEqual(new URL(u).origin, 'https://hbut.6661111.xyz')

  const jar = new Map()
  await fixtureLogin(t, f, origin, jar)
  await ctx.addCookies([...jar].map(([name, value]) => ({ name, value, url: origin })))
  await page.goto(origin + '/?container=miniapp', { waitUntil: 'networkidle' })
  await page.waitForSelector('#cards .card', { timeout: 15000 })
  await page.waitForFunction(() => document.querySelector('#coin')?.textContent === '42')

  assert.equal(await page.locator('#cards .card').count(), 12)
  assert.ok((await page.locator('.hero h1').textContent()).includes('狐工'))
  assert.equal(await page.locator('#level').textContent(), '6')
  assert.ok((await page.locator('#xp').textContent()).includes('580'))
  assert.equal(await page.locator('#tasks').textContent(), '1/2')
  assert.equal(await page.locator('#rank-game option').count(), 11)

  await page.locator('#rank-game').selectOption('hbut_stack')
  await page.waitForFunction(() => document.querySelector('#ranking')?.textContent.includes('真实老榜玩家'))
  assert.ok((await page.locator('#ranking').textContent()).includes('12175'))

  await page.locator('#rank-game').selectOption('hbut_campus_dash')
  await page.waitForFunction(() => document.querySelector('#rank-status')?.textContent.includes('暂无记录'))
  assert.equal(await page.locator('#ranking li').count(), 0)

  await page.locator('#cards [data-game=hbut_campus_dash]').click()
  await page.waitForFunction(() => document.querySelector('#slot iframe') && !document.querySelector('#slot iframe').classList.contains('loading-frame'), null, { timeout: 15000 })
  const src = await page.locator('#slot iframe').getAttribute('src')
  assert.ok(src.startsWith('/games/hbut_campus_dash/index.html'))
  assert.equal(new URL(src, origin).searchParams.has('host_transport'), false)

  await page.locator('#game-back').click()
  await page.waitForTimeout(200)
  if (await page.locator('#back-dialog').isVisible()) await page.locator('#leave').click()
  await page.waitForFunction(() => document.getElementById('lobby') && !document.getElementById('lobby').hidden)
  assert.deepEqual(errors, [])
})
