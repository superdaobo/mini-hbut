import assert from 'node:assert/strict'

// The browser owns vertical panning and may cancel a horizontal gesture.
// Send touch events through Chromium so it also generates compatibility clicks.
async function swipe(page, track, from, to, during, cancel = false) {
  const box = await track.boundingBox()
  const session = await page.context().newCDPSession(page)
  const touch = (type, x) => session.send('Input.dispatchTouchEvent', {
    type, touchPoints: x === undefined ? [] : [{ x: box.x + x * box.width, y: box.y + box.height / 2 }]
  })
  try {
    await touch('touchStart', from)
    for (let i = 1; i <= 8; i++) await touch('touchMove', from + (to - from) * i / 8)
    await during()
    await touch(cancel ? 'touchCancel' : 'touchEnd')
  } finally {
    await session.detach()
  }
}

// Exercise the actual shipped shaders on a demo account, independently of
// the no-WebGL and reduced-transparency cases in liquid_material_smoke.
export async function verifyGlassKit({ page, $, shot, settle, checkFit, tab, openSettings }) {
  const bar = $('.kit-dock [role=tablist]')
  // A cold D3D shader can take several seconds to compile in the background.
  // Only wait longer for promotion. User actions keep the normal timeout.
  await $('.kit-dock [role=tablist][data-glass-ready]').waitFor({ timeout: 23000 })
  const tabs = bar.getByRole('tab')
  const initialBar = await bar.elementHandle()
  // 在滚动和切页之间也要保持第一张画布。只等最终静止帧会漏掉中途的白闪。
  const continuity = await bar.evaluateHandle(el => {
    const canvas = el.querySelector('canvas')
    const stage = document.querySelector('.view-transition-root')
    const state = { resets: 0, overlaps: 0, canvas, observer: new MutationObserver(entries => {
      for (const entry of entries) if (entry.oldValue !== null) state.resets++
    }), pages: new MutationObserver(() => {
      if (stage.querySelector(':scope > [data-tab-exit][inert][data-glass-skip]') && stage.querySelector(':scope > :not([inert])')) {
        state.overlaps++
      }
    }) }
    state.observer.observe(el, { attributes: true, attributeOldValue: true, attributeFilter: ['data-glass-ready'] })
    state.pages.observe(stage, { childList: true })
    return state
  })
  assert.equal(await tabs.count(), 4)
  await $('.home-search-pill[data-glass-ready]').waitFor()
  await $('.home-weather-pill[data-glass-ready]').waitFor()
  await $('.home-bell[data-glass-ready]').waitFor()
  const settledBar = () => page.waitForFunction(() => {
    const bar = document.querySelector('.kit-dock [data-glass-ready]')
    return bar && !bar.hasAttribute('data-glass-moving')
  })
  await settledBar()
  await shot('glass-home')
  assert.equal(await $('.bottom-tab-bar').count(), 1)
  assert.equal(await $('.bottom-tab-bar button').count(), 4)
  const selected = async index => {
    await page.waitForFunction(i => document.querySelectorAll('.kit-dock [role=tab]')[i]?.ariaSelected === 'true', index)
    assert.ok(await initialBar.evaluate(el => el.isConnected), 'Switching tabs must preserve the same glass bar')
    assert.equal(await tabs.nth(index).evaluate(el =>
      document.getElementById(el.getAttribute('aria-controls'))?.getAttribute('aria-owns')), 'app-view-content')
    assert.equal(await $('.kit-dock [tabindex="0"]').count(), 1)
    await checkFit()
  }
  await selected(0)
  const box = await bar.boundingBox()
  assert.equal(box.height, 62)
  const x = index => box.x + 8 + (box.width - 16) * (index + .5) / 4
  const y = box.y + box.height / 2
  for (const reason of ['Escape', 'blur', 'leave']) {
    await page.mouse.move(x(1), y)
    await page.mouse.down()
    if (reason === 'leave') await page.mouse.move(x(1), box.y - 60, { steps: 4 })
    if (reason === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    if (reason === 'Escape') await page.keyboard.press('Escape')
    await page.mouse.up()
    await settledBar()
    await selected(0)
  }
  await page.mouse.move(x(0), y)
  await page.mouse.down()
  await page.mouse.move(x(1.4), y, { steps: 7 })
  await page.waitForFunction(() => {
    const lens = document.querySelector('.kit-dock [data-glass-moving] > canvas:last-child')
    return lens?.width > 300 && Number(lens.style.opacity) > .8
  })
  await shot('glass-drag', true)
  await page.mouse.move(x(1), y, { steps: 4 })
  await page.mouse.up()
  await $('.schedule-view').waitFor()
  await selected(1)
  const picker = $('.schedule-topbar .ios26-select-trigger')
  await $('.schedule-topbar .menu-btn[data-glass-ready]').waitFor()
  await $('.schedule-topbar .ios26-select-trigger[data-glass-ready]').waitFor()
  await settle()
  await settledBar()
  await shot('glass-schedule')
  const original = await picker.innerText()
  await picker.click()
  const grid = $('.ios26-select-sheet .value-grid')
  await $('.ios26-select-sheet .glass-sheet-optic[data-glass-ready]').waitFor()
  await settle()
  await shot('glass-week-picker')
  const active = grid.getByRole('button', { pressed: true })
  assert.equal(await active.innerText(), '8')
  assert.equal(await active.evaluate(el => document.activeElement === el), true)
  assert.equal(await grid.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
  await page.keyboard.press('ArrowUp')
  assert.equal(await grid.locator(':focus').innerText(), '3')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowLeft')
  const week = $('.ios26-select-sheet').getByRole('button', { name: '第7周', exact: true })
  assert.equal(await week.evaluate(el => document.activeElement === el), true)
  assert.equal(await picker.innerText(), original, 'Moving focus alone must not select a week')
  await week.click()
  await $('.ios26-select-sheet').waitFor({ state: 'hidden' })
  assert.equal(await picker.evaluate(el => document.activeElement === el && !el.hasAttribute('data-sheet-lifted')), true)
  assert.notEqual(await picker.innerText(), original)
  const reset = $('.jump-current-glass button[data-glass-ready]')
  await reset.waitFor()
  const weekSettled = () => page.waitForFunction(() => {
    const grid = document.querySelector('.timetable-container')
    return grid && getComputedStyle(grid).opacity === '1' && !grid.getAnimations().length &&
      !document.querySelector('.timetable-container[class*="-leave-"]')
  })
  await weekSettled()
  await shot('glass-previous-week')
  await reset.click()
  await reset.waitFor({ state: 'hidden' })
  assert.equal(await picker.innerText(), original)
  await weekSettled()
  await page.emulateMedia({ colorScheme: 'dark' })
  await $('html.dark').waitFor()
  await shot('glass-schedule-dark')
  await picker.click()
  await grid.waitFor()
  await settle()
  await shot('glass-week-picker-dark')
  await page.keyboard.press('Escape')
  await $('.ios26-select-sheet').waitFor({ state: 'detached' })
  assert.equal(await picker.innerText(), original)
  await page.emulateMedia({ colorScheme: 'light' })
  await $('html.dark').waitFor({ state: 'hidden' })
  await tab(2, '.notification-view')
  await selected(2)
  await $('.notification-view .header-pill[data-glass-ready]').waitFor()
  await shot('glass-notifications')
  await tab(3, '.me-view')
  await selected(3)
  await shot('glass-me')
  await $('.app-shell[data-dock-underlap]').waitFor()
  await page.mouse.move(box.x + box.width / 2, box.y - 140)
  await page.mouse.wheel(0, 120)
  await page.waitForFunction(() => document.querySelector('.app-shell').scrollTop > 0)
  await page.waitForTimeout(200)
  await $('.app-shell').evaluate(el => { el.scrollTop = el.scrollHeight })
  await $('.app-shell[data-dock-underlap]').waitFor({ state: 'hidden' })
  await shot('glass-me-bottom')
  await tab(0, '.dashboard-root')
  await selected(0)
  // Reuse the same cached view before its previous exit could have finished.
  // Only the last selection can remain, even after old callbacks have run.
  for (const i of [1, 2, 3, 1, 3, 0]) await page.mouse.click(x(i), y, { delay: 17 })
  await selected(0)
  await settle()
  await page.waitForFunction(() => {
    const stage = document.querySelector('.view-transition-root')
    return stage.childElementCount === 1 && stage.firstElementChild.matches(
      '.dashboard-root:not([data-tab-enter],[data-tab-exit],[inert],[data-glass-skip])'
    )
  })
  assert.deepEqual(await continuity.evaluate(({ resets, canvas, overlaps, observer, pages }) => {
    observer.disconnect()
    pages.disconnect()
    return [resets, canvas.isConnected, canvas.width > 1, overlaps > 0]
  }), [0, true, true, true], 'Keep the dock painted and exclude the outgoing tab from gestures and refraction')
  assert.equal(await $('.view-transition-root > [data-tab-exit], .view-transition-root > [inert]').count(), 0)
  await continuity.dispose()
  for (const [key, idx] of [['End', 3], ['ArrowLeft', 2], ['Home', 0]]) {
    if (key === 'End') await tabs.first().focus()
    await page.keyboard.press(key)
    await page.waitForFunction(i => document.activeElement === document.querySelectorAll('.kit-dock [role=tab]')[i], idx)
    await page.keyboard.press('Enter')
    await selected(idx)
    await settle()
  }
  await $('.dashboard-root').waitFor()
  const panelMotion = await page.evaluateHandle(() => {
    const phases = []
    const watcher = new MutationObserver(records => {
      for (const { target } of records) {
        if (target.dataset.sheetEntry === 'search' && target.dataset.lgOpening) phases.push(target.dataset.lgOpening)
      }
    })
    watcher.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-lg-opening'] })
    return { phases, watcher }
  })
  const origin = await $('.home-search-pill').boundingBox()
  await $('.home-search-pill').click()
  const input = $('.home-search-sheet input')
  await input.waitFor()
  const material = $('.home-search-optic')
  await material.locator('.glass-sheet-optic[data-glass-ready]').waitFor()
  assert.match(await material.evaluate(el => getComputedStyle(el).backdropFilter), /blur\(/)
  await settle()
  await shot('glass-search')
  const anchor = await input.boundingBox()
  assert.ok(Math.abs(anchor.y + anchor.height / 2 - origin.y - origin.height / 2) <= 3)
  const rail = $('.home-answer-chips')
  await rail.hover()
  await page.mouse.wheel(0, 130)
  await page.waitForFunction(() => document.querySelector('.home-answer-chips').scrollLeft > 0)
  const resizing = await $('.home-search-optic').evaluateHandle(el => {
    const state = { writes: 0, observer: new MutationObserver(changes => {
      state.writes += changes.filter(r => r.target instanceof HTMLCanvasElement).length
    }) }
    state.observer.observe(el, { subtree: true, attributes: true, attributeFilter: ['width', 'height'] })
    return state
  })
  await input.fill('考试')
  await input.press('ArrowDown')
  assert.equal(await input.getAttribute('aria-activedescendant'), 'home-answer-open')
  await input.evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true })))
  await input.press('ArrowDown')
  assert.equal(await $('.home-search-item[data-picked]').count(), 1)
  assert.equal(await input.evaluate(el => document.activeElement === el), true)
  await settle()
  assert.ok(Math.abs((await input.boundingBox()).y - anchor.y) <= 1, 'Typing should leave the cursor in place')
  await shot('glass-search-answer')
  await input.evaluate(el => el.addEventListener('blur', () => { el.dataset.lostFocus = '' }, { once: true }))
  await $('.home-search-clear').click()
  assert.equal(await input.getAttribute('data-lost-focus'), null, 'Clearing should not dismiss the keyboard')
  assert.equal(await input.evaluate(el => el === document.activeElement), true)
  assert.equal(await input.getAttribute('aria-activedescendant'), null)
  await settle()
  const writes = await resizing.evaluate(state => {
    state.observer.disconnect()
    return state.writes
  })
  await resizing.dispose()
  assert.ok(writes <= 4, 'One canvas width and height per result size, got ' + writes)
  await page.keyboard.press('Escape')
  await $('.home-search-sheet').waitFor({ state: 'hidden' })
  assert.deepEqual(await panelMotion.evaluate(({ phases, watcher }) => {
    watcher.disconnect()
    return phases
  }), ['in', 'out'])
  await panelMotion.dispose()
  assert.equal(await $('[data-sheet-lifted]').count(), 0)
  await $('.home-search-pill').click()
  await input.fill('考试')
  await input.press('ArrowDown')
  await input.press('Enter')
  await $('.exam-page').waitFor()
  await $('.home-search-overlay').waitFor({ state: 'detached' })
  await $('.exam-page header button').first().click()
  await $('.dashboard-root').waitFor()
  await settle()
  await page.emulateMedia({ colorScheme: 'dark' })
  await $('html.dark').waitFor()
  await shot('glass-dark')

  // 页面换色后趁透镜仍在回弹取色。等整屏光点都消散才检查会错过这一帧。
  // 在文字上方读取透镜实际画出的颜色，光看高亮元素的 CSS 会漏掉旧色残留。
  await openSettings()
  const mode = $('.mode-track[data-glass-host]')
  const radios = mode.locator('[role=radio]')
  await mode.locator('canvas').first().waitFor({ state: 'attached' })
  for (const [index, dark] of [[1, false], [2, true]]) {
    await radios.nth(index).click()
    await page.waitForFunction(isDark => {
      const root = document.documentElement
      const wave = document.getAnimations().find(a => a.animationName === 'mode-spread')
      return root.classList.contains('dark') === isDark &&
        (!root.hasAttribute('data-mode-reveal') || wave?.currentTime >= 420)
    }, dark)
    const color = await mode.evaluate(track => {
      if (!track.hasAttribute('data-glass-moving')) return null
      const canvas = track.querySelector('canvas')
      const rect = canvas.getBoundingClientRect()
      const button = track.querySelector('[aria-checked=true]').getBoundingClientRect()
      const x = canvas.width * (button.x + button.width / 2 - rect.x) / rect.width
      const y = canvas.height * (button.y + button.height / 4 - rect.y) / rect.height
      return Array.from(canvas.getContext('2d').getImageData(x, y, 1, 1).data)
    })
    if (color && color[3] > 200) {
      assert.ok(dark ? color[0] < 150 : color[0] > 170, 'The moving lens must match the new mode: ' + color)
    }
    await mode.and($('[data-glass-moving]')).waitFor({ state: 'detached' })
    await $('html:not([data-mode-reveal])').waitFor()
    await shot('glass-mode-' + (dark ? 'night' : 'day'))
  }
}

