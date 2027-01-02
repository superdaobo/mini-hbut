// 对构建产物执行的离线冒烟测试。复用 identity-platform/e2e 的 Playwright，无需启动后端。
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyAgenda, agendaScenario } from './home_agenda_smoke.mjs'
import { verifyRoutine } from './home_routine_smoke.mjs'
import { verifyMaterial } from './liquid_material_smoke.mjs'
import { assertNoGlassRenderer, verifyGlassKit, verifyGlassChoices, verifyLowMemory, verifyLightweightControls, verifyAndroidEffects } from './glass_kit_smoke.mjs'
import { verifyGlassFeedback } from './glass_feedback_smoke.mjs'
import { verifyGlassRoutes } from './glass_routes_smoke.mjs'
import { verifyAgendaGestures } from './agenda_gesture_smoke.mjs'
import { verifyOverlays } from './home_overlay_smoke.mjs'
import { verifyHomeLayouts } from './home_layout_smoke.mjs'
import { verifyProfiles } from './appearance_profile_smoke.mjs'
import { verifyAgendaQuestions } from './agenda_question_smoke.mjs'
import { verifyStudyPeriods } from './home_study_periods_smoke.mjs'

const load = createRequire(process.env.PLAYWRIGHT_PACKAGE || new URL('../../../../identity-platform/e2e/package.json', import.meta.url))
const { chromium } = load('playwright')
const dist = resolve(process.env.CLIENT_DIST || fileURLToPath(new URL('../../dist', import.meta.url)))
const output = process.env.SCREENSHOT_DIR
const origin = 'http://127.0.0.1:19847'
const chrome = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
  args: ['--disable-background-networking', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND']
})
const lens = '#mini-hbut-liquid-glass-filters'
const settingsKey = 'hbu_ui_settings_v2'
const labels = { 'zh-CN': '搜索服务', en: 'Search services', ja: '検索サービス' }

