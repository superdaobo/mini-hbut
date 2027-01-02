import assert from 'node:assert/strict'

const dock = '.bottom-tab-bar'
const menu = '.me-view .grid-item'
const layout = '.home-quick-list'
const at = '2026-12-11T10:07:00+08:00'

async function dockBox({ $, page }) {
  const box = await $(dock).boundingBox()
  const tabs = await $(dock + ' :is(.tab-item, [role=tab])').evaluateAll(items => items.map(el => el.getBoundingClientRect().height))
  assert.equal(tabs.length, 4)
  assert.ok(tabs.every(n => n >= 44), 'keep all four touch targets')
  return { height: box.height, inset: page.viewportSize().height - box.y - box.height }
}

async function checkProfile(tools, glass) {
  const { $, page, openSettings, tab, shot, settle, waitForHome, checkFit } = tools
  const state = () => page.evaluate(() => ({
    ui: JSON.parse(localStorage.getItem('hbu_ui_settings_v2')),
    mode: localStorage.getItem('hbu_theme_mode'),
    dark: document.documentElement.classList.contains('dark')
  }))
  const rowGap = () => $(layout).evaluate(el => parseFloat(getComputedStyle(el).rowGap))
  const returnToMe = async () => {
    await $('.settings-view header button').first().click()
    await $(menu).first().waitFor()
    await settle()
  }
  const pill = glass ? ':is(.tab-liquid-pill-body, [data-glass-highlight])' : '.tab-item.active'
  const capsule = () => $(dock + ' ' + pill).evaluate(el => getComputedStyle(el).boxShadow)
  const menuPanel = $('.ios26-select-overlay[data-value-menu]')
  const openMenu = async key => {
    const row = $('[data-preference="' + key + '"]')
    const value = row.locator('button')
    await row.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await settle()
    assert.equal(await row.locator('.ios26-select-arrow, svg').count(), 0)
    assert.equal(await row.locator('button').count(), 1)
    await value.click()
    await menuPanel.waitFor()
    await settle()
    assert.equal(await value.getAttribute('aria-expanded'), 'true')
    assert.equal(await menuPanel.locator('.ios26-select-item small').count(), 3)
    assert.equal(await menuPanel.locator('[aria-pressed=true]').count(), 1)
    const box = await value.boundingBox()
    const list = await menuPanel.locator('[role=dialog]').boundingBox()
    assert.ok(list.y >= box.y + box.height && list.y + list.height <= page.viewportSize().height,
      'When there is room, unfold the three choices below the current value')
    assert.ok(Math.abs(list.x + list.width - box.x - box.width) < 2)
    return value
  }
  const select = async (key, value) => {
    const trigger = await openMenu(key)
    const option = menuPanel.locator('button[value="' + value + '"]')
    const label = await option.locator('.ios26-select-item-label').evaluate(el => el.firstChild.textContent.trim())
    await option.click()
    await menuPanel.waitFor({ state: 'detached' })
    await settle()
    assert.equal((await trigger.innerText()).trim(), label)
    assert.ok(await trigger.evaluate(el => el === document.activeElement))
  }

  const original = await state()
  assert.equal(original.dark, false)
  assert.equal(original.ui.preset, 'graphite_night')
  const before = await dockBox(tools)
  const gap = await rowGap()
  await openSettings()
  const legible = await $('.settings-view').evaluate(el => {
    const ink = getComputedStyle(el.querySelector('.layout-caption')).color
    const bg = getComputedStyle(el).getPropertyValue('--md-sys-color-background')
    return { ink, bg: bg.trim() }
  })
  assert.equal(legible.bg, '#0f172a')
  assert.match(legible.ink, /^rgb\(2\d\d, 2\d\d, 2\d\d\)$/)
  await shot('preferences-legacy-' + glass)
  await $('.palette-override button').click()
  await $('.palette-override').waitFor({ state: 'hidden' })
  await settle()
  assert.equal((await state()).ui.preset, 'campus_blue')
  assert.equal(await $('html').getAttribute('data-theme'), 'campus_blue')
  const effects = await openMenu('visualEffects')
  await page.keyboard.press('Escape')
  await menuPanel.waitFor({ state: 'detached' })
  assert.equal(await effects.getAttribute('aria-expanded'), 'false')
  await select('navStyle', 'compact')
  await select('density', 'comfortable')
  await returnToMe()
  const spacious = await $(menu).first().evaluate(el => el.offsetHeight)
  await tab(0, layout)
  const compact = await dockBox(tools)
  assert.ok(compact.height < before.height)
  assert.equal(compact.inset, before.inset)
  assert.ok(await rowGap() > gap)
  await shot('preferences-compact-' + glass)
  const base = await capsule()

  await openSettings()
  await select('density', 'compact')
  await select('navStyle', 'pill')
  await returnToMe()
  assert.ok(await $(menu).first().evaluate(el => el.offsetHeight) < spacious)
  await tab(0, layout)
  const current = await dockBox(tools)
  assert.equal(current.inset, before.inset)
  assert.ok(await rowGap() < gap)
  assert.notEqual(await capsule(), base)
  const next = await state()
  assert.equal(next.mode, original.mode)
  assert.equal(next.dark, original.dark)
  for (const key of ['homeLayout', 'appearanceTheme', 'visualEffects', 'motionScale']) {
    assert.equal(next.ui[key], original.ui[key])
  }
  await page.reload()
  await waitForHome()
  await settle()
  assert.equal(await $('html').getAttribute('data-ui-nav'), 'pill')
  assert.equal(await $('html').getAttribute('data-ui-density'), 'compact')
  assert.equal(await $('html').getAttribute('data-theme'), 'campus_blue')
  await checkFit()
  await shot('preferences-pill-' + glass)
}

