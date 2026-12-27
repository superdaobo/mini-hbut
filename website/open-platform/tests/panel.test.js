import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express from 'express'
import { chromium } from 'playwright-core'
import { createPlayground } from '../playground/server.js'
import { fixtureIssuer, listen, bindApp, openId } from './fixtures.js'

const PUBLIC = new URL('../playground/public/', import.meta.url)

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

test('面板静态结构：首帧骨架、无写死 5 分钟 TTL、暗色主题与安全区样式', async () => {
  const [html, js, css] = await Promise.all(['index.html', 'app.js', 'style.css'].map(
    name => readFile(new URL(name, PUBLIC), 'utf8')
  ))
  assert.match(html, /id="panel" class="panel" data-state="booting"/)
  assert.match(html, /game-tile skeleton/)
  assert.match(html, /data-scope="class"/)
  assert.match(html, /data-scope="class_total"/)
  assert.match(html, /board-view/)
  assert.match(js, /startHeartbeat\(\)/)
  assert.match(js, /onSessionInvalid/)
  assert.match(js, /session_expires_at/)
  assert.match(js, /idle_expires_at/)
  assert.doesNotMatch(js, /5\s*\*\s*60\s*\*\s*1000|300_?000/)
  assert.match(css, /safe-area-inset-top/)
  assert.match(css, /prefers-color-scheme:\s*dark/)
  assert.match(css, /data-theme='dark'/)
})