// A fresh context per scenario. Never use a developer's browser profile or a live backend.
async function scenario({ locale, width, height, settings, demo = true, colorScheme = 'light', at, webgl = true, mobile = false, deviceMemory = 4, userAgent }, check) {
  const context = await chrome.newContext({
    viewport: { width, height }, locale, colorScheme,
    isMobile: mobile, hasTouch: mobile, userAgent,
    timezoneId: 'Asia/Shanghai', serviceWorkers: 'block'
  })
  const errors = []
  if (mobile) await context.addInitScript(memory => {
    Object.defineProperty(navigator, 'hardwareConcurrency', { value: 4 })
    Object.defineProperty(navigator, 'deviceMemory', { value: memory })
  }, deviceMemory)
  if (!webgl) await context.addInitScript(() => {
    // Older WebViews also need the synchronous SVG texture path.
    Object.defineProperty(window, 'OffscreenCanvas', { value: undefined })
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (name, ...params) {
      return name === 'webgl2' ? null : getContext.call(this, name, ...params)
    }
  })
  const blocked = new Set()
  await context.route('**/*', async route => {
    const url = new URL(route.request().url())
    const path = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html'
    if (url.origin !== origin || /^(api|v2)\//.test(path)) {
      blocked.add(url.origin === origin ? 'backend' : url.host)
      return route.abort('blockedbyclient')
    }
    const file = resolve(dist, path)
    if (!file.startsWith(dist + sep) || !existsSync(file)) return route.fulfill({ status: 404, body: '' })
    return route.fulfill({ path: file })
  })
  await context.addInitScript(({ settingsKey, settings, locale, demo }) => {
    if (window.top !== window || sessionStorage.getItem('seeded')) return
    sessionStorage.setItem('seeded', '1')
    if (demo) {
      localStorage.setItem('hbu_test_account_session', '1')
      localStorage.setItem('hbu_login_method', 'test_account')
      localStorage.setItem('hbu_username', '2026000001')
      localStorage.setItem('hbu_demo_banner_dismissed', '1')
      localStorage.setItem('hbu_login_temporary', '0')
      localStorage.setItem('hbu_login_session_token', 'local-demo-fixture')
    } else {
      // A teacher returning on a device that last used the student-only entry.
      localStorage.setItem('hbu_login_role', 'teacher')
      localStorage.setItem('hbu_login_entry_mode', 'chaoxing')
      localStorage.setItem('hbu_remember', 'false')
      localStorage.setItem('hbu_cx_remember', 'true')
    }
    localStorage.setItem('hbu_app_locale', locale)
    localStorage.setItem(settingsKey, JSON.stringify({ splashEnabled: false, ...settings }))
  }, { settingsKey, settings, locale, demo })
  const page = await context.newPage()
  if (at) await page.clock.setFixedTime(new Date(at))
  page.setDefaultTimeout(6500)
  page.on('pageerror', error => errors.push(error.message))
  const $ = selector => page.locator(selector)
  const waitForHome = async () => {
    await $('.dashboard-root').waitFor()
    await page.waitForFunction(label => document.querySelector('.home-search-pill, .pocket-search')?.ariaLabel === label, labels[locale])
    assert.equal(await $('html').getAttribute('lang'), locale)
    await page.evaluate(() => document.fonts.ready.then(() => true))
  }
  const settle = async () => {
    await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      await Promise.allSettled(document.getAnimations()
        .filter(a => a.playState === 'running' && a.effect?.getComputedTiming().endTime <= 1800)
        .map(a => a.finished))
    })
  }
  const shot = async (name, moving = false) => {
    if (!output) return
    if (!moving) await settle()
    mkdirSync(output, { recursive: true })
    await page.screenshot({ path: resolve(output, name + '.png') })
  }
  const checkFit = async () => {
    const dimensions = await page.evaluate(() => {
      const app = document.querySelector('.app-viewport')
      const shell = document.querySelector('.app-shell')
      return [Math.abs(app.offsetHeight - innerHeight), shell.scrollWidth - shell.clientWidth]
    })
    assert.ok(dimensions.every(n => n <= 1), 'viewport or horizontal overflow: ' + dimensions)
  }
  const tab = async (index, selector) => {
    const item = $('.bottom-tab-bar :is(.tab-item,[role=tab])').nth(index)
    await item.click()
    await $(selector).first().waitFor()
    await settle()
    assert.ok(await item.evaluate(el => el.matches('[aria-current=page], [aria-selected=true]')))
    await checkFit()
  }
  const openSettings = async () => {
    await tab(3, '.me-view')
    await $('.me-view .grid-item').filter({ hasText: 'settings' }).first().click()
    await $('.appearance-picker').waitFor()
    await settle()
    await checkFit()
  }
  const waitForTheme = async (theme, active) => {
    await page.waitForFunction(({ theme, active, lens }) => {
      const { uiAppearance, uiLiquid } = document.documentElement.dataset
      return uiAppearance === theme && uiLiquid === (active ? 'on' : 'off') &&
        Boolean(document.querySelector(lens)) === active
    }, { theme, active, lens })
  }
  try {
    await page.goto(origin)
    await waitForHome()
    await settle()
    await checkFit()
    assert.doesNotMatch(await $('.dashboard-root').innerText(), /\b(?:home|schedule|teacher|settings|tab)\.[\w.]+/)
    await check({ page, $, openSettings, tab, shot, settle, checkFit, waitForHome, waitForTheme })
    assert.deepEqual(errors, [])
    if (demo) assert.deepEqual([...blocked], [], 'The offline demo must not contact external resources or a backend')
    console.log('PASS', locale, width, height, colorScheme, demo ? 'demo' : 'guest')
  } catch (error) {
    // A blocked frame can also time out the diagnostic screenshot. Keep the original failure.
    await shot('failure-' + locale, true).catch(() => {})
    if (errors.length) console.error(errors)
    throw error
  } finally {
    await context.close()
  }
}

async function verifyHome({ page, $, shot, settle }) {
  assert.equal(await $('.home-demo-status').count(), 1)
  assert.equal(await $('.home-area-user .session-status-btn').count(), 0)
  await shot('home')
  await $('.home-directory-bar button').first().click()
  await $('.home-all-features').waitFor()
  await shot('directory')
  const shell = $('.app-shell')
  assert.ok(await shell.evaluate(el => el.scrollHeight > el.clientHeight))
  await $('.home-weather-pill').first().click()
  await $('.weather-detail-panel').waitFor()
  await settle()
  const top = await shell.evaluate(el => el.scrollTop)
  assert.equal(await shell.evaluate(el => getComputedStyle(el).overflowY), 'hidden')
  await page.mouse.move(190, 380)
  await page.mouse.wheel(0, 620)
  await settle()
  assert.equal(await shell.evaluate(el => el.scrollTop), top)
  await shot('weather')
  assert.equal(await page.evaluate(() => window.dispatchEvent(new CustomEvent('hbu-overlay-back', { cancelable: true }))), false)
  await $('.weather-detail-panel').waitFor({ state: 'hidden' })
  assert.notEqual(await shell.evaluate(el => getComputedStyle(el).overflowY), 'hidden')
  await $('.home-search-pill').click()
  await $('.home-answer-chips button').first().waitFor()
  await shot('search')
  const input = $('.home-search-sheet input')
  await input.fill('成绩')
  const grades = $('.home-answer b').first()
  await grades.waitFor()
  assert.equal(await grades.innerText(), '•••')
  await shot('grades')
  await $('.answer-visibility').click()
  assert.notEqual(await grades.innerText(), '•••')
  await page.keyboard.press('Escape')
  await $('.home-search-sheet').waitFor({ state: 'hidden' })
  await page.keyboard.press('Control+k')
  await input.fill('成绩')
  assert.equal(await grades.innerText(), '•••')
  await page.keyboard.press('Escape')
  await $('.home-search-sheet').waitFor({ state: 'hidden' })
}