async function checkHeldChoice(page, track) {
  await page.waitForFunction(el => Number(el.style.getPropertyValue('--slide-lift')) > .9, await track.elementHandle())
  const visible = await track.evaluate(el => {
    const face = getComputedStyle(el, '::before')
    const glass = getComputedStyle(el, '::after')
    const matrix = new DOMMatrixReadOnly(glass.transform)
    return Number(face.opacity) < .15 && Number(glass.opacity) > .85 && matrix.a > 1.08 && matrix.d > 1.25 &&
      glass.backdropFilter !== 'none' && Number(glass.zIndex) < 0
  })
  assert.ok(visible, 'A held choice needs a transparent, expanded lens behind the label')
}

async function checkModeWave({ page, $, shot }, before) {
  // Stop the browser's wave at the same instant for the mask and the particle canvas.
  await page.waitForFunction(() => document.getAnimations().some(a => a.animationName === 'mode-spread'))
  const sample = await page.evaluate(async () => {
    const layers = document.getAnimations().filter(a => ['mode-spread', 'mode-recoil'].includes(a.animationName))
    const time = layers.find(a => a.animationName === 'mode-spread').effect.getTiming().duration * .19
    for (const a of layers) {
      a.pause()
      a.currentTime = time
    }
    const viewport = document.querySelector('.app-viewport')
    const recoil = layers.find(a => a.animationName === 'mode-recoil' && a.effect.target === viewport)
    const scales = recoil?.effect.getKeyframes().map(frame => Number(frame.scale)) ?? []
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const canvas = document.querySelector('.mode-wave')
    const { width, height } = canvas
    const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data
    // The translucent wash alone does not reach this alpha.
    let bright = 0
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 150) bright++
    const anchor = document.querySelector('.mode-track [aria-checked=true]').getBoundingClientRect()
    return {
      scales, bright, area: width * height, x: anchor.x + anchor.width / 2, y: anchor.y + anchor.height / 2,
      scroll: document.querySelector('.app-shell').scrollTop
    }
  })
  assert.ok(sample.bright > 5 && sample.area <= 765000, 'Expected visible particles on a bounded canvas')
  const [start, peak, rest, echo, end] = sample.scales
  assert.ok(start === 1 && rest === 1 && end === 1 && echo > 1 && echo - 1 < (peak - 1) / 3,
    'The page should settle between a main bounce and a much smaller follow-up')
  assert.ok(Math.abs(sample.x - before.x) < .5 && Math.abs(sample.y - before.y) < .5 &&
    Math.abs(sample.scroll - before.scroll) < .5, 'The wave should not displace the chosen option or scroll the page')
  assert.equal(await $('.mode-wave').count(), 1)
  await shot('appearance-mode-wave', true)
}

