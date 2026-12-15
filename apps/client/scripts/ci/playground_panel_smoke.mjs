// Offline regression for the Android WebView path. No account or production traffic.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const load = createRequire(process.env.PLAYWRIGHT_PACKAGE || new URL('../../../../identity-platform/e2e/package.json', import.meta.url))
const { chromium } = load('playwright')
const dist = resolve(process.env.CLIENT_DIST || fileURLToPath(new URL('../../dist', import.meta.url)))
const panel = resolve(process.env.PANEL_BUILD_DIR || fileURLToPath(new URL('../../../../website/modules-src/more_panel/project', import.meta.url)))
const origin = 'https://tauri.localhost'
const cdn = 'https://hbut.6661111.xyz'
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH, headless: true,
  args: ['--disable-background-networking', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND']
})

// Legacy panel reads student_id, skips the points request when absent and only reports its size.
const legacyFixture = '<!doctype html><p id="identity">未注入身份信息（游客态）</p><script>' +
  'const q = new URLSearchParams(location.search); if (!q.get("student_id")) requestAnimationFrame(() => ' +
  'parent.postMessage({type:"mini-hbut:module-size",module_id:"more_panel",version:"1.4.16-beta.741",height:600},q.get("host_origin")))</script>'

async function scenario(mode) {
  const context = await browser.newContext({
    viewport: { width: 360, height: 700 }, isMobile: true, hasTouch: true, locale: 'zh-CN',
    userAgent: 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/106.0.0.0 Mobile Safari/537.36',
    serviceWorkers: 'block'
  })
  const files = process.env.PANEL_DIR ? resolve(process.env.PANEL_DIR) : null
  const calls = []
  const frames = []
  const errors = []
  const serve = (route, dir, relative) => {
    const path = resolve(dir, relative)
    if (!path.startsWith(dir + sep) || !existsSync(path)) return route.fulfill({ status: 404, body: '' })
    return route.fulfill({ path })
  }
  await context.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === origin && request.method() === 'GET') {
      return serve(route, dist, url.pathname.slice(1) || 'index.html')
    }
    if (url.origin === cdn && url.pathname.includes('/site/')) {
      const path = url.pathname.split('/site/')[1]
      if (path === 'index.html') {
        frames.push(url)
        if (!url.pathname.includes('/more_panel/')) return route.fulfill({ contentType: 'text/html', body: '<p>Game</p>' })
      }
      if (mode.startsWith('modern')) return serve(route, panel, path)
      if (files) return serve(route, files, path)
      return route.fulfill({ contentType: 'text/html', body: legacyFixture })
    }
    if (url.pathname.endsWith('/me/wallet') || url.pathname.endsWith('/me/daily-tasks')) {
      if (request.method() !== 'GET' || request.headers().authorization !== 'Bearer local-fixture') {
        errors.push('Unexpected points request')
        return route.abort()
      }
      calls.push(url.pathname)
      const json = url.pathname.endsWith('/me/wallet')
        ? { ok: true, level: 3, coin_balance: 42 }
        : { ok: true, tasks: [{ task_id: 'a', completed: true }, { task_id: 'b', completed: false }] }
      return route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': origin } })
    }
    return route.abort('blockedbyclient')
  })

  await context.addInitScript(mode => {
    if (window.top !== window) return
    const sid = '2026000123'
    localStorage.setItem('hbu_session_native_owner', sid)
    localStorage.setItem('hbu_username', sid)
    localStorage.setItem('hbu_login_temporary', '0')
    localStorage.setItem('hbu_login_method', 'chaoxing')
    localStorage.setItem('hbu_login_session_token', 'local-fixture')
    localStorage.setItem('hbu_ui_settings_v2', JSON.stringify({ splashEnabled: false }))
    localStorage.setItem('hbu_app_locale', 'zh-CN')
    window.fixture = { authorized: !mode.endsWith('retry'), calls: [] }
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: () => 1, unregisterCallback() {}, convertFileSrc: src => src,
      async invoke(command, args = {}) {
        if (command === 'restore_latest_session') return { student_id: sid, role: 'student' }
        if (command === 'identity_silent_bootstrap') {
          window.fixture.calls.push('bootstrap')
          return { ok: window.fixture.authorized, student_id: sid }
        }
        if (command === 'identity_oidc_access_token') return window.fixture.authorized
          ? { ok: true, access_token: 'local-fixture' } : { ok: false }
        if (command === 'probe_remote_url') return { ok: true, status: 200 }
        if (command === 'fetch_remote_json') {
          const path = new URL(args.url).pathname
          if (path.endsWith('/catalog.json')) return { modules: [] }
          if (!path.endsWith('/manifest.json')) return {}
          const id = path.split('/').at(-2)
          const version = '1.4.16-beta.741'
          const base = 'https://hbut.6661111.xyz/modules/main/' + id + '/' + version
          return { module_id: id, version, package_url: base + '/bundle.zip', open_url: base + '/site/index.html', entry_path: 'index.html' }
        }
        return null
      }
    }
  }, mode)
  const page = await context.newPage()
  page.setDefaultTimeout(5500)
  page.on('pageerror', e => errors.push(e.message))
  const $ = selector => page.locator(selector)
  try {
    await page.goto(origin)
    await $('.dashboard-root').waitFor()
    const notice = $('.notice-confirm-overlay button').filter({ hasText: '我已知晓' })
    await page.addLocatorHandler(notice, () => notice.click())
    await $('.home-search-pill, .pocket-search').first().click()
    await $('.home-search-sheet input').fill('湖工游乐场')
    await $('.home-search-sheet').getByText('湖工游乐场', { exact: true }).first().click()
    await page.getByRole('button', { name: '进入应用' }).click()
    if (mode.startsWith('modern')) {
      const frame = page.frameLocator('.module-frame')
      if (mode === 'modern-retry') {
        await frame.locator('#points-retry').waitFor()
        assert.equal(calls.length, 0)
        assert.doesNotMatch(await frame.locator('#identity').innerText(), /游客/)
        assert.notEqual(await frame.locator('#panel').getAttribute('data-state'), 'guest')
        await page.evaluate(() => { window.fixture.authorized = true })
        await frame.locator('#points-retry').click()
      }
      await frame.locator('#coins').filter({ hasText: '42' }).waitFor()
      assert.equal(await frame.locator('#panel').getAttribute('data-state'), 'ready')
      assert.equal(await $('[data-panel="host"]').count(), 0)
      if (mode === 'modern') {
        const catalog = new URL(frames.find(url => url.pathname.includes('/more_panel/')))
        const item = { id: 'sample', name: '<i>Name</i>', icon: '<b>Icon</b>' }
        catalog.searchParams.set('game_list', JSON.stringify([item]))
        await page.goto(catalog.href)
        assert.equal(await $('.tile__icon').textContent(), item.icon)
        assert.equal(await $('.tile__name').textContent(), item.name)
        assert.equal(await $('.tile__icon *, .tile__name *').count(), 0)
      }
    } else {
      const local = $('[data-panel="host"]')
      await local.waitFor()
      if (mode === 'retry') {
        await local.getByText('重试').click({ trial: true })
        assert.equal(calls.length, 0)
        await page.evaluate(() => { window.fixture.authorized = true })
        await local.getByText('重试').click()
      }
      await local.getByText('42', { exact: true }).waitFor()
      assert.deepEqual(await local.locator('dd').allTextContents(), ['3', '42', '1/2'])
      assert.equal(await $('.module-frame').count(), 0)
      assert.equal(await local.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
      if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: resolve(process.env.SCREENSHOT_DIR, mode + '.png') })
      await local.getByRole('button', { name: '合成湖工大' }).click()
      await page.waitForFunction(() => document.querySelector('iframe.module-frame')?.src.includes('/hecheng_hugongda/'))
    }
    assert.ok(frames.length)
    for (const url of frames) {
      assert.doesNotMatch(url.href, /student_id|player_name|class_name|2026000123|local-fixture/)
    }
    assert.equal(calls.filter(p => p.endsWith('/wallet')).length, 1)
    assert.equal(calls.filter(p => p.endsWith('/daily-tasks')).length, 1)
    assert.deepEqual(errors, [])
    console.log('PASS', mode, 'wallet, tasks, privacy, navigation')
  } catch (e) {
    console.log(mode, 'calls', calls.length, 'frames', frames.map(x => x.pathname), errors.slice(0, 2))
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: resolve(process.env.SCREENSHOT_DIR, 'failed-' + mode + '.png') })
    throw e
  } finally { await context.close() }
}
try {
  for (const mode of ['legacy', 'retry', 'modern', 'modern-retry']) await scenario(mode)
} finally { await browser.close() }