async function verifyStudyDraft({ page, $, waitForHome, shot, settle, checkFit }) {
  const draft = $('#study-draft-text')
  const userRows = $('.cdx-msg.user')
  const open = async () => {
    await $('.home-search-pill').click()
    await $('.home-search-sheet input').fill('考试')
    await $('.answer-plan').click()
    await draft.waitFor()
    await settle()
    const copy = await draft.inputValue()
    assert.match(await $('#study-draft-note').innerText(), /演示时间.*本机模拟/)
    assert.match(copy, /\d\d:\d\d/)
    assert.doesNotMatch(copy, /数据结构|计算机|二教|2026000001/)
    assert.equal(await userRows.count(), 0, 'draft sent without confirmation')
    await checkFit()
  }
  await open()
  await shot('lg-study')
  await draft.fill(' ')
  assert.ok(await $('.draft-send').isDisabled())
  await draft.fill('discard-this-draft')
  await $('.draft-cancel').click()
  await draft.waitFor({ state: 'hidden' })
  assert.equal(await $('.cdx-composer .cdx-textarea').inputValue(), '')
  assert.equal(await userRows.count(), 0)
  await $('.cdx-topbar').getByRole('button', { name: '返回', exact: true }).click()
  await waitForHome()
  await open()
  assert.ok(!await page.evaluate(() => JSON.stringify(localStorage).includes('discard-this-draft')))
  await $('.draft-source').click()
  await $('.exam-page').waitFor()
  await draft.waitFor({ state: 'hidden' })
  await shot('lg-exams')
  await verifySemesterPicker({ page, $, shot, settle })
}

async function verifySemesterPicker({ page, $, shot, settle }) {
  const trigger = $('.exam-page .ios26-select-trigger')
  const shell = $('.app-shell')
  const overflow = () => shell.evaluate(el => getComputedStyle(el).overflowY)
  const before = await overflow()
  const dialog = page.getByRole('dialog', { name: '选择学期' })
  assert.equal(await $('.exam-page').getByText('arrow_drop_down').count(), 0)
  await trigger.click()
  await dialog.waitFor()
  await settle()
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true')
  assert.equal(await overflow(), 'hidden')
  assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)))
  await shot('lg-terms')
  const top = await shell.evaluate(el => el.scrollTop)
  await page.mouse.move(120, 90)
  await page.mouse.wheel(0, 400)
  await settle()
  assert.equal(await shell.evaluate(el => el.scrollTop), top)
  assert.equal(await page.evaluate(() => window.dispatchEvent(new Event('hbu-overlay-back', { cancelable: true }))), false)
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await overflow(), before)
  assert.ok(await trigger.evaluate(el => document.activeElement === el))
  await page.keyboard.press('Enter')
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
  assert.equal(await overflow(), before)
}

async function verifyStudySend({ $, waitForHome, settle, checkFit, shot }, locale) {
  await waitForHome()
  await $('.home-search-pill').click()
  await $('.home-search-sheet input').fill(locale === 'en' ? 'Exams' : '試験')
  await $('.answer-plan').click()
  await $('#study-draft-text').fill('edited ![plain text](https://example.invalid/fixture)')
  await shot('compact-study-' + locale)
  await $('.draft-send').click()
  await $('.cdx-composer textarea:enabled').waitFor()
  const replies = $('.cdx-msg.assistant .cdx-prose:not(.streaming)')
  await replies.last().waitFor()
  await settle()
  const prompt = $('.cdx-msg.user .cdx-user-text')
  assert.match(await prompt.last().innerText(), /^edited !/)
  assert.equal(await prompt.locator('img').count(), 0)
  assert.match(await replies.last().innerText(), locale === 'en' ? /Demo accounts/ : /デモアカウント/)
  assert.equal(await replies.locator('img').count(), 0)
  assert.ok(await $('.cdx-send-btn').evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.clientHeight < 56))
  await checkFit()
}