export async function assertNoGlassRenderer(page) {
  // Give the idle loader a chance to run, then check the network as well as the DOM.
  await page.evaluate(() => new Promise(resolve => requestIdleCallback(() => resolve(true), { timeout: 900 })))
  assert.equal(await page.locator('.kit-dock, [data-glass-host]').count(), 0)
  assert.deepEqual(await page.evaluate(() => performance.getEntriesByType('resource')
    .map(entry => entry.name).filter(name => /\/renderer-[\w-]+\.(js|css)$/.test(name))), [])
}

// The low-memory Android WebView has no hardware glass. It must keep
// the same controls, keyboard ownership and overlay history as the desktop.
export async function verifyLightweightControls({ page, $, tab, settle, waitForTheme, checkFit, shot }) {
  await waitForTheme('liquid-glass', false)
  const back = async layer => {
    const consumed = await page.evaluate(() => !window.dispatchEvent(new Event('hbu-overlay-back', { cancelable: true })))
    assert.ok(consumed)
    await layer.waitFor({ state: 'detached' })
  }
  for (const [trigger, entry] of [
    ['.home-weather-pill', 'weather'], ['.home-bell:not(.home-scan)', 'notices'], ['.home-search-pill', 'search']
  ]) {
    await $(trigger).first().tap()
    const layer = $('[data-sheet-entry="' + entry + '"]')
    await layer.locator('.glass-sheet-grip').waitFor()
    await settle()
    assert.ok(await layer.evaluate(el => [...el.querySelectorAll('*')].every(node =>
      !['blur', 'url('].some(key => getComputedStyle(node).backdropFilter?.includes(key)))))
    if (entry === 'notices') assert.ok((await layer.locator('[role=dialog]').boundingBox()).height < 270)
    if (entry === 'search') {
      const field = layer.locator('input')
      await field.fill('dianfei')
      await layer.locator('.home-search-clear').tap()
      assert.ok(await field.evaluate(el => el.value === '' && document.activeElement === el))
    }
    await back(layer)
  }
  await tab(1, '.schedule-view')
  await $('.schedule-topbar .menu-btn').tap()
  const tools = $('[data-sheet-entry="schedule-tools"]')
  const modes = tools.locator('.drawer-control').first()
  await modes.waitFor()
  await settle()
  const choices = modes.getByRole('radio')
  const sliding = () => tools.locator('.drawer-control[data-glass-traveling]').waitFor()
  await swipe(page, modes, 1 / 6, 5 / 6, sliding, true)
  assert.equal(await choices.first().getAttribute('aria-checked'), 'true')
  await swipe(page, modes, 1 / 6, 5 / 6, async () => {
    await sliding()
    assert.equal(await choices.first().getAttribute('aria-checked'), 'true')
  })
  assert.equal(await choices.last().getAttribute('aria-checked'), 'true')
  await choices.first().tap()
  assert.equal(await choices.first().getAttribute('aria-checked'), 'true')
  await page.waitForFunction(el => !el.hasAttribute('data-glass-traveling'), await modes.elementHandle())
  assert.ok(await modes.evaluate(el =>
    ['x', 'y', 'w', 'h', 'stretch'].every(key => !el.style.getPropertyValue('--slide-' + key))))
  await back(tools)
  await tab(2, '.notification-view')
  await $('.notification-view .header-pill').tap()
  const settings = $('#notify-settings-sheet')
  await settings.locator('.glass-switch').first().waitFor()
  await settings.locator('.sync-interval-row .ios26-select-trigger').first().tap()
  const list = $('[data-sheet-entry="choices"]')
  await list.locator('.ios26-select-item').first().waitFor()
  await shot('glass-mobile-settings-without-blur')
  await back(list)
  assert.ok(await settings.isVisible())
  await back(settings)
  await checkFit()
  await assertNoGlassRenderer(page)
}

