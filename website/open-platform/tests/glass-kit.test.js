import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createPlayground } from '../playground/server.js'
import { fixtureIssuer, listen, bindApp } from './fixtures.js'

const VENDOR = new URL('../glass-src/vendor/', import.meta.url)
const PUBLIC = new URL('../playground/public/', import.meta.url)

/** 原库 bilalgursen/liquid-glass 源文件逐字节 SHA256（确保不重写 shader、不改物理参数）。 */
const VERBATIM_SHA256 = {
  'dom-snapshot.ts': '3d3215210240fc97001a93583b370498cc899140b2c6443a14e069a6d4e1b8c4',
  'engine.ts': 'beeeb83fdb04e202d2fefb368f3be6272c4118016dae7e0c04d51346022f10f2',
  'glass-adapt.ts': '5aa75231396e131ece8e565b25dc4db3a5c2c50a58abfa182795c1b4d48517c3',
  'glass-card.tsx': '63bd5c96db4aa2a6d7e8a79ea6f96bb759c034b8f413e86cf6d9b58f481cef34',
  'glass-gather.ts': 'edd81807cebf0e7422392226e14784997fb8acaf5a51d9c07189b0ff5d1fe319',
  'glass-layer.tsx': 'ff4f2f8bf7509cd57b1f1d738be654cc9479c37b80f14831a3ac0045f9b4f828',
  'glass-lens.tsx': 'da4c70723c1917c87935075ce330c54d6cd9224b2ef037515cf5ab67225599b4',
  'glass-surface.tsx': '041a906cc855bdc4af64aa8320c2a4b7730fbbf9e69ab93cfb554a581c71f3a5',
  'glass-sweep.ts': '47d82f9336810bb4c31b4dee2985d27beb5ce6a2541fa0a71918df856bb6f814',
  'glass-wave-model.ts': 'fc3783318dd216818719805ee6663a3c7fb0ded32fbbc8614b108ce2ea6d1404',
  'glass-wave-renderer.ts': '4c567237f388a1d98f3a87770bfd8a4d185019f3297986403b791a7269e87f18',
}

function findChromium() {
  if (process.env.CHROMIUM_PATH && existsSync(process.env.CHROMIUM_PATH)) return process.env.CHROMIUM_PATH
  const candidates = [
    process.env['PROGRAMFILES(X86)'] && join(process.env['PROGRAMFILES(X86)'], 'Microsoft/Edge/Application/msedge.exe'),
    process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
    process.env['PROGRAMFILES(X86)'] && join(process.env['PROGRAMFILES(X86)'], 'Google/Chrome/Application/chrome.exe'),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean)
  return candidates.find(candidate => existsSync(candidate))
}

