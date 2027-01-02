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
  let slow
  upstream.use(async (_req, _res, next) => {
    if (slow) await slow.promise
    next()
  })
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
  assert.equal(resp.headers()['cache-control'], 'no-store')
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
  await page.close()

  // 每次都销毁页面，只保留浏览器上下文。故意让钱包、任务和排行在点击后才返回。
  for (let i = 0; i < 3; i++) {
    const lobby = await ctx.newPage()
    lobby.setDefaultTimeout(3000)
    const calls = []
    lobby.on('request', req => calls.push(new URL(req.url()).pathname))
    slow = Promise.withResolvers()
    try {
      const home = await lobby.goto(origin + '/?container=miniapp', { waitUntil: 'domcontentloaded' })
      assert.equal(home.headers()['cache-control'], 'private, no-store')
      assert.match(home.headers().vary, /Cookie/i)
      assert.equal(await lobby.locator('body').getAttribute('data-lobby-games'), null)
      assert.match(home.headers()['content-security-policy'], /script-src 'self';/)
      await lobby.waitForFunction(() => {
        const gate = document.querySelector('#pg-auth-gate')
        return (gate.hidden || getComputedStyle(gate).pointerEvents === 'none') &&
          document.querySelector('[data-game=hbut_stack] .best')?.textContent === '读取中'
      })
      const elapsed = await lobby.evaluate(() => Math.round(performance.now()))
      await lobby.locator('[data-game=hbut_gomoku]').click()
      await lobby.frameLocator('#slot iframe').getByText('game').waitFor()
      assert.ok(elapsed < 3000)
      assert.equal(await lobby.locator('#coin').textContent(), '—')
      assert.equal(calls.includes('/auth/login'), false)
      assert.equal(calls.includes('/auth/session'), false)
      assert.equal(calls.includes(api + '/catalog'), false)
      assert.equal(calls.filter(p => p === api + '/leaderboards').length, 1)
      for (const path of [api + '/me/wallet', api + '/me/daily-tasks']) {
        assert.equal(calls.filter(p => p === path).length, 1, path)
      }
      const assets = await lobby.evaluate(() => performance.getEntriesByType('resource')
        .filter(e => /\/assets\/lobby\/.*\.(css|js)$/.test(e.name) && !e.name.endsWith('/glass-kit.js'))
        .map(e => ({ name: e.name.split('/').pop(), transferSize: e.transferSize })))
      assert.deepEqual(assets.map(e => e.name).sort(), [
        'app.js', 'catalog.js', 'cookie-session.js', 'glass-kit.css', 'glass-support.js', 'login-flow.js', 'style.css'
      ])
      if (i) assert.ok(assets.every(e => e.transferSize === 0))
      t.diagnostic(`第 ${i + 1} 次重开，目录可用 ${elapsed} ms`)
    } finally {
      slow.resolve()
      await lobby.close()
    }
  }
})

test('仅当前版本的同源公开资源可长缓存，鉴权和个人数据保持 no-store', async t => {
  const f = await fixtureIssuer(t)
  const origin = await bindApp(t, f, {}, c => createPlayground({ ...c, apiOnly: true, upstreamOrigin: c.publicUrl }))
  const html = await (await fetch(origin + '/?container=miniapp')).text()
  assert.doesNotMatch(html, /data-lobby-games/)
  assert.doesNotMatch(await (await fetch(origin + '/?container=miniapp&authenticated=true')).text(), /data-lobby-games/)
  const entry = html.match(/src="(\/assets\/lobby\/[a-f0-9]+\/arcade\/app.js)"/)[1]
  const asset = await fetch(origin + entry, { headers: { 'Accept-Encoding': 'gzip' } })
  assert.equal(asset.headers.get('content-encoding'), 'gzip')
  assert.match(asset.headers.get('vary'), /Accept-Encoding/i)
  assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable')
  assert.equal(asset.headers.has('set-cookie'), false)
  const old = entry.replace(/lobby\/[a-f0-9]{20}/, 'lobby/' + 'a'.repeat(20))
  const moved = await fetch(origin + old, { redirect: 'manual' })
  assert.equal(moved.status, 302)
  assert.equal(moved.headers.get('location'), entry)
  assert.equal(moved.headers.get('cache-control'), 'no-store')
  assert.equal((await fetch(origin + old.replace('app.js', 'other.js'))).status, 404)
  const plain = await fetch(origin + entry, { headers: { 'Accept-Encoding': 'identity' } })
  assert.equal(plain.headers.has('content-encoding'), false)
  assert.equal(await asset.text(), await plain.text())
  for (const path of ['/arcade/app.js', '/auth/session', '/api/game-platform/v1/catalog',
    '/api/game-platform/v1/me/wallet', entry + '?extra=1', entry.replace('/app.js', '/index.html')]) {
    const res = await fetch(origin + path)
    assert.equal(res.headers.get('cache-control'), 'no-store', path)
    if (path.startsWith('/api/')) assert.equal(res.status, 401)
    if (path.startsWith('/assets/')) assert.equal(res.status, 404)
  }
})
