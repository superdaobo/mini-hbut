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
  const select = async (group, value) => {
    const option = $('[data-' + group + '-option="' + value + '"]')
    await option.click()
    await settle()
    assert.equal(await option.getAttribute('aria-pressed'), 'true')
    assert.equal(await $('[data-' + group + '-option][aria-pressed=true]').count(), 1)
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
  await select('nav', 'compact')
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
  await select('nav', 'pill')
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

export async function verifyProfiles(scenario) {
  for (const appearanceTheme of ['classic', 'liquid-glass']) {
    await scenario({
      locale: 'en', width: 390, height: 844, at,
      settings: { preset: 'graphite_night', homeLayout: 'pocket', motionScale: 1.1, appearanceTheme }
    }, tools => checkProfile(tools, appearanceTheme === 'liquid-glass'))
  }
}