async function verifyLayout({ page, $, waitForHome, shot, settle }) {
  const list = $('.workspace-order')
  const group = name => $('[data-order-group="' + name + '"]')
  const row = key => $('[data-order-key="' + key + '"]')
  const order = name => group(name).locator('li').evaluateAll(rows => rows.map(el => el.dataset.orderKey))
  const open = async () => {
    if (!await $('.home-layout-link').isVisible()) await $('.home-directory-bar button').first().click()
    await $('.home-layout-link').click()
    await list.waitFor()
    await settle()
    assert.equal(await $('.app-shell').evaluate(el => getComputedStyle(el).overflowY), 'hidden')
    assert.ok(await list.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  }
  const closed = async () => {
    await list.waitFor({ state: 'hidden' })
    assert.notEqual(await $('.app-shell').evaluate(el => getComputedStyle(el).overflowY), 'hidden')
  }
  const home = ['today_panel', 'module_grid']
  await open()
  assert.deepEqual(await order('widgets'), home)
  await shot('layout')
  const drag = await row('today_panel').locator('.handle').boundingBox()
  const target = await row('module_grid').boundingBox()
  await page.mouse.move(drag.x + 12, drag.y + 12)
  await page.mouse.down()
  await page.mouse.move(drag.x + 12, target.y + target.height / 2, { steps: 8 })
  await page.mouse.up()
  assert.deepEqual(await order('widgets'), [...home].reverse())
  await $('[data-order-cancel]').click()
  await closed()
  await open()
  assert.deepEqual(await order('widgets'), home)
  await row('today_panel').locator('.down').press('ArrowDown')
  await row('grades').locator('.down').click()
  await $('[data-workspace-tab="notifications"]').click()
  const channels = await order('channels')
  assert.ok(channels.includes('chaoxing_inbox') && channels.includes('school_inbox'))
  assert.ok((await group('channels').locator('.order-title').allTextContents()).every(t => t && !t.includes('.')))
  await group('channels').locator('.down').first().click()
  assert.notDeepEqual(await order('channels'), channels)
  await $('[data-order-reset]').click()
  assert.deepEqual(await order('channels'), channels)
  await shot('layout-channels')
  await $('[data-order-save]').click()
  await closed()
  await page.reload()
  await waitForHome()
  await $('.dashboard-main.is-tools-first').waitFor()
  await open()
  assert.deepEqual(await order('widgets'), [...home].reverse())
  assert.deepEqual((await order('home.cat.academic')).slice(0, 2), ['grade_distribution', 'grades'])
  await $('[data-order-reset]').click()
  assert.deepEqual(await order('widgets'), home)
  await page.keyboard.press('Escape')
  await closed()
  await open()
  assert.deepEqual(await order('widgets'), [...home].reverse())
  await $('[data-order-reset]').click()
  await $('[data-order-save]').click()
  await closed()
  await $('.dashboard-main:not(.is-tools-first)').waitFor()
  await $('.home-directory-bar button').first().click()
  await $('.home-all-features').waitFor({ state: 'hidden' })
}

async function verifyCourseHub({ $, page, waitForHome, settle, checkFit, shot }, locale) {
  const [hub, works, exams] = {
    'zh-CN': ['课程中心', '我的作业', '我的考试'],
    en: ['Course Hub', 'My assignments', 'My exams'],
    ja: ['コースセンター', '自分の課題', '自分の試験']
  }[locale]
  await $('.home-search-pill').click()
  await $('.home-search-sheet input').fill('xxt')
  await $('.home-search-sheet').getByText(hub, { exact: true }).click()
  await $('.cx-hub .row-card.course').first().waitFor()
  const quick = $('.cx-hub .quick-card__body')
  await quick.nth(1).filter({ hasText: /\d\d:\d\d/ }).waitFor()
  assert.equal(await quick.count(), 2)
  assert.ok(await $('.cx-hub .quick-card strong').evaluateAll(titles => titles.every(title =>
    title.offsetHeight <= parseFloat(getComputedStyle(title).lineHeight) + 1)), 'Quick title should fit on one line')
  assert.ok(await quick.evaluateAll(rows => rows.every(row =>
    row.scrollWidth <= row.clientWidth + 1 && /\d\d:\d\d/.test(row.textContent))))
  assert.equal(await $('.cx-hub').evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)')
  assert.match(await $('.cx-hub .hero').evaluate(el => getComputedStyle(el).backgroundImage), /gradient/)
  await checkFit()
  await shot('lg-hub-' + locale)
  for (const [kind, title] of [['work', works], ['exam', exams]]) {
    await $('.cx-hub .quick-card.' + kind).click()
    const task = $('.cx-hub .task-card')
    await task.waitFor()
    assert.equal(await $('.cx-hub header h1').evaluate(el => el.lastChild.textContent.trim()), title)
    assert.equal(await $('.cx-hub .notice-panel button').count(), 0)
    await $('.cx-hub .task-head button').click()
    await task.click()
    await $('.t-modal__container .notice-warn').waitFor()
    assert.equal(await $('.t-modal__container .t-modal__footer button').count(), 1)
    await checkFit()
    await shot('lg-hub-' + kind + '-' + locale)
    await $('.t-modal__close').click()
    await $('.t-modal__container').waitFor({ state: 'hidden' })
    await $('.cx-hub header button').first().click()
    await $('.cx-hub .quick-card.work').waitFor()
  }
  await $('.cx-hub header button').first().click()
  await waitForHome()
  await settle()
  const due = $('.focus-row[data-kind="chaoxing_hub"]')
  await due.waitFor()
  assert.ok(await $('.home-focus .focus-row').count() <= 2)
  assert.match(await due.innerText(), /\d\d:\d\d/)
  assert.doesNotMatch(await due.innerText(), /需求分析练习|软件工程导论|home\.focus\./)
  await checkFit()
  await shot('lg-deadline-' + locale)
  const verifyDirectList = async () => {
    await $('.cx-hub .task-card').first().waitFor()
    assert.equal(await $('.cx-hub header h1').evaluate(el => el.lastChild.textContent.trim()), works)
    await $('.cx-hub header button').first().click()
    await $('.cx-hub .quick-card.work').waitFor()
    await $('.cx-hub header button').first().click()
    await waitForHome()
    await settle()
  }
  await due.locator('.focus-open').click()
  await verifyDirectList()
  await due.locator('.focus-options').click()
  await $('.focus-actions button').first().click()
  await due.waitFor({ state: 'hidden' })
  // 静默仅作用于提醒，主动查询仍可直答，不显示作业原文。
  await $('.home-search-pill').click()
  await $('.home-search-sheet input').fill({ 'zh-CN': '作业什么时候交', en: 'homework', ja: '課題の締切' }[locale])
  await $('.home-answer .answer-line').waitFor()
  assert.match(await $('.home-answer').innerText(), /\d\d:\d\d/)
  assert.doesNotMatch(await $('.home-answer').innerText(), /需求分析练习|软件工程导论|home\.focus\./)
  await checkFit()
  await shot('lg-ask-deadline-' + locale)
  if (locale === 'zh-CN') await page.keyboard.press('Enter')
  else await $('.home-answer .answer-open').click()
  await $('.home-search-sheet').waitFor({ state: 'hidden' })
  await verifyDirectList()
  await due.waitFor({ state: 'hidden' })
}

async function verifyQuickPages({ $, waitForHome, settle, shot, checkFit }) {
  const pages = [
    ['.grade-view', '.grade-filter-card', 'grades'],
    ['.exam-page', '.academic-panel', 'exam'],
    ['.classroom-page', '.academic-panel', 'classroom'],
    ['.electricity-page', '.glass-card', 'electricity'],
    ['.ranking-page', '.academic-panel', 'ranking']
  ]
  for (const [index, [selector, panel, name]] of pages.entries()) {
    await $('.home-quick-list > *').nth(index).click()
    const view = $(selector)
    const card = view.locator(panel).first()
    await card.waitFor()
    await settle()
    assert.equal(await view.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)', selector)
    assert.match(await card.evaluate(el => getComputedStyle(el).backgroundImage), /gradient/, selector)
    assert.equal(await card.evaluate(el => getComputedStyle(el).backdropFilter), 'none', selector)
    if (name === 'classroom') {
      await view.getByRole('button', { name: /下午/ }).click()
      await view.getByRole('button', { name: '第一教学楼' }).click()
      await view.getByRole('button', { name: '查询空教室' }).click()
      await view.locator('.classroom-result-meta').filter({ hasText: '第5,6,7,8节' }).waitFor()
      await view.getByTestId('classroom-count-label').filter({ hasText: '3 个空教室' }).waitFor()
      assert.equal(await view.getByTestId('classroom-badge-free').count(), 3)
    }
    await checkFit()
    await shot('lg-' + name + '-night')
    if (name === 'electricity') {
      await verifyMeterChart(view, checkFit, settle, shot, 'night')
    }
    await view.locator('header button').first().click()
    await waitForHome()
    await settle()
  }
}

async function verifyMeterChart(view, checkFit, settle, shot, suffix) {
  const chart = view.locator('.usage-card')
  const selectors = chart.locator('.meter-switch button')
  const estimate = chart.locator('.meter-forecast strong')
  await estimate.waitFor()
  await chart.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await settle()
  assert.equal(await selectors.count(), 2)
  const checked = await selectors.first().getAttribute('role') === 'radio' ? 'aria-checked' : 'aria-pressed'
  assert.equal(await selectors.first().getAttribute(checked), 'true')
  const light = await estimate.innerText()
  assert.ok(light.length)
  const values = chart.locator('.ibar-week.ready .ibar-val')
  assert.equal(await values.count(), 7)
  const bars = chart.getByRole('option')
  await bars.last().press('Home')
  assert.equal(await bars.first().getAttribute('aria-selected'), 'true')
  await bars.first().press('End')
  assert.equal(await bars.last().getAttribute('aria-selected'), 'true')
  const width = await chart.locator('.ibar-week').evaluate(el => el.scrollWidth - el.clientWidth)
  assert.ok(width <= 1, 'the full week must fit without horizontal scrolling')
  assert.match(await chart.evaluate(el => getComputedStyle(el).backgroundImage), /gradient/)
  await checkFit()
  await shot('lg-meters-light-' + suffix)
  await selectors.last().click()
  await settle()
  assert.equal(await selectors.last().getAttribute(checked), 'true')
  assert.notEqual(await estimate.innerText(), light)
  assert.equal(await values.count(), 7)
  await checkFit()
  await shot('lg-meters-air-' + suffix)
  await chart.locator('.util-card-head .seg button').last().click()
  await settle()
  assert.equal(await chart.locator('.ibar.ready .ibar-col').count(), 6)
  assert.equal(await chart.locator('.ibar-week').count(), 0)
  await selectors.first().click()
  await settle()
  assert.equal(await estimate.innerText(), light)
  assert.equal(await chart.locator('.ibar-col').count(), 6)
  const rule = await view.page().addStyleTag({ content: '.usage-card * { animation: none !important }' })
  try {
    await chart.locator('.util-card-head .seg button').first().click()
    await settle()
    assert.equal(await values.count(), 7)
    assert.ok(await bars.evaluateAll(items => items.every(el =>
      getComputedStyle(el).opacity === '1' && el.querySelector('.ibar-fill').offsetHeight > 0)))
  } finally {
    await rule.evaluate(el => el.remove())
  }
}

async function verifyGlass(tools) {
  const { page, $, shot, openSettings, waitForTheme, waitForHome, tab, settle, checkFit } = tools
  const reloadSettingsAndReturn = async (theme, active) => {
    // Reload retains the settings deep link. The demo is seeded only on first launch.
    await page.reload()
    await waitForTheme(theme, active)
    const selected = $('[data-appearance="' + theme + '"] input')
    await selected.waitFor()
    assert.ok(await selected.isChecked())
    await $('.settings-page-header button').click()
    await $('.me-view').waitFor()
    await tab(0, '.dashboard-root')
    await waitForHome()
  }
  await waitForTheme('classic', false)
  await assertNoGlassRenderer(page)
  await verifyHome(tools)
  await verifyLayout(tools)
  await openSettings()
  await shot('pick')
  await $('[data-appearance="liquid-glass"] input').check()
  await waitForTheme('liquid-glass', true)
  await shot('pick-lg')
  await reloadSettingsAndReturn('liquid-glass', true)
  await shot('lg-home')
  assert.equal(await $(lens).count(), 1)

  const dock = $('.bottom-tab-bar')
  const box = await dock.boundingBox()
  const x = index => box.x + 6 + (box.width - 12) * ((index + .5) / 4)
  const y = box.y + box.height / 2
  await page.mouse.move(x(0), y)
  await page.mouse.down()
  await page.mouse.move(x(2), y, { steps: 12 })
  await $('.bottom-tab-bar.is-liquid-dragging .tab-liquid-lens-body, .kit-dock [data-glass-moving]').waitFor()
  await shot('lg-drag', true)
  await page.mouse.up()
  await $('.notification-view').waitFor()
  await $('.bottom-tab-bar.is-liquid-engaged').waitFor({ state: 'hidden' })
  assert.equal(await dock.evaluate(el => el.classList.contains('kit-dock')
    ? [...el.querySelectorAll('[role=tab]')].findIndex(tab => tab.ariaSelected === 'true')
    : parseFloat(el.style.getPropertyValue('--lg-pill-x'))), 2)
  await shot('lg-notifications')
  await page.keyboard.press('Control+k')
  await $('.home-search-sheet input').waitFor()
  await shot('lg-search')
  await page.keyboard.press('Escape')
  await $('.home-search-sheet').waitFor({ state: 'hidden' })
  await tab(1, '.schedule-view')
  await page.waitForFunction(() => {
    const today = document.querySelector('.schedule-view .day-col.is-today .day-num')
    return today && Number(today.textContent) === new Date().getDate()
  })
  await shot('lg-schedule')
  await tab(3, '.me-view')
  await shot('lg-me')
  await tab(0, '.dashboard-root')
  await page.emulateMedia({ colorScheme: 'dark' })
  await $('html.dark').waitFor()
  await shot('lg-dark')
  await verifyQuickPages(tools)
  await verifyCourseHub(tools, 'zh-CN')
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await waitForTheme('liquid-glass', false)
  await shot('lg-lightweight')
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' })
  await waitForTheme('liquid-glass', true)
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.waitForFunction(() => Math.abs(document.querySelector('.app-viewport').offsetHeight - innerHeight) <= 1)
  await settle()
  await checkFit()
  await shot('lg-wide')
  await openSettings()
  await $('[data-appearance="classic"] input').check()
  await waitForTheme('classic', false)
  await reloadSettingsAndReturn('classic', false)
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), settingsKey)
  assert.deepEqual(saved.profile, { navStyle: 'floating', density: 'balanced' })
  assert.equal(saved.motionScale, 1.1)
  assert.equal(saved.splashEnabled, false)
}