export async function verifyLowMemory({ page, $, settle, waitForTheme, checkFit, shot }) {
  await waitForTheme('liquid-glass', true)
  const dock = $('.bottom-tab-bar')
  const items = dock.locator('.tab-item')
  assert.equal(await items.count(), 4)
  await assertNoGlassRenderer(page)
  const search = $('.home-search-pill')
  assert.equal(await search.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)')
  assert.equal(await search.evaluate(el => getComputedStyle(el).color), 'rgb(19, 47, 86)')
  await shot('glass-mobile-lightweight')
  const dragging = () => $('.is-liquid-dragging .tab-liquid-lens-body').waitFor()
  await swipe(page, dock, 1 / 8, 3 / 8, dragging, true)
  await settle()
  assert.equal(await items.first().getAttribute('aria-current'), 'page')
  await swipe(page, dock, 1 / 8, 3 / 8, dragging)
  await $('.schedule-view').waitFor()
  await settle()
  await items.first().tap()
  await $('.dashboard-root').waitFor()
  await settle()
  await checkFit()
  await assertNoGlassRenderer(page)
}

// A four-core Android WebView can block its render thread when the first
// glass program links on the way back from Settings. Keep native optics live.
export async function verifyAndroidEffects({ page, $, openSettings, tab, settle, waitForTheme }) {
  // Intercepted modules can be missing from the WebView resource timing buffer.
  const rendererRequests = []
  const record = request => {
    const path = new URL(request.url()).pathname
    if (/\/renderer-[\w-]+\.(?:js|css)$/.test(path)) rendererRequests.push(path)
  }
  page.on('request', record)
  await openSettings()
  const effects = $('[data-preference="visualEffects"] .ios26-select-trigger')
  await effects.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await effects.tap()
  const menu = $('.ios26-select-overlay[data-value-menu]')
  await menu.locator('button[value="standard"]').tap()
  await menu.waitFor({ state: 'detached' })
  await $('html[data-ui-effects-mode="standard"]').waitFor()
  await $('.settings-view header button').first().tap()
  await $('.me-view').waitFor()
  await settle()
  await tab(0, '.dashboard-root')
  await waitForTheme('liquid-glass', true)
  const frost = $('.bottom-tab-bar .lg-frost-layer')
  assert.ok(await frost.evaluate(el => getComputedStyle(el).backdropFilter.includes('blur(')))
  await assertNoGlassRenderer(page)
  await tab(1, '.schedule-view')
  await $('.schedule-topbar .menu-btn').tap()
  await $('[data-sheet-entry="schedule-tools"] .drawer-title').waitFor()
  await settle()
  await assertNoGlassRenderer(page)
  page.off('request', record)
  assert.deepEqual(rendererRequests, [], 'Standard effects should retain native glass on four-core Android')
}

