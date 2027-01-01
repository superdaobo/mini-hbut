import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import express from 'express'
import { chromium } from 'playwright-core'
import { createPlayground } from '../playground/server.js'
import { fixtureIssuer, listen, bindApp } from './fixtures.js'
import { GAMES } from '../playground/game-proxy.js'

test('poster lobby auto-login flow in native container UA: auto auth start, 200 callback with cookie, glass sweep into lobby', { timeout: 60000 }, async t => {
  const f = await fixtureIssuer(t)
  const ids = Object.keys(GAMES)
  const gamesDist = await mkdtemp(join(tmpdir(), 'auto-games-'))
  for (const id of ids) {
    await mkdir(join(gamesDist, id), { recursive: true })
    await writeFile(join(gamesDist, id, 'index.html'), '<!doctype html><div>game</div>')
  }
  const upstream = express()
  upstream.use(express.json())
  const api = '/api/game-platform/v1'
  upstream.get(api + '/me/profile', (_q, r) => r.json({ success: true, class_name: '计算机2301班', school_name: '湖北工业大学', player_name: '测试同学' }))
  upstream.get(api + '/me/wallet', (_q, r) => r.json({ success: true, wallet: { xp_total: 780, level: 8, coin_balance: 66 } }))
  upstream.get(api + '/me/daily-tasks', (_q, r) => r.json({ success: true, tasks: [{ title: '一局', completed: true }] }))
  upstream.get('/api/game-rank/leaderboard', (_q, r) => r.json({ success: true, leaderboard: [{ rank: 1, player_name: '真实榜首', score: 12175, max_level: 5 }] }))
  upstream.get(api + '/leaderboards', (q, r) => r.json({ success: true, board: q.query.board, entries: [], me: null }))
  upstream.post(api + '/tickets', (_q, r) => r.json({ success: true, ticket: 'gpt_' + 'a'.repeat(32), expires_at: new Date(Date.now() + 120000).toISOString() }))

  const upstreamOrigin = await listen(upstream, t)
  const origin = await bindApp(t, f, {}, c => createPlayground({
    ...c, upstreamOrigin, gamesDist, enabledGames: ids, localGames: ids, cdnRedirect: true
  }))
  const br = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
  t.after(() => br.close())
  const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (iPhone) MiniHBUT-AppCenter/1.0' })
  const page = await ctx.newPage()
  const errors = []
  const requests = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.origin === origin) requests.push(url.pathname + url.search)
  })
  await Promise.all([
    page.waitForURL(u => u.pathname === '/authorize', { timeout: 15000 }),
    page.goto(origin + '/?container=miniapp', { waitUntil: 'domcontentloaded' })
  ])
  const authUrl = page.url()
  // Step 2: user approves in App -> bridge returns /auth/callback?code=...&state=...
  const cb = f.approve(authUrl)
  const resp = await page.goto(origin + cb, { waitUntil: 'domcontentloaded' })
  assert.equal(resp.status(), 200)
  // Step 3: without clicking anything, poster lobby loads session, wallet, boards and lifts the gate
  await page.waitForSelector('#cards .card', { timeout: 15000 })
  await page.waitForFunction(() => document.querySelector('#coin')?.textContent === '66' && document.getElementById('pg-auth-gate')?.hidden === true, { timeout: 15000 })
  assert.equal(await page.url().includes('code='), false)
  assert.equal(new URL(page.url()).pathname, '/')
  assert.ok(new URL(page.url()).searchParams.get('container') === 'miniapp')
  assert.deepEqual(requests.filter(path => path.startsWith('/auth/login')), ['/auth/login?container=miniapp&reuse=1'])
  for (const path of ['/catalog', '/me/wallet', '/me/daily-tasks']) {
    assert.equal(requests.filter(request => request === api + path).length, 1, path)
  }
  assert.equal(await page.locator('#logout').isVisible(), true)
  assert.deepEqual(errors, [])
})