async function verifyLoginLayout({ page, $, settle, shot }, locale) {
  const roles = $('.login-container .role-switch button')
  const providers = $('.login-container .entry-switch:not(.role-switch) button')
  const terms = $('.login-agreement input')
  const verify = async mode => {
    await settle()
    const fit = await page.evaluate(() => {
      const dock = document.querySelector('.bottom-tab-bar').getBoundingClientRect()
      const actions = document.querySelector('.login-actions').getBoundingClientRect()
      const terms = document.querySelector('.login-agreement').getBoundingClientRect()
      const form = document.querySelector('.login-container')
      return {
        clear: actions.bottom + 4 <= dock.top,
        ordered: terms.top >= 0 && terms.bottom <= actions.top,
        fits: form.scrollWidth <= form.clientWidth + 1,
        labels: [...form.querySelectorAll('.input-group input')].every(input => input.labels?.length)
      }
    })
    assert.deepEqual(fit, { clear: true, ordered: true, fits: true, labels: true }, locale + '/' + mode)
  }
  const verifySizes = async mode => {
    const original = page.viewportSize()
    await verify(mode)
    await page.setViewportSize({ width: 320, height: 568 })
    await verify(mode + '/short')
    await page.setViewportSize(original)
    await settle()
  }
  await verifySizes('teacher')
  await roles.first().click()
  await providers.last().waitFor()
  await verifySizes('chaoxing')
  await providers.first().click()
  await verifySizes('portal')
  await shot('login-' + locale)
  assert.equal(await providers.first().getAttribute('aria-pressed'), 'true')
  const wasChecked = await terms.isChecked()
  await terms.press('Space')
  assert.equal(await terms.isChecked(), !wasChecked)
  await $('.login-agreement button').last().click()
  await $('.legal-tabs button:last-child.active').waitFor()
  assert.equal(await terms.isChecked(), !wasChecked)
}