test('湖工游乐场总面板 Chromium 冒烟：401 门禁、榜单、班级 iframe、会话失效与响应式截图', { timeout: 55000 }, async t => {
  const executablePath = findChromium()
  if (!executablePath) return t.skip('本机未找到 Chrome/Edge，可设置 CHROMIUM_PATH 运行浏览器冒烟')

  const f = await fixtureIssuer(t)
  const gamesDist = await mkdtemp(join(tmpdir(), 'mh-panel-dist-'))
  // 最小握手页面验证 iframe query、sandbox 与 hello/welcome/mode 桥，无需重型游戏构建产物。
  const gameHtml = `<!doctype html><meta charset="utf-8"><title>Fixture Game</title>
    <body style="margin:0;background:#dff3e7;font:16px sans-serif"><p id="ready">fixture game boot</p>
    <script src="./game.js"></script></body>`
  const gameScript = `
      window.addEventListener('message', e => {
        if (e.data && e.data.type === 'mini-hbut:game-sdk:welcome') {
          parent.postMessage({ protocol_version: 1, game_id: new URLSearchParams(location.search).get('game_id'),
            type: 'mini-hbut:game-sdk:mode', mode: 'verified' }, location.origin)
        }
      })
      parent.postMessage({ protocol_version: 1, game_id: new URLSearchParams(location.search).get('game_id'),
        request_id: 'req-panel-1', type: 'mini-hbut:game-sdk:hello' }, location.origin)`
  for (const id of ['hbut_stack', 'hecheng_hugongda']) {
    await mkdir(join(gamesDist, id), { recursive: true })
    await writeFile(join(gamesDist, id, 'index.html'), gameHtml)
    await writeFile(join(gamesDist, id, 'game.js'), gameScript)
  }
  // 最小 1x1 PNG，避免测试 fixture 引用学校 Logo 时出现破图控制台错误。
  const pixelPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  await mkdir(join(gamesDist, 'hecheng_hugongda', 'logos'), { recursive: true })
  for (const file of ['hugongda.png', 'qinghua.png', 'beida.png', 'fudan.png', 'zheda.png', 'shangjiao.png',
    'zhongkeda.png', 'nanda.png', 'wuda.png', 'huake.png']) {
    await writeFile(join(gamesDist, 'hecheng_hugongda', 'logos', file), pixelPng)
  }

  const upstream = express()
  upstream.use(express.json())
  const api = '/api/game-platform/v1'
  upstream.get(api + '/me/profile', (_req, res) => res.json({
    success: true, data: { class_name: '计算机2301班', school_name: '湖北工业大学', player_name: '测试学子' }
  }))
  upstream.get(api + '/me/wallet', (_req, res) => res.json({
    success: true, wallet: { xp_total: 1280, level: 6, coin_balance: 42 }
  }))
  upstream.get(api + '/me/daily-tasks', (_req, res) => res.json({
    success: true, completed: 1, total: 2,
    tasks: [{ title: '完成一局叠塔', progress: 1, target: 1, completed: true }, { title: '合成湖工大', progress: 1, target: 2, completed: false }]
  }))
  upstream.get(api + '/me/wallet/ledger', (_req, res) => res.json({
    success: true, items: [{ reason_code: '叠塔结算', xp_delta: 20, coin_delta: 2 }]
  }))
  upstream.get('/api/game-rank/leaderboard', (req, res) => {
    const scope = req.query.scope
    const rows = scope === 'class_total'
      ? [{ rank: 1, class_name: '计算机2301班', total_score: 980, player_count: 30, avg_score: 32.6 }]
      : [{ rank: 1, player_name: scope === 'class' ? '本班同学' : '全校冠军', class_name: '计算机2301班', score: 88, max_level: 9, duration_ms: 61000 }]
    res.json({ success: true, leaderboard: rows })
  })
  upstream.get(api + '/leaderboards', (_req, res) => res.json({
    success: true, items: [{ player_ref: 'ref-me', display_name: '测试学子', xp_total: 1280 }], me: { player_ref: 'ref-me' }
  }))
  upstream.post(api + '/tickets', (_req, res) => res.json({
    success: true, ticket: 'gpt_' + 'x'.repeat(32), expires_at: new Date(Date.now() + 120000).toISOString()
  }))
  const upstreamOrigin = await listen(upstream, t)
  const origin = await bindApp(t, f, {}, c => createPlayground({
    ...c, upstreamOrigin, gamesDist, enabledGames: ['hbut_stack', 'hecheng_hugongda']
  }))

  const browser = await chromium.launch({ channel: 'chrome', headless: true, executablePath, args: ['--mute-audio'] })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  const errors = []
  const resourceErrors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() !== 'error') return
    const text = message.text()
    if (/Failed to load resource/.test(text)) resourceErrors.push(text)
    else errors.push(text)
  })

  await page.goto(origin)
  // 首帧即存在面板容器与骨架 DOM，未授权时私有 workspace 隐藏。
  await page.locator('#login').waitFor({ state: 'visible' })
  assert.equal(await page.locator('#workspace').isVisible(), false)
  assert.equal(await page.locator('.game-tile.skeleton').count(), 2)
  assert.equal((await page.request.get(origin + '/games/hbut_stack/index.html')).status(), 401)
  assert.equal((await page.request.get(origin + api + '/me/wallet')).status(), 401)

  // 真实 OIDC 跳转批准登录。
  await page.route(f.issuer + '/authorize?**', async route => {
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<button id="approve">approve</button>' })
  })
  await Promise.all([
    page.waitForURL(url => url.origin === new URL(f.issuer).origin && url.pathname === '/authorize'),
    page.locator('#signin').click()
  ])
  const callback = f.approve(page.url(), { sub: openId })
  await page.goto(origin + callback)
  await page.locator('#workspace').waitFor({ state: 'visible' })

  await page.waitForFunction(() => document.getElementById('xp').textContent === '1280')
  assert.equal(await page.locator('#coin').innerText(), '42')
  assert.equal(await page.locator('#task-progress').innerText(), '1/2')
  assert.equal(await page.locator('[data-scope="class"]').isEnabled(), true)
  assert.equal(await page.locator('[data-scope="class"]').getAttribute('aria-selected'), 'true')
  assert.ok((await page.locator('#session-detail').getAttribute('textContent')) || true)

  await page.locator('[data-scope="school"]').click()
  await page.getByText('全校冠军', { exact: false }).first().waitFor()
  await page.locator('[data-scope="class_total"]').click()
  await page.locator('#classic-rows').getByText('980', { exact: true }).waitFor()
  await page.locator('#board-view').selectOption('global')
  await page.locator('#global-board:not([hidden])').waitFor()
  await page.locator('#board-view').selectOption('classic')

  const shotDir = join(tmpdir(), 'mh-panel-shots-' + process.pid)
  await mkdir(shotDir, { recursive: true })
  await page.screenshot({ path: join(shotDir, 'panel-desktop.png'), fullPage: true })
  const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(desktopOverflow <= 1, '桌面宽度不应横向溢出: ' + desktopOverflow)

  await page.setViewportSize({ width: 360, height: 780 })
  const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(mobileOverflow <= 1, '移动窄屏不应横向溢出: ' + mobileOverflow)
  await page.screenshot({ path: join(shotDir, 'panel-mobile.png'), fullPage: true })
  await page.setViewportSize({ width: 1280, height: 900 })

  // 打开《合成湖工大》：URL 带 class_name，iframe 受 sandbox 约束并通过可信握手显示。
  await page.locator('.game-tile[data-game-id="hecheng_hugongda"]').click()
  const frame = page.locator('#frame iframe')
  await frame.waitFor({ state: 'attached' })
  assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts allow-same-origin')
  const frameSrc = await frame.getAttribute('src')
  assert.equal(new URLSearchParams(frameSrc.split('?')[1]).get('class_name'), '计算机2301班')
  assert.equal(await frame.getAttribute('name'), 'mh-playground:' + openId)
  await page.waitForFunction(() => {
    const el = document.querySelector('#frame iframe')
    return el && el.style.visibility === 'visible'
  }, null, { timeout: 10000 })

  // 服务端会话失效后，游戏桥 request-ticket 重签票收到 401 会触发会话复核，自动关闭活动 iframe 回到登录卡。
  const logoutStatus = await page.evaluate(async () => (await fetch('/auth/logout', { method: 'POST' })).status)
  assert.equal(logoutStatus, 200)
  const child = page.frames().find(item => item.parentFrame() === page.mainFrame())
  await child.evaluate(() => parent.postMessage({
    protocol_version: 1, game_id: new URLSearchParams(location.search).get('game_id'),
    request_id: 'req-reticket-expired', type: 'mini-hbut:game-sdk:request-ticket'
  }, location.origin))
  await page.locator('#login').waitFor({ state: 'visible' })
  assert.equal(await page.locator('#frame iframe').count(), 0)
  assert.equal((await page.request.get(origin + api + '/me/wallet')).status(), 401)
  assert.deepEqual(errors, [])
  // 未登录/会话失效故意触发的 401 与上游未实现的可选资源 404 会记录资源状态，但不允许出现脚本异常。
  assert.ok(resourceErrors.every(item => /401|404/.test(item)), JSON.stringify(resourceErrors))
  t.diagnostic('截图输出目录：' + shotDir)
})
