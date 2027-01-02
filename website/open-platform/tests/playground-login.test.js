import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { chromium } from 'playwright-core'
import { listen } from './fixtures.js'

const api = '/api/game-platform/v1'
const root = fileURLToPath(new URL('../playground/public/', import.meta.url))
const firstReads = ['/catalog', '/me/wallet', '/me/daily-tasks']
const autoLogin = '/auth/login?container=miniapp&reuse=1'
const manualLogin = '/auth/login?container=miniapp'

// 仅在本机提供静态入口和合成数据。用同页锚点模拟授权页由原生容器接管。
async function fixture(t, modern) {
  const app = express()
  const origin = await listen(app, t)
  const entry = modern ? '/arcade/' : '/index.html'
  const button = modern ? '#login' : '#signin'
  const cancel = modern ? '#pg-cancel' : '.auth-gate-cancel'
  const notice = modern ? '#notice' : '#status'
  const gate = modern ? '#pg-auth-gate' : '#auth-gate'
  const state = { authenticated: false }
  const logins = [], reads = [], errors = []
  let probes = 0, logouts = 0
  // 联调时可只读加载另一工作树的 SDK，默认验证本仓版本。
  const sdk = await readFile(process.env.PLAYGROUND_TEST_SDK || new URL('../src/browser.js', import.meta.url))
  const home = await readFile(new URL(modern ? '../playground/public/arcade/index.html' : '../playground/public/index.html', import.meta.url))
  app.get('/assets/campus-sdk.js', (_req, res) => res.type('js').send(sdk))
  app.get(['/auth/callback', '/'], (_req, res) => res.type('html').send(home))
  app.get('/auth/session', async (_req, res) => {
    probes++
    if (state.hold) await state.hold
    if (state.offline) return res.destroy()
    if (state.invalid) return res.json({})
    res.json({ authenticated: state.authenticated, session_expires_at: new Date(Date.now() + 3600000) })
  })
  app.post('/auth/login', async (req, res) => {
    logins.push(req.originalUrl)
    if (state.delayLogin) await state.delayLogin
    if (state.rejectLogin) return res.sendStatus(503)
    const query = req.query.container === 'miniapp' ? '?container=miniapp' : ''
    res.json({ authorization_url: origin + entry + query + '#approval' })
  })
  app.post('/auth/logout', (_req, res) => {
    logouts++
    if (state.rejectLogout) return res.sendStatus(503)
    state.authenticated = false
    res.json({ authenticated: false })
  })
  app.post('/auth/heartbeat', (_req, res) => res.json({ authenticated: state.authenticated }))
  app.use(api, (req, res) => {
    reads.push(req.path)
    res.json({ games: [{ id: 'hbut_stack', name: '测试' }], wallet: { level: 2, coin_balance: 9 }, tasks: [], entries: [] })
  })
  app.use(express.static(root))
  // 快进登录计时器时不驱动真实 GPU 动画。真实渲染由 glass-kit 和 native-embed 覆盖。
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio', '--disable-gpu'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(10000)
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => {
    window.successShown = false
    new MutationObserver(() => {
      const gate = document.querySelector('#pg-gate-title, #auth-gate-title')
      if (/授权成功|已登录/.test(gate?.textContent)) window.successShown = true
    }).observe(document, { subtree: true, childList: true })
  })
  await page.clock.install()
  const open = async (query = '?container=miniapp', fresh = false) => {
    if (fresh) await page.evaluate(() => sessionStorage.clear())
    await page.goto(origin + entry + query, { waitUntil: 'domcontentloaded' })
  }
  const wake = (visible = true) => page.evaluate(visible => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: visible ? 'visible' : 'hidden' })
    for (let i = 0; i < 3; i++) {
      window.dispatchEvent(new Event('minihbut:poll-now'))
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('focus'))
    }
  }, visible)
  const clickMany = () => page.evaluate(selector => {
    for (let i = 0; i < 5; i++) document.querySelector(selector).click()
  }, button)
  async function guest(expected) {
    await page.locator(gate + '.leaving, ' + gate + '[hidden]').waitFor({ state: 'attached' })
    await page.locator(notice).filter({ hasText: expected }).waitFor({ state: 'attached' })
    assert.match(await page.locator(notice).textContent(), expected)
    assert.equal(await page.locator(button).isVisible(), true)
    assert.equal(await page.locator(button).isEnabled(), true)
    assert.equal(await page.locator('#logout').isVisible(), false)
  }
  async function ready() {
    await page.locator('#coin').filter({ hasText: /^9$/ }).waitFor({ state: 'attached' })
    await page.locator(gate).waitFor({ state: 'hidden' })
    assert.equal(await page.locator('#logout').isVisible(), true)
    assert.equal(await page.locator(button).isVisible(), false)
    assert.equal(await page.evaluate(() => window.successShown), true)
    for (const path of firstReads) assert.equal(reads.filter(p => p === path).length, 1, path)
  }
  return { page, origin, cancel, state, logins, reads, errors, open, wake, clickMany, guest, ready,
    get probes() { return probes }, get logouts() { return logouts } }
}

