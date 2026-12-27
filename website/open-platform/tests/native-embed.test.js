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

test('native mini-app container: stays on BFF origin, embeds 12 games, uses verified board and duel mode', { timeout: 60000 }, async t => {
  const f = await fixtureIssuer(t)
  const ids = Object.keys(GAMES)
  const gamesDist = await mkdtemp(join(tmpdir(), 'native-embed-games-'))
  for (const id of ids) {
    await mkdir(join(gamesDist, id), { recursive: true })
    const duel = id === 'hbut_gomoku'
    const duelFlag = duel ? 'true' : 'false'
    const html = `<!doctype html><meta charset="utf-8"><header data-pg-hud style="position:absolute;left:8px">关卡小字</header><main>game:${id}</main><script src="./mock.js"></script>`
    await writeFile(join(gamesDist, id, 'index.html'), html)
    await writeFile(join(gamesDist, id, 'mock.js'), `
const duel = ${duelFlag};
if (!duel) parent.postMessage({protocol_version:1,game_id:${JSON.stringify(id)},request_id:'r1',type:'mini-hbut:game-sdk:hello'},location.origin);
window.addEventListener('message', e => {
  if (e.data && e.data.type === 'mini-hbut:game-sdk:welcome') {
    parent.postMessage({protocol_version:1,game_id:${JSON.stringify(id)},type:'mini-hbut:game-sdk:mode',mode:'verified'}, location.origin);
  }
});`)
  }

  const upstream = express()
  upstream.use(express.json())
  const api = '/api/game-platform/v1'
  upstream.get(api + '/me/profile', (_q, r) => r.json({ success: true, class_name: '计算机2301班', school_name: '湖北工业大学', player_name: '测试同学' }))
  upstream.get(api + '/me/wallet', (_q, r) => r.json({ success: true, wallet: { xp_total: 10, level: 1, coin_balance: 0 } }))
  upstream.get(api + '/me/daily-tasks', (_q, r) => r.json({ success: true, tasks: [] }))
  upstream.get(api + '/me/wallet/ledger', (_q, r) => r.json({ success: true, items: [] }))
  upstream.get('/api/game-rank/leaderboard', (_q, r) => r.json({ success: true, leaderboard: [{ rank: 1, player_name: '老榜玩家', score: 50, max_level: 2, duration_ms: 1000 }] }))
  upstream.get(api + '/leaderboards', (q, r) => r.json({ success: true, board: q.query.board, entries: [{ rank: 1, player_name: '新榜玩家', score: 200, metric_value: 7, is_self: true }] }))
  upstream.post(api + '/tickets', (_q, r) => r.json({ success: true, ticket: 'gpt_' + 'a'.repeat(32), expires_at: new Date(Date.now() + 120000).toISOString() }))
  const upstreamOrigin = await listen(upstream, t)
  const origin = await bindApp(t, f, {}, c => createPlayground({
    ...c, upstreamOrigin, gamesDist, enabledGames: ids, localGames: ids, cdnRedirect: true
  }))

  const br = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
  t.after(() => br.close())
  const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 MiniHBUT-AppCenter/1.0' })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') console.log('BROWSER_ERR', m.text()) })
  const navigations = []
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations.push(frame.url()) })

  // Container mode must not redirect an unauthenticated user to the external CDN even when cdnRedirect is on.
  await page.goto(origin + '/?container=miniapp', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(400)
  assert.ok(new URL(page.url()).origin === new URL(origin).origin || new URL(page.url()).origin === new URL(f.issuer).origin)
  for (const u of navigations) assert.notEqual(new URL(u).origin, 'https://hbut.6661111.xyz')

  const jar = new Map()
  await fixtureLogin(t, f, origin, jar)
  await ctx.addCookies([...jar].map(([name, value]) => ({ name, value, url: origin })))
  await page.goto(origin + '/?container=miniapp', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#games .game-tile:not(.skeleton)', { timeout: 10000 })

  assert.equal(await page.locator('#games .game-tile').count(), 12)
  assert.equal(await page.locator('#rank-game option').count(), 11)
  assert.ok(!(await page.locator('#rank-game').textContent()).includes('五子棋'))

  await page.locator('#rank-game').selectOption('hbut_campus_dash')
  await page.waitForFunction(() => document.querySelector('#classic-rows')?.textContent.includes('新榜玩家'))
  assert.ok((await page.locator('#classic-note').textContent()).includes('正式成绩榜'))

  // Scored game embeds with HUD inset for the outer back pill.
  await page.locator('#games .game-tile[data-game-id=hbut_stack]').click()
  await page.waitForFunction(() => document.querySelector('#frame iframe')?.style.visibility === 'visible', null, { timeout: 10000 })
  const hasInset = await page.locator('#frame iframe').evaluate(f => f.contentDocument.getElementById('mhbut-embed-hud-inset') !== null)
  assert.equal(hasInset, true)
  await page.locator('#back-to-panel').click()
  assert.equal(await page.locator('#game-layer').isHidden(), true)

  // Duel game embeds directly without any launch ticket.
  await page.locator('#games .game-tile[data-game-id=hbut_gomoku]').click()
  await page.waitForSelector('#frame iframe')
  assert.equal(await page.locator('#frame iframe').isVisible(), true)
  assert.equal(new URL(await page.locator('#frame iframe').getAttribute('src'), origin).searchParams.has('host_transport'), false)
  await page.locator('#back-to-panel').click()
  assert.deepEqual(errors, [])
})
