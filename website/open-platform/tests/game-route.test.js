import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express from 'express'
import { chromium } from 'playwright-core'
import { createPlayground } from '../playground/server.js'
import { fixtureIssuer, listen, bindApp, openId } from './fixtures.js'

function findChromium() {
  if (process.env.CHROMIUM_PATH && existsSync(process.env.CHROMIUM_PATH)) return process.env.CHROMIUM_PATH
  const candidates = [
    process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
    process.env['PROGRAMFILES(X86)'] && join(process.env['PROGRAMFILES(X86)'], 'Microsoft/Edge/Application/msedge.exe'),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium'
  ].filter(Boolean)
  return candidates.find(candidate => existsSync(candidate))
}

test('全屏游戏路由页：#/play/<id> 全屏铺满、左上返回与浏览器后退回总面板', { timeout: 55000 }, async t => {
  const executablePath = findChromium()
  if (!executablePath) return t.skip('未找到 Chrome/Edge')
  const f = await fixtureIssuer(t)
  const gamesDist = await mkdtemp(join(tmpdir(), 'mh-game-route-'))
  const gameHtml = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#dff3e7"><script src="./game.js"></script></body>`
  const gameJs = `
    window.addEventListener('message', e => {
      if (e.data && e.data.type === 'mini-hbut:game-sdk:welcome') {
        parent.postMessage({ protocol_version: 1, game_id: new URLSearchParams(location.search).get('game_id'), type: 'mini-hbut:game-sdk:mode', mode: 'verified' }, location.origin)
      }
    })
    parent.postMessage({ protocol_version: 1, game_id: new URLSearchParams(location.search).get('game_id'), request_id: 'r1', type: 'mini-hbut:game-sdk:hello' }, location.origin)
  `
  for (const id of ['hbut_stack', 'hecheng_hugongda']) {
    await mkdir(join(gamesDist, id), { recursive: true })
    await writeFile(join(gamesDist, id, 'index.html'), gameHtml)
    await writeFile(join(gamesDist, id, 'game.js'), gameJs)
  }
  const pixelPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  await mkdir(join(gamesDist, 'hecheng_hugongda', 'logos'), { recursive: true })
  for (const file of ['hugongda.png', 'qinghua.png', 'beida.png', 'fudan.png', 'zheda.png', 'shangjiao.png',
    'zhongkeda.png', 'nanda.png', 'wuda.png', 'huake.png']) {
    await writeFile(join(gamesDist, 'hecheng_hugongda', 'logos', file), pixelPng)
  }

  const upstream = express()
  upstream.use(express.json())
  const api = '/api/game-platform/v1'
  upstream.get(api + '/me/profile', (_req, res) => res.json({ success: true, data: { class_name: '计算机2301班', school_name: '湖北工业大学', player_name: '测试学子' } }))
  upstream.get(api + '/me/wallet', (_req, res) => res.json({ success: true, wallet: { xp_total: 1280, level: 6, coin_balance: 42 } }))
  upstream.get(api + '/me/daily-tasks', (_req, res) => res.json({ success: true, completed: 1, total: 2, tasks: [] }))
  upstream.get(api + '/me/wallet/ledger', (_req, res) => res.json({ success: true, items: [] }))
  upstream.get('/api/game-rank/leaderboard', (_req, res) => res.json({ success: true, leaderboard: [{ rank: 1, player_name: '本班同学', class_name: '计算机2301班', score: 88, max_level: 9, duration_ms: 61000 }] }))
  upstream.get(api + '/leaderboards', (_req, res) => res.json({ success: true, items: [], me: {} }))
  upstream.post(api + '/tickets', (_req, res) => res.json({ success: true, ticket: 'gpt_' + 'x'.repeat(32), expires_at: new Date(Date.now() + 120000).toISOString() }))
  const upstreamOrigin = await listen(upstream, t)
  const origin = await bindApp(t, f, {}, c => createPlayground({
    ...c, upstreamOrigin, gamesDist, enabledGames: ['hbut_stack', 'hecheng_hugongda']
  }))

  const browser = await chromium.launch({ channel: 'chrome', headless: true, executablePath, args: ['--mute-audio'] })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))

  await page.goto(origin)
  // 未登录冷启动期间登录门应遮挡登录卡，最终落到可点击登录页
  await page.locator('#login').waitFor({ state: 'visible' })
  await page.locator('#auth-gate').waitFor({ state: 'hidden' })

  // 使用 fixture 的标准 approve 接口跳转浏览器上下文，确保 cookie 落在浏览器上下文内
  await page.route(f.issuer + '/authorize?**', async route => {
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<button id="approve">approve</button>' })
  })
  await page.goto(origin)
  await Promise.all([
    page.waitForURL(url => url.origin === new URL(f.issuer).origin && url.pathname === '/authorize'),
    page.locator('#signin').click()
  ])
  const callback = f.approve(page.url(), { sub: openId })
  await page.goto(origin + callback)
  await page.locator('#workspace').waitFor({ state: 'visible' })
  await page.locator('.game-tile[data-game-id="hecheng_hugongda"]').waitFor()
  await page.locator('#auth-gate').waitFor({ state: 'hidden', timeout: 15000 })

  // 点击游戏卡片 -> hash 路由切换为 #/play/hecheng_hugongda 且全屏铺满
  await page.locator('.game-tile[data-game-id="hecheng_hugongda"]').click()
  await page.waitForURL(url => url.hash === '#/play/hecheng_hugongda')
  await page.locator('#game-layer').waitFor({ state: 'visible' })
  assert.equal(await page.locator('.topbar').isVisible(), false, '游戏页不显示总面板顶栏')
  const layout = await page.evaluate(() => {
    const r = document.getElementById('game-layer').getBoundingClientRect()
    const btn = document.getElementById('back-to-panel').getBoundingClientRect()
    return { w: r.width, h: r.height, btnLeft: btn.left, btnTop: btn.top, btnVisible: btn.width > 0 && btn.height > 0 }
  })
  assert.equal(Math.round(layout.w), 390)
  assert.equal(Math.round(layout.h), 844, '游戏层高度必须铺满整个移动端视口')
  assert.ok(layout.btnVisible && layout.btnLeft < 40 && layout.btnTop < 60, '左上角返回按钮在屏幕左上安全区内')

  await page.waitForFunction(() => {
    const el = document.querySelector('#frame iframe')
    return el && el.style.visibility === 'visible'
  }, null, { timeout: 10000 })

  // 点击左上角返回按钮 -> 回到总面板
  await page.locator('#back-to-panel').click()
  await page.waitForURL(url => url.hash !== '#/play/hecheng_hugongda')
  await page.locator('#workspace').waitFor({ state: 'visible' })
  assert.equal(await page.locator('#game-layer').isVisible(), false)

  // 再次进入并用浏览器后退键返回
  await page.locator('.game-tile[data-game-id="hbut_stack"]').click()
  await page.waitForURL(url => url.hash === '#/play/hbut_stack')
  await page.goBack()
  await page.locator('#workspace').waitFor({ state: 'visible' })
  assert.equal(await page.locator('#game-layer').isVisible(), false)
  assert.deepEqual(errors, [])
})
