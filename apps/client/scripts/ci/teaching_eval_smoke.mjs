// Offline acceptance of the production client. No browser profile, account or network required.
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const load = createRequire(process.env.PLAYWRIGHT_PACKAGE || new URL('../../../../identity-platform/e2e/package.json', import.meta.url))
const { chromium } = load('playwright')
const dist = resolve(process.env.CLIENT_DIST || fileURLToPath(new URL('../../dist', import.meta.url)))
const output = process.env.SCREENSHOT_DIR
const origin = 'http://tauri.localhost'
const browser = await chromium.launch({
  headless: true, executablePath: process.env.CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND']
})

async function scenario(width, height, mobile, colorScheme) {
  const context = await browser.newContext({
    viewport: { width, height }, locale: 'zh-CN', colorScheme, serviceWorkers: 'block',
    ...(mobile ? { userAgent: 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/106.0.0.0 Mobile Safari/537.36', hasTouch: true, isMobile: true } : {})
  })
  await context.route('**/*', async route => {
    const url = new URL(route.request().url())
    const path = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html'
    if (url.origin !== origin || /^(api|v2)\//.test(path)) return route.abort('blockedbyclient')
    const file = resolve(dist, path)
    if (!file.startsWith(dist + sep) || !existsSync(file)) return route.fulfill({ status: 404, body: '' })
    return route.fulfill({ path: file })
  })
  await context.addInitScript(() => {
    if (window.top !== window) return
    const sid = '2026000123'
    localStorage.setItem('hbu_session_native_owner', sid)
    localStorage.setItem('hbu_username', sid)
    localStorage.setItem('hbu_login_temporary', '0')
    localStorage.setItem('hbu_login_method', 'chaoxing')
    localStorage.setItem('hbu_login_session_token', 'local-fixture')
    localStorage.setItem('hbu_ui_settings_v2', JSON.stringify({ splashEnabled: false }))
    localStorage.setItem('hbu_app_locale', 'zh-CN')
    const example = {
      title: '期末教学质量评价', id: '9007199254740993', questionnaire_type: 2, questionnaire_status: 0,
      has_finished: 0, is_stop_send: 0, submit_count: 2, total_grant_count: 4,
      end_time: '2026/12/28 22:00', evaluate_obj_type: 9, already_type: 12
    }
    const items = [
      { ...example, title: '校园服务满意度调研', id: '1', questionnaire_type: 1, questionnaire_status: 1,
        end_time: '2026/10/08 17:30', submit_count: 0, total_grant_count: 1 },
      example,
      { ...example, title: '上学期课程评价', id: '3', has_finished: 1, questionnaire_status: 1,
        end_time: '2026/06/18 18:30', submit_count: 6, total_grant_count: 6 }
    ]
    const names = ['程序设计基础', '高等数学', '大学英语', '线性代数']
    window.fixture = { calls: [], links: [], mode: 'ok', wrongIdentity: false }
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: () => 1, unregisterCallback() {}, convertFileSrc: src => src,
      async invoke(command, args = {}) {
        const fixture = window.fixture
        if (command === 'restore_latest_session') return { student_id: sid, role: 'student' }
        if (command.startsWith('teaching_eval_')) {
          fixture.calls.push(command)
          if (args.studentId !== sid) fixture.wrongIdentity = true
          if (fixture.mode === 'error') return { success: false, error_code: 'need_login' }
          if (fixture.mode === 'empty') return { success: true, protocol_ready: true, items: [] }
          if (command === 'teaching_eval_list') return { success: true, protocol_ready: true, items }
          if (command === 'teaching_eval_form' && args.evalId === example.id) {
            const targets = names.map((name, i) => ({
              submit_status: [0, 1, 2, 2][i], already_object: { course_name: name, already_name: '示例教师', is_audit: Number(i === 3) }
            }))
            return { success: true, protocol_ready: true, items, detail: { eval_id: args.evalId, targets } }
          }
          throw new Error('Unexpected evaluation request')
        }
        if (command === 'plugin:shell|open') { fixture.links.push(args.path); return }
        return null
      }
    }
  })
  const page = await context.newPage()
  page.setDefaultTimeout(4500)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const $ = selector => page.locator(selector)
  async function shot(name) {
    if (!output) return
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.allSettled(document.getAnimations().filter(a => a.effect?.getComputedTiming().endTime <= 1100).map(a => a.finished))
    })
    mkdirSync(output, { recursive: true })
    await page.screenshot({ path: resolve(output, name + '-' + width + '.png') })
  }
  try {
    await page.goto(origin)
    await $('.dashboard-root').waitFor()
    const notice = $('.notice-confirm-overlay button').filter({ hasText: '我已知晓' })
    if (await notice.isVisible()) await notice.click()
    await $('.home-search-pill, .pocket-search').first().click()
    await $('.home-search-sheet input').fill('学生评教')
    await $('.home-search-sheet').getByText('学生评教', { exact: true }).first().click()
    await $('.te-row').first().waitFor()
    assert.equal(await $('.te-row').count(), 3)
    assert.match(await $('.te-row').first().innerText(), /期末教学质量评价/)
    await shot('list')
    await $('.te-row').first().click()
    await $('.te-targets').waitFor()
    assert.deepEqual(await $('.te-targets .te-badge').allTextContents(), ['未评', '已暂存', '已提交', '审核中'])
    await shot('detail')
    for (const el of ['.te-page', '.te-row', '.te-detail', '.t-modal__container', '.te-targets']) {
      assert.ok(await $(el).evaluateAll(nodes => nodes.every(el => el.scrollWidth <= el.clientWidth + 1)), el + ' overflow')
    }
    await $('.te-visit').click()
    await page.waitForFunction(() => window.fixture.links.length > 0)
    const url = new URL(await page.evaluate(() => window.fixture.links[0]))
    assert.equal(url.origin, 'https://newes.chaoxing.com')
    assert.equal(url.pathname, '/pj/frontv2/mobile/evaluate/ungrand')
    assert.equal(url.searchParams.get('questionnaireId'), '9007199254740993')
    await page.evaluate(() => {
      window.dispatchEvent(new Event('blur'))
      window.dispatchEvent(new Event('focus'))
    })
    await page.waitForFunction(() => window.fixture.calls.length === 3)
    await page.keyboard.press('Escape')
    await $('.te-detail').waitFor({ state: 'hidden' })
    await page.evaluate(() => { window.fixture.mode = 'error' })
    await $('.te-page .te-refresh').click()
    await $('.te-body [role="alert"]').waitFor()
    assert.match(await $('.te-body').innerText(), /登录已失效/)
    assert.equal(await $('.te-row').count(), 0)
    await shot('expired')
    await $('.te-intro .te-link').click()
    await page.waitForFunction(() => window.fixture.links.length === 2)
    assert.equal(await page.evaluate(() => window.fixture.links[1]), 'https://newes.chaoxing.com/pj/frontv2/evaluateList/whatIEvaluated?_CP_=pj')
    await page.evaluate(() => { window.fixture.mode = 'empty' })
    await $('.te-page .te-refresh').click()
    await page.getByText('暂无评教问卷', { exact: true }).waitFor()
    const state = await page.evaluate(() => window.fixture)
    assert.equal(state.wrongIdentity, false)
    assert.equal(state.calls.includes('teaching_eval_submit'), false)
    assert.deepEqual(errors, [])
    console.log('PASS', width, height, mobile ? 'Android viewport' : 'desktop viewport')
  } catch (error) {
    await shot('failure')
    console.log('errors', errors)
    throw error
  } finally {
    await context.close()
  }
}

try {
  await scenario(416, 750, false, 'light')
  await scenario(360, 700, true, 'dark')
} finally {
  await browser.close()
}