async function checkMode({ page, $, openSettings, checkFit, settle, shot }) {
  await openSettings()
  const picker = $('.mode-picker')
  const buttons = picker.locator('[role=radio]')
  await picker.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await settle()
  const current = async (mode, dark) => {
    await page.waitForFunction(({ mode, dark }) => {
      const root = document.documentElement
      return root.classList.contains('dark') === dark && !root.hasAttribute('data-mode-reveal') &&
        localStorage.getItem('hbu_theme_mode') === mode
    }, { mode, dark })
    assert.equal(await picker.getAttribute('data-mode'), mode)
    assert.equal(await picker.locator('[aria-checked=true][tabindex="0"]').count(), 1)
  }
  assert.equal(await picker.getAttribute('data-mode'), 'system')
  assert.equal(await buttons.count(), 3)
  const [system, light, dark] = [buttons.nth(0), buttons.nth(1), buttons.nth(2)]
  await system.focus()
  await page.keyboard.press('ArrowRight')
  await current('light', false)
  assert.ok(await light.evaluate(el => document.activeElement === el))

  // Dragging previews the selection. The page must not recolor until release.
  const scroll = await $('.app-shell').evaluate(el => el.scrollTop)
  const tabs = $('.settings-choices')
  const first = await tabs.locator('[role=radio]').first().boundingBox()
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2)
  await page.mouse.down()
  await checkHeldChoice(page, tabs)
  await page.mouse.move(first.x + first.width, first.y + first.height / 2, { steps: 8 })
  await checkHeldChoice(page, tabs)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await tabs.and($('[data-glass-traveling]')).waitFor({ state: 'detached' })
  assert.equal(await tabs.locator('[aria-checked=true]').first().textContent(), '外观')

  const a = await light.boundingBox()
  const b = await dark.boundingBox()
  const y = a.y + a.height / 2
  await page.mouse.move(a.x + a.width / 2, y)
  await page.mouse.down()
  await checkHeldChoice(page, $('.mode-track'))
  await page.mouse.move(b.x + b.width / 2, y, { steps: 8 })
  await picker.locator('[data-glass-traveling]').waitFor()
  await current('light', false)
  await page.mouse.up()
  await checkModeWave({ page, $, shot }, { x: b.x + b.width / 2, y: b.y + b.height / 2, scroll })

  // A programmatic click bypasses hit testing. A real tap must reach the radio behind the paused wave.
  await page.touchscreen.tap(a.x + a.width / 2, y)
  await $('html:not(.dark)[data-mode-reveal] .mode-wave').waitFor({ state: 'attached' })
  await current('light', false)
  assert.equal(await $('.mode-wave, .mode-mist').count(), 0)
  await page.touchscreen.tap(b.x + b.width / 2, y)
  await current('dark', true)
  await checkFit()
  await shot('appearance-mode-night')

  // A second choice can arrive while the first capture is still pending.
  await buttons.evaluateAll(items => { items[1].click(); items[2].click() })
  await settle()
  await current('dark', true)
  await system.click()
  await current('system', false)
  await page.emulateMedia({ colorScheme: 'dark' })
  await current('system', true)
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await light.click()
  await current('light', false)
  assert.equal(await $('.mode-wave, .mode-mist').count(), 0)
  await checkFit()
}

export async function verifyProfiles(scenario) {
  for (const appearanceTheme of ['classic', 'liquid-glass']) {
    await scenario({
      locale: 'en', width: 390, height: 844, at,
      settings: { preset: 'graphite_night', homeLayout: 'pocket', motionScale: 1.1, appearanceTheme }
    }, tools => checkProfile(tools, appearanceTheme === 'liquid-glass'))
  }
  await scenario({
    locale: 'zh-CN', width: 360, height: 740, at, mobile: true, webgl: false,
    settings: { appearanceTheme: 'liquid-glass', homeLayout: 'glance', visualEffects: 'standard' }
  }, checkMode)
}