test('新版大厅可操作后按渲染能力挂载玻璃层，两种路径都能点击登录', { timeout: 30000 }, async t => {
  const { page, open, guest, logins, errors } = await fixture(t, true)
  // 仅模拟驱动能力和记录挂载调用，使用真实页面、登录按钮和同源请求。
  await page.addInitScript(() => {
    const renderer = new URLSearchParams(location.search).get('renderer')
    const report = window.glassReport = { released: false, buttons: [] }
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      if (type !== 'webgl2' || !options?.failIfMajorPerformanceCaveat) return original.call(this, type, options)
      return {
        getParameter: () => renderer,
        getExtension: name => name === 'WEBGL_lose_context'
          ? { loseContext() { report.released = true } } : { UNMASKED_RENDERER_WEBGL: 1 }
      }
    }
    window.MiniHbutGlass = {
      attachButton(button) {
        const gate = document.querySelector('#pg-auth-gate')
        report.buttons.push([button.id, getComputedStyle(gate).pointerEvents === 'none' || gate.hidden])
      }
    }
  })
  for (const renderer of ['SwiftShader', 'Accelerated']) {
    await open('?renderer=' + renderer, renderer === 'Accelerated')
    await guest(/^$/)
    await page.waitForFunction(() => window.glassReport.released)
    assert.deepEqual(await page.evaluate(() => window.glassReport.buttons),
      renderer === 'SwiftShader' ? [] : [['login', true], ['featured', true], ['game-back', true]])
    await page.locator('#login').click()
    await page.waitForURL('**#approval')
    assert.deepEqual(logins.splice(0), ['/auth/login'])
  }
  assert.deepEqual(errors, [])
})

test('旧版 SDK 生命周期', { timeout: 50000 }, async t => {
  const { page, cancel, state, open, logins, reads, guest, clickMany, ready, wake } = await fixture(t, false)
  await t.test('断网保留网络提示', async () => {
    state.offline = true
    try {
      await open()
      await page.locator('#status:not(:empty)').waitFor()
      assert.match(await page.locator('#status').textContent(), /网络/)
      assert.deepEqual(logins, [])
    } finally {
      state.offline = false
    }
  })
  for (const action of ['取消', '离页', '超时']) {
    await t.test(action + '会中止在途会话查询', async () => {
      const hold = Promise.withResolvers()
      state.hold = hold.promise
      try {
        await Promise.all([page.waitForRequest('**/auth/session'), open()])
        const aborted = page.waitForEvent('requestfailed', {
          predicate: request => request.url().endsWith('/auth/session'), timeout: 3000
        })
        await Promise.all([aborted, action === '取消' ? page.locator(cancel).click()
          : action === '离页' ? page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')))
          : page.clock.fastForward(8500)])
        if (action !== '离页') {
          await page.locator('#status:not(:empty)').waitFor()
          assert.match(await page.locator('#status').textContent(), new RegExp(action))
        }
        assert.deepEqual(logins, [])
      } finally {
        hold.resolve()
        state.hold = null
      }
    })
  }
  await t.test('禁写存储时退出后手动重登能恢复会话和心跳', async () => {
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => { throw new DOMException('Unavailable', 'QuotaExceededError') }
    })
    state.authenticated = true
    await open('?container=miniapp', true)
    await ready()
    await page.locator('#logout').click()
    await guest(/已退出/)
    reads.length = 0
    await clickMany()
    await page.waitForURL('**#approval')
    assert.deepEqual(logins, [manualLogin])
    state.authenticated = true
    await wake()
    await ready()
    await Promise.all([page.waitForResponse('**/auth/heartbeat'), wake()])
  })
})

