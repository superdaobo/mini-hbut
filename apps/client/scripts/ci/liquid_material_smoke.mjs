import assert from 'node:assert/strict'
import { verifyOverlays } from './home_overlay_smoke.mjs'

async function verifyDockRelease({ page, $, settle }) {
  const dock = $('.bottom-tab-bar')
  const tabs = dock.locator('.tab-item')
  const box = await dock.boundingBox()
  const y = box.y + box.height / 2
  const x = index => box.x + 6 + (box.width - 12) * (index + .5) / 4
  const rest = async index => {
    await $('.bottom-tab-bar.is-liquid-engaged').waitFor({ state: 'hidden' })
    assert.equal(await tabs.nth(index).getAttribute('aria-current'), 'page')
    assert.equal(await dock.evaluate(el => Number(el.style.getPropertyValue('--lg-pill-x'))), index)
  }
  for (const reason of ['wobble', 'leave', 'blur', 'Escape']) {
    await page.mouse.move(reason === 'wobble' ? x(.5) - 1 : x(1), y)
    await page.mouse.down()
    if (reason === 'wobble') await page.mouse.move(x(.5) + 1, y)
    if (reason === 'leave') await page.mouse.move(x(1), box.y - 60, { steps: 4 })
    if (reason === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    if (reason === 'Escape') await page.keyboard.press('Escape')
    await page.mouse.up()
    await rest(0)
  }
  await page.mouse.move(x(0), y)
  await page.mouse.down()
  await page.mouse.move(x(1.25), y)
  assert.equal(await tabs.nth(1).evaluate(el => el.classList.contains('is-lens-hover')), true)
  await page.mouse.up()
  await $('.schedule-view').waitFor()
  await rest(1)
  await tabs.first().press('Enter')
  await $('.dashboard-root').waitFor()
  await rest(0)
  await settle()
}

// 仅使用离线演示数据。覆盖真实点击、按压、取消、拖动和运行中切换显示偏好。
export async function verifyMaterial({ page, $, shot, settle, waitForTheme, checkFit }) {
  const search = $('.home-search-pill')
  const sheet = $('.home-search-sheet')
  const read = el => el.evaluate(node => ({
    lit: node.hasAttribute('data-lg-lit'),
    x: node.style.getPropertyValue('--lg-touch-x'),
    y: node.style.getPropertyValue('--lg-touch-y'),
    light: getComputedStyle(node).backgroundImage
  }))
  const press = async (el, x = .5, y = .5) => {
    const b = await el.boundingBox()
    await page.mouse.move(b.x + b.width * x, b.y + b.height * y)
    await page.mouse.down()
    return b
  }
  const released = async el => {
    const { lit, x, y } = await read(el)
    assert.deepEqual({ lit, x, y }, { lit: false, x: '', y: '' })
    assert.equal(await $('[data-lg-lit]').count(), 0)
  }
  const closeSheet = async () => {
    await sheet.locator('input').first().waitFor()
    await page.keyboard.press('Escape')
    await sheet.waitFor({ state: 'hidden' })
    await settle()
  }
  const leave = async () => {
    await page.mouse.move(1, 1)
    await page.mouse.up()
    await released(search)
  }
  await waitForTheme('liquid-glass', true)
  const initial = await read(search)
  const box = await press(search, .16)
  const first = await read(search)
  assert.ok(first.lit && parseInt(first.x) <= 18)
  assert.match(first.light, /radial-gradient/)
  assert.notEqual(initial.light, first.light)
  await page.mouse.move(box.x + .8 * box.width, box.y + .4 * box.height, { steps: 5 })
  await settle()
  const other = await read(search)
  assert.ok(parseInt(other.x) >= 78)
  assert.notEqual(other.light, first.light)
  assert.equal(await page.evaluate(() => String(window.getSelection())), '', 'Dragging a control selected text')
  await shot('material-search-pressed')
  await page.mouse.up()
  await released(search)
  await closeSheet()

  await press(search)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await released(search)
  await leave()
  await search.evaluate(el => {
    const options = { pointerId: 71, isPrimary: true, pointerType: 'touch', bubbles: true }
    el.dispatchEvent(new PointerEvent('pointerdown', options))
    if (!el.hasAttribute('data-lg-lit')) throw new Error('Missing touch highlight')
    el.dispatchEvent(new PointerEvent('pointercancel', options))
  })
  await released(search)
  await search.focus()
  await page.keyboard.press('Enter')
  await closeSheet()

  const bar = $('.bottom-tab-bar')
  const b = await press(bar, .125)
  await page.mouse.move(b.x + b.width * .38, b.y + b.height / 2, { steps: 10 })
  await $('.bottom-tab-bar.is-liquid-dragging .tab-item.is-lens-hover').waitFor()
  const layer = await bar.evaluate(node => {
    const z = selector => Number(getComputedStyle(node.querySelector(selector)).zIndex)
    return { cap: z('.tab-liquid-lens-cap'), label: z('.tab-item') }
  })
  assert.ok(layer.cap < layer.label, 'The refraction layer must stay behind the labels')
  await shot('material-dock-pressed')
  await page.mouse.move(b.x + b.width * .125, b.y + b.height / 2, { steps: 5 })
  await page.mouse.up()
  await $('.bottom-tab-bar.is-liquid-engaged').waitFor({ state: 'hidden' })
  assert.equal(await $('.tab-item').first().getAttribute('aria-current'), 'page')
  await checkFit()
  await verifyDockRelease({ page, $, settle })

  // The pinned Playwright does not expose transparency or contrast in emulateMedia.
  const session = await page.context().newCDPSession(page)
  try {
    for (const [name, value] of [['prefers-contrast', 'more'], ['prefers-reduced-transparency', 'reduce']]) {
      // Older Chromium releases may not expose the transparency media query at all.
      if (name === 'prefers-reduced-transparency' &&
        !await page.evaluate(() => matchMedia('(prefers-reduced-transparency: no-preference), (prefers-reduced-transparency: reduce)').matches)) {
        console.warn('Chromium does not expose ' + name)
        continue
      }
      await session.send('Emulation.setEmulatedMedia', { features: [{ name, value }] })
      assert.equal(await page.evaluate(q => matchMedia(q).matches, '(' + name + ': ' + value + ')'), true)
      await waitForTheme('liquid-glass', false)
      await settle()
      for (const surface of ['.home-agenda', '.bottom-tab-bar']) {
        const fill = await $(surface).evaluate(el => getComputedStyle(el).backgroundImage)
        assert.ok(fill.includes('gradient') && !fill.includes('rgba('), surface + ' must stay opaque')
      }
      await shot('material-' + name)
      await verifyOverlays({ page, $, shot, settle, checkFit }, true)
      await session.send('Emulation.setEmulatedMedia', { features: [] })
      await waitForTheme('liquid-glass', true)
    }
  } finally {
    await session.detach()
  }

  await page.emulateMedia({ colorScheme: 'dark' })
  await $('html.dark').waitFor()
  await settle()
  await press(search)
  assert.ok((await read(search)).lit)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await waitForTheme('liquid-glass', false)
  await released(search)
  await leave()
  await press(search)
  await released(search)
  await page.mouse.up()
  await closeSheet()
  await checkFit()
  await shot('material-static-dark')
}