export async function verifyGlassChoices({ page, $, settle, checkFit, shot, tab, waitForHome }) {
  const choices = $('.pocket-switch [role=radiogroup]')
  await choices.locator('canvas').waitFor({ state: 'attached', timeout: 23000 })
  const first = choices.getByRole('radio').first()
  await first.focus()
  await page.keyboard.press('ArrowRight')
  await $('.dayline').waitFor()
  await settle()
  await page.keyboard.press('Home')
  await $('.home-quick-list').waitFor()
  await settle()
  await swipe(page, choices, 1 / 6, 5 / 6, () => shot('glass-choices-drag', true))
  await $('.home-all-features').waitFor()
  await first.click()
  await $('.home-quick-list').waitFor()
  const sky = () => $('.dashboard-root').evaluate(el => el.style.getPropertyValue('--home-sky'))
  const day = await sky()
  assert.ok(day)
  await page.emulateMedia({ colorScheme: 'dark' })
  await $('html.dark').waitFor()
  await page.waitForFunction(value => document.querySelector('.dashboard-root').style.getPropertyValue('--home-sky') !== value, day)
  await settle()
  const night = await sky()
  assert.ok(night)
  await tab(3, '.me-view')
  await tab(0, '.dashboard-root')
  assert.equal(await sky(), night)
  // The moving lens consumes RGB without an alpha channel. A translucent
  // sky-blue highlight would flash nearly white on the first and last frames.
  const fill = await choices.locator('[data-glass-highlight]').evaluate(el => getComputedStyle(el).backgroundColor)
  assert.match(fill, /^rgb\(/, 'moving and resting highlights need the same opaque fill')
  const channels = fill.match(/\d+/g).map(Number)
  assert.ok(Math.max(...channels) < 135, 'night highlight must stay dark: ' + fill)
  await shot('glass-night-return')
  for (const [index, view] of ['.grade-view', '.exam-page'].entries()) {
    await $('.home-quick-list > *').nth(index).click()
    const back = $(view + ' header button').first()
    await $(view + ' header button[data-glass-ready]').first().waitFor()
    if (index === 0) await $('.grade-tab-bar canvas').waitFor({ state: 'attached' })
    await settle()
    const top = (await back.boundingBox()).y
    await $('.app-shell').evaluate(el => { el.scrollTop = 290 })
    await $(view + ' header[data-scroll-edge]').waitFor()
    await settle()
    assert.ok(Math.abs((await back.boundingBox()).y - top) <= 1)
    await checkFit()
    await back.click()
    await waitForHome()
    await settle()
    assert.equal(await sky(), night)
  }
}