async function verifyChineseAppearance() {
  await scenario({ locale: 'zh-CN', width: 390, height: 844,
    settings: { appearanceTheme: 'classic', profile: { cardStyle: 'liquid' }, motionScale: 1.1 } }, verifyGlass)
  await scenario({ locale: 'zh-CN', width: 390, height: 844,
    settings: { appearanceTheme: 'liquid-glass' } }, verifyStudyDraft)
  await scenario({ locale: 'zh-CN', width: 390, height: 844, settings: {}, demo: false },
    async tools => {
      const { page, $, settle } = tools
      const notice = $('.notice-confirm-actions .btn-primary')
      if (await notice.isVisible()) await notice.click()
      await $('.home-area-user button').filter({ hasText: '去登录' }).click()
      await $('.me-view input[type="password"]').first().waitFor()
      await settle()
      assert.ok(!await page.getByText('请先在个人中心登录', { exact: true }).isVisible())
      const roles = $('.login-container .role-switch button')
      const provider = $('.login-container .entry-switch:not(.role-switch) button')
      const remember = $('.login-container input[type="checkbox"]').first()
      assert.equal(await provider.count(), 0)
      assert.equal(await $('.login-container .input-group label').first().innerText(), '工号')
      assert.equal(await remember.isChecked(), false)
      await roles.first().click()
      await provider.last().waitFor()
      assert.equal(await $('.login-container .input-group label').first().innerText(), '学习通账号')
      assert.equal(await remember.isChecked(), true)
      await provider.first().click()
      assert.equal(await remember.isChecked(), false)
      await provider.last().click()
      await roles.last().click()
      assert.equal(await page.evaluate(() => localStorage.getItem('hbu_login_entry_mode')), 'chaoxing')
      assert.equal(await remember.isChecked(), false)
      await verifyLoginLayout(tools, 'zh-CN')
    })
}