async function makeServer(t) {
  const f = await fixtureIssuer(t)
  const gamesDist = await mkdtemp(join(tmpdir(), 'mh-glass-dist-'))
  await mkdir(join(gamesDist, 'hbut_stack'), { recursive: true })
  await writeFile(join(gamesDist, 'hbut_stack', 'index.html'), '<!doctype html><title>g</title>')
  const html = await readFile(new URL('index.html', PUBLIC), 'utf8')
  return bindApp(t, f, {}, async c => {
    const pg = await createPlayground({ ...c, upstreamOrigin: c.publicUrl, gamesDist, enabledGames: ['hbut_stack'] })
    const express = (await import('express')).default
    const app = express()
    app.get('/__glass-test', (_req, res) => {
      res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'")
      res.type('html').send(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
        <link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/glass/glass-kit.css"></head>
        <body class="app-shell">
        <main class="card" style="max-width:720px;margin:40px auto;padding:24px">
          <h1>湖工游乐场</h1>
          <button id="signin" class="btn btn-primary btn-block" type="button" data-glass-btn style="background:linear-gradient(135deg,#1d7a55,#0f4f38)"><span class="btn-label">使用 Mini-HBUT 登录</span></button>
          <button id="refresh" class="btn" type="button" style="margin-top:12px">刷新记录</button>
          <div id="tabs" class="segmented" role="tablist" aria-label="经典榜范围" style="margin-top:20px">
            <button type="button" role="tab" data-scope="class" aria-selected="false"><span data-glass-highlight style="position:absolute;inset:0;border-radius:inherit;background:rgba(255,255,255,.92);opacity:0;pointer-events:none"></span><span class="tab-label">班级榜</span></button>
            <button type="button" role="tab" data-scope="school" aria-selected="true"><span data-glass-highlight style="position:absolute;inset:0;border-radius:inherit;background:rgba(255,255,255,.92);opacity:1;pointer-events:none"></span><span class="tab-label">全校榜</span></button>
            <button type="button" role="tab" data-scope="class_total" aria-selected="false"><span data-glass-highlight style="position:absolute;inset:0;border-radius:inherit;background:rgba(255,255,255,.92);opacity:0;pointer-events:none"></span><span class="tab-label">班级总分榜</span></button>
          </div>
          <button id="back-to-panel" class="btn game-back-btn" type="button" style="margin-top:12px"><span class="back-chevron">‹</span><span>返回</span></button>
          <div id="glass-card" class="card" style="margin-top:20px;padding:20px">液态玻璃卡片内容</div>
        </main>
        <script src="/glass/glass-kit.js"></script>
        <script src="/__glass-test.js"></script>
        </body></html>`)
    })
    app.get('/__glass-test.js', (_req, res) => {
      res.type('application/javascript').send(`
        window.__clicked = 0
        window.__selected = []
        window.__sweepResult = null
        window.__supports = window.MiniHbutGlass.isSupported()
        document.getElementById('signin').addEventListener('click', () => { window.__clicked += 1 })
        const b1 = window.MiniHbutGlass.attachButton(document.getElementById('signin'), { material: 'tinted', surface: 'liquid', tint: 0.88, pull: true })
        const b2 = window.MiniHbutGlass.attachButton(document.getElementById('refresh'))
        window.MiniHbutGlass.attachButton(document.getElementById('back-to-panel'), { material: 'clear', surface: 'hybrid', pull: true })
        window.MiniHbutGlass.attachCard(document.getElementById('glass-card'), { amount: 0.5 })
        let boardScope = 'school'
        window.__tabsHandle = window.MiniHbutGlass.attachTabs(document.getElementById('tabs'), () => boardScope)
        for (const btn of document.querySelectorAll('#tabs [data-scope]')) {
          btn.addEventListener('click', () => {
            for (const other of document.querySelectorAll('#tabs [data-scope]')) {
              other.setAttribute('aria-selected', String(other === btn))
              const hl = other.querySelector('[data-glass-highlight], [data-mh-highlight-rest]')
              if (hl) hl.style.opacity = other === btn ? '1' : '0'
            }
            boardScope = btn.dataset.scope
            window.__selected.push(btn.dataset.scope)
            window.__tabsHandle.update()
          })
        }
        setTimeout(() => { b1.pulse(); b2.update({ droplet: 'none' }) }, 200)
        // 模拟 app.js 直接 el.textContent = ... 更新按钮文字
        setTimeout(() => { document.getElementById('refresh').textContent = '已刷新 3 条' }, 400)
        setTimeout(() => {
          window.__toastId = window.MiniHbutGlass.showToast({ title: '授权成功', message: '已进入游乐场', duration: 15000 })
        }, 300)
      `)
    })
    app.use(pg)
    app.get('/favicon.ico', (_req, res) => res.status(204).end())
    return app
  })
}

test('glass-kit：vendor 原库源码逐字节未改动，预编译产物为纯 IIFE 且 CSS 无 preflight 污染', async () => {
  for (const [name, expected] of Object.entries(VERBATIM_SHA256)) {
    const bytes = await readFile(new URL(name, VENDOR))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, `${name} 必须与上游原库字节一致`)
  }
  const [js, css] = await Promise.all([
    readFile(new URL('glass/glass-kit.js', PUBLIC), 'utf8'),
    readFile(new URL('glass/glass-kit.css', PUBLIC), 'utf8'),
  ])
  assert.ok(js.includes('MiniHbutGlass'), 'bundle 必须导出 window.MiniHbutGlass')
  assert.doesNotMatch(js, /\bimport\s*(?:[\w*{][^;]{0,80}from\s*)?['"]react(?:-dom)?(?:\/[\w.-]+)?['"]/, '不允许残留裸 import react')
  assert.doesNotMatch(css, /(?:^|\})\s*(?:html|body)\s*\{/, 'CSS 不得包含 preflight 全局 html/body reset')
  assert.doesNotMatch(css, /(^|\})\s*\.container\s*\{/, 'CSS 不得包含误扫描出的 .container')
  assert.ok(css.includes('[data-glass-host][data-glass-ready]'), 'CSS 必须包含原库 GLASS_CSS')
})

test('glass-kit：playground express.static 200 托管与真实浏览器 WebGL2 玻璃集成冒烟', { timeout: 55000 }, async t => {
  const executablePath = findChromium()
  if (!executablePath) return t.skip('本机未找到 Chrome/Edge，可设置 CHROMIUM_PATH 运行浏览器冒烟')

  const origin = await makeServer(t)
  for (const path of ['/glass/glass-kit.js', '/glass/glass-kit.css']) {
    const res = await fetch(origin + path)
    assert.equal(res.status, 200, `${path} 应由 express.static 返回 200`)
    assert.ok(Number(res.headers.get('content-length') || (await res.text()).length) > 1000)
  }

  const browser = await chromium.launch({ channel: 'chrome',
    headless: true,
    executablePath,
    args: ['--mute-audio', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  page.on('requestfailed', req => console.log('REQ FAILED', req.url(), req.failure()?.errorText))
  page.on('console', msg => {
    if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(msg.text())
  })

  const navResponse = await page.goto(origin + '/__glass-test', { waitUntil: 'domcontentloaded' })
  assert.equal(navResponse?.status(), 200, `测试页应返回 200，实际 ${navResponse?.status()}`)
  await page.waitForFunction(() => !!window.MiniHbutGlass && window.__supports !== undefined)

  assert.equal(await page.evaluate(() => document.querySelector('#signin .btn-label').textContent.trim()), '使用 Mini-HBUT 登录')
  await page.click('#signin')
  assert.equal(await page.evaluate(() => window.__clicked), 1, '按钮原有 click 监听器必须仍能触发')

  await page.click('#tabs [data-scope="class_total"]')
  await page.waitForFunction(() => window.__selected.includes('class_total'))
  assert.ok(await page.$('#tabs [data-scope="class_total"] > [data-glass-highlight]'), '选中 tab 必须带 data-glass-highlight')
  assert.equal(await page.evaluate(() => document.querySelectorAll('#tabs [data-glass-highlight]').length), 1, 'lens 查询时容器内只应有一个带 data-glass-highlight 属性的高亮')
  assert.ok(await page.$('#back-to-panel .back-chevron'), '返回按钮内的 .back-chevron 子节点必须保留')

  await page.waitForFunction(() => {
    const btn = document.getElementById('signin')
    return !window.MiniHbutGlass.isSupported() || btn.hasAttribute('data-glass-ready')
  }, { timeout: 15000 })
  await page.waitForTimeout(600)
  const state = await page.evaluate(() => ({
    supports: window.MiniHbutGlass.isSupported(),
    signinText: document.querySelector('#signin .btn-label')?.textContent,
    signinReady: document.getElementById('signin').hasAttribute('data-glass-ready'),
    refreshText: document.getElementById('refresh').textContent,
    refreshHasCanvas: !!document.querySelector('#refresh > canvas'),
    tabsHasCanvas: document.querySelectorAll('#tabs > canvas').length,
    cardReady: document.getElementById('glass-card').hasAttribute('data-glass-ready'),
    toastVisible: !!document.querySelector('[data-mh-glass-toast]'),
  }))

  assert.equal(state.signinText, '使用 Mini-HBUT 登录')
  assert.equal(state.refreshText, '已刷新 3 条', '外部直接改 textContent 后文案必须正确')
  assert.equal(state.refreshHasCanvas, true, '外部改 textContent 后玻璃 canvas 必须自动补挂')
  assert.ok(state.tabsHasCanvas >= 1, 'attachTabs 必须挂载轨道/透镜 canvas')
  if (state.supports) {
    assert.equal(state.signinReady, true, 'WebGL2 可用时按钮应进入 data-glass-ready')
    assert.equal(state.cardReady, true, 'WebGL2 可用时卡片应进入 data-glass-ready')
  }
  // 显式触发一次并立即检查，避免前序 WebGL 编译耗时耗尽自动过期计时器
  const toastNowVisible = await page.evaluate(async () => {
    window.MiniHbutGlass.showToast({ title: '授权成功', message: '已进入游乐场', duration: 10000 })
    await new Promise(r => setTimeout(r, 400))
    return !!document.querySelector('[data-mh-glass-toast]')
  })
  assert.equal(toastNowVisible, true, 'showToast 应渲染通知卡片')

  const shot = join(tmpdir(), 'glass-kit-smoke.png')
  await page.screenshot({ path: shot, fullPage: true })

  assert.equal(errors.length, 0, `浏览器控制台/pageerror 不应报错：${errors.join(' | ')}`)

  // 验证 sweep 调用契约（支持 View Transitions 时播放转场，不支持时优雅返回 false）
  const sweepStarted = await page.evaluate(() => {
    window.__sweepResult = window.MiniHbutGlass.sweep({
      from: 'center',
      colors: ['#bff5d8', '#67d5a0', '#74c2ff', '#f6de8a'],
      change: () => { document.documentElement.dataset.sweepChanged = '1' },
    })
    return window.__sweepResult
  })
  assert.equal(typeof sweepStarted, 'boolean')

  assert.deepEqual(errors, [], `浏览器控制台/pageerror 不应报错：${errors.join(' | ')}`)
  console.log(JSON.stringify({ ...state, sweepStarted, screenshot: shot }))
})