for (const modern of [true, false]) {
  test((modern ? '新版' : '旧版') + '游乐场登录和首屏请求', { timeout: 55000 }, async t => {
    const f = await fixture(t, modern)
    const { page, state, logins, reads, open, wake, guest, ready, clickMany } = f
    await t.test('容器首次仅自动登录一次，后台暂停，重复唤醒只进入一次', async () => {
      await open()
      await page.waitForURL('**#approval', { waitUntil: 'domcontentloaded' })
      assert.deepEqual(logins, [autoLogin])
      await wake(false)
      await page.clock.fastForward(3000)
      assert.equal(f.probes, 1)
      state.authenticated = true
      await wake()
      await ready()
      await wake()
      assert.equal(f.probes, 2)
      assert.deepEqual(logins, [autoLogin])
    })
    if (modern) await t.test('会话被拒绝立即清空大厅，不重放登录', async () => {
      reads.length = logins.length = 0
      state.authenticated = true
      const wallet = '**/api/game-platform/v1/me/wallet'
      await page.route(wallet, route => route.fulfill({
        status: 401, contentType: 'application/json', body: '{"error":"APP_APPROVAL_REQUIRED"}'
      }))
      await open()
      await guest(/会话已失效/)
      assert.equal(await page.locator('#coin').textContent(), '—')
      assert.equal(logins.length, 0)
      await page.unroute(wallet)
    })
    await t.test('已有会话只取一次数据，退出后重载仍等待手动登录', async () => {
      state.authenticated = true
      logins.length = reads.length = 0
      const before = f.probes
      await open()
      await ready()
      await wake()
      assert.equal(f.probes, before + 1)
      await page.locator('#logout').click()
      await guest(/已退出/)
      assert.equal(f.logouts, 1)
      assert.equal(await page.locator('#coin').textContent(), '—')
      await page.reload()
      await guest(/已退出/)
      await wake()
      assert.deepEqual(logins, [])
    })
    await t.test('容器拒绝、关闭、失败、无会话回调和外部浏览器拒绝', async () => {
      state.authenticated = false
      reads.length = 0
      for (const [query, message] of [
        ['?container=miniapp&auth=denied', /取消/],
        ['?container=miniapp&auth=closed', /取消/],
        ['?container=miniapp&auth=failed', /失败/],
        ['?container=miniapp&code=fixture&state=test', /失败/],
        ['?auth=denied', /取消/]
      ]) {
        await open(query + '&theme=dark#/play/hbut_stack', true)
        await guest(message)
        assert.equal(await page.evaluate(() => window.successShown), false)
        assert.doesNotMatch(page.url(), /auth=|code=|state=/)
        assert.match(page.url(), /theme=dark#\/play\/hbut_stack$/)
        await wake()
        await page.clock.fastForward(3000)
        await page.reload({ waitUntil: 'domcontentloaded' })
        await guest(message)
      }
      assert.deepEqual(logins, [])
      assert.deepEqual(reads, [])
    })
    await t.test('授权回调未建立会话时保留原游戏，重放也不会再拉起登录', async () => {
      await open('?container=miniapp#/play/hbut_stack', true)
      await page.waitForURL('**#approval')
      const callback = f.origin + '/auth/callback?code=sample&state=test'
      await page.goto(callback)
      await guest(/失败/)
      assert.equal(page.url(), f.origin + '/?container=miniapp#/play/hbut_stack')
      await page.goto(callback)
      await guest(/失败/)
      assert.equal(await page.evaluate(() => window.successShown), false)
      assert.deepEqual(logins, [autoLogin])
      logins.length = 0
    })
    await t.test('发起登录失败或同页关闭，唤醒和重载都不会自动重试', async () => {
      state.rejectLogin = true
      await open('?container=miniapp', true)
      await guest(/无法确认/)
      state.rejectLogin = false
      await page.reload()
      await guest(/无法确认/)
      await clickMany()
      await page.waitForURL('**#approval')
      await page.evaluate(() => { location.hash = 'auth=closed' })
      await guest(/取消/)
      const before = f.probes
      await wake()
      await page.clock.fastForward(65000)
      assert.equal(f.probes, before)
      await page.reload()
      await guest(/取消/)
      assert.deepEqual(logins, [autoLogin, manualLogin])
      logins.length = 0
    })
    await t.test('发起登录尚未返回时取消，不允许迟到的响应跳转', async () => {
      const delay = Promise.withResolvers()
      state.delayLogin = delay.promise
      const sent = page.waitForRequest('**/auth/login?**')
      await clickMany()
      await sent
      await page.locator(f.cancel).click()
      delay.resolve()
      await guest(/取消/)
      await wake()
      await page.clock.fastForward(65000)
      assert.equal(new URL(page.url()).hash, '')
      assert.deepEqual(logins, [manualLogin])
      logins.length = 0
    })
    await t.test('断网及无效响应不触发登录，恢复后手动重查有效会话', async () => {
      state.invalid = true
      await open('?container=miniapp', true)
      await guest(/无法确认/)
      state.invalid = false
      state.offline = true
      await open('?container=miniapp&theme=dark#shelf', true)
      await guest(/网络/)
      await wake()
      assert.equal(await page.evaluate(() => window.successShown), false)
      state.offline = false
      state.authenticated = true
      await clickMany()
      await ready()
      assert.match(page.url(), /theme=dark#shelf$/)
      assert.deepEqual(logins, [])
    })
    await t.test('退出失败不会恢复私有数据，明确重试后才能退出', async () => {
      const before = f.logouts
      state.rejectLogout = true
      await page.locator('#logout').click()
      await guest(/未确认/)
      await page.reload()
      await guest(/未确认/)
      assert.equal(await page.locator('#coin').textContent(), '—')
      state.rejectLogout = false
      await clickMany()
      await guest(/已退出/)
      assert.equal(f.logouts, before + 2)
      assert.deepEqual(logins, [])
    })
    await t.test('连点只发一次手动登录，等待超时后停止轮询', async () => {
      await open()
      await guest(/已退出/)
      await clickMany()
      await page.waitForURL('**#approval')
      await wake(false)
      await page.clock.fastForward(61000)
      await guest(/超时/)
      const before = f.probes
      await wake()
      await page.clock.fastForward(3000)
      assert.equal(f.probes, before)
      assert.deepEqual(logins, [manualLogin])
      await page.reload()
      await guest(/超时/)
    })
    await t.test('外部浏览器仅手动登录，等待时取消可阻止迟到的成功', async () => {
      logins.length = reads.length = 0
      await open('', true)
      await guest(/^$/)
      assert.deepEqual(logins, [])
      await clickMany()
      await page.waitForURL('**#approval')
      assert.deepEqual(logins, ['/auth/login'])
      const hold = Promise.withResolvers()
      state.hold = hold.promise
      state.authenticated = true
      await Promise.all([page.waitForRequest('**/auth/session'), wake()])
      await page.locator(f.cancel).click()
      hold.resolve()
      await guest(/取消/)
      await wake()
      await page.clock.fastForward(65000)
      assert.deepEqual(reads, [])
      assert.deepEqual(logins, ['/auth/login'])
    })
    await t.test('容器禁写会话存储时，取消后重载仍不自动登录', async () => {
      state.authenticated = false
      logins.length = 0
      await page.addInitScript(() => {
        Storage.prototype.setItem = () => { throw new DOMException('Unavailable', 'QuotaExceededError') }
      })
      await open('?container=miniapp&auth=denied', true)
      await guest(/取消/)
      await page.reload()
      await guest(/取消/)
      assert.deepEqual(logins, [])
    })
    assert.deepEqual(f.errors, [])
  })
}