async function verifyOtherHomeScenarios(only) {
  if (!only || only === '--appearance-zh-CN') await verifyChineseAppearance()
  for (const locale of ['en', 'ja']) {
    if (only && only !== '--appearance-' + locale) continue
    await scenario({ locale, width: 320, height: 655, colorScheme: locale === 'en' ? 'dark' : 'light',
      settings: { appearanceTheme: 'liquid-glass' }, demo: false }, async tools => {
      const notice = tools.$('.notice-confirm-actions .btn-primary')
      if (await notice.isVisible()) await notice.click()
      await tools.tab(3, '.login-container')
      await verifyLoginLayout(tools, locale)
    })
    await scenario({ locale, width: 320, height: 655, colorScheme: locale === 'en' ? 'dark' : 'light',
      settings: { appearanceTheme: 'liquid-glass', visualEffects: 'reduced' } },
    async tools => {
      const { page, $, openSettings, waitForTheme, shot, tab } = tools
      await waitForTheme('liquid-glass', false)
      await shot('compact-' + locale)
      await $('.home-weather-pill').first().click()
      const panel = $('.weather-detail-panel')
      await panel.waitFor()
      await shot('compact-weather-' + locale)
      const copy = await panel.innerText()
      assert.ok(copy.includes(locale === 'en' ? 'SE Force 2' : '南東の風 風力2'))
      assert.ok(!copy.includes('home.weather.'))
      assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      assert.ok(await $('.weather-range').first().evaluate(el => el.clientWidth >= 20))
      const low = await $('.weather-reading').first().evaluate(el => getComputedStyle(el).color)
      assert.equal(low, locale === 'en' ? 'rgb(45, 212, 191)' : 'rgb(15, 118, 110)')
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'hidden' })
      await openSettings()
      await shot('compact-picker-' + locale)
      await $('.settings-page-header button').click()
      await $('.me-view').waitFor()
      await tab(0, '.dashboard-root')
      await $('.home-quick-list > *').nth(3).click()
      const meterView = $('.electricity-page')
      await verifyMeterChart(meterView, tools.checkFit, tools.settle, shot, 'compact-' + locale)
      await meterView.locator('header button').first().click()
      await tools.waitForHome()
      await tools.settle()
      await verifyCourseHub(tools, locale)
      await verifyStudySend(tools, locale)
    })
  }
}

try {
  const only = process.argv.find(arg => [
    '--agenda', '--routine', '--material', '--gestures', '--overlays', '--layouts', '--profiles', '--questions', '--study',
    '--appearance-zh-CN', '--appearance-en', '--appearance-ja', '--glass-kit', '--glass-choices', '--glass-feedback', '--glass-routes'
  ].includes(arg))
  const morning = { ...agendaScenario, at: '2026-12-11T10:07:00+08:00' }
  if (!only || only === '--agenda') await scenario(agendaScenario, verifyAgenda)
  if (!only || only === '--routine') await scenario(morning, verifyRoutine)
  if (!only || only === '--layouts') await verifyHomeLayouts(scenario)
  if (!only || only === '--profiles') await verifyProfiles(scenario)
  if (!only || only === '--questions') await verifyAgendaQuestions(scenario)
  if (!only || only === '--study') await verifyStudyPeriods(scenario)
  if (!only || only === '--material') await scenario({ ...morning, webgl: false }, verifyMaterial)
  const glassSettings = { ...morning.settings, visualEffects: 'standard' }
  if (!only || only === '--glass-kit') await scenario({ ...morning, settings: glassSettings }, verifyGlassKit)
  if (!only || only === '--glass-feedback') {
    await scenario({ ...morning, height: 600, colorScheme: 'dark',
      settings: { ...glassSettings, homeLayout: 'glance' } }, verifyGlassFeedback)
  }
  if (!only || only === '--glass-routes') {
    await scenario({ ...morning, mobile: true, settings: { ...glassSettings, homeLayout: 'glance' } }, verifyGlassRoutes)
  }
  if (!only || only === '--glass-choices') {
    await scenario({ ...morning, width: 450, height: 772, mobile: true,
      userAgent: 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Version/4.0 Chrome/113.0.0.0 Mobile Safari/537.36',
      settings: { ...morning.settings, visualEffects: 'auto', homeLayout: 'glance' } }, verifyAndroidEffects)
    await scenario({ ...morning, mobile: true, settings: { ...glassSettings, homeLayout: 'pocket' } }, verifyGlassChoices)
    await scenario({ ...morning, width: 360, height: 740, mobile: true,
      settings: { ...morning.settings, visualEffects: 'auto', homeLayout: 'pocket' } }, verifyLowMemory)
    await scenario({ ...morning, width: 400, height: 710, mobile: true, deviceMemory: 2,
      settings: { ...morning.settings, visualEffects: 'auto', homeLayout: 'glance' } }, verifyLightweightControls)
  }
  if (!only || only === '--overlays') {
    await scenario({ ...morning, width: 320, height: 600 }, verifyOverlays)
    await scenario({ ...morning, colorScheme: 'dark' }, verifyOverlays)
  }
  if (!only || only === '--gestures') {
    await scenario({ ...agendaScenario, width: 320, height: 600 }, verifyAgendaGestures)
  }
  if (!only || only.startsWith('--appearance-')) await verifyOtherHomeScenarios(only)
} finally {
  await chrome.close()
}
