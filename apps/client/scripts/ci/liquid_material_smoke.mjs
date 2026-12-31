import assert from 'node:assert/strict'
import { verifyOverlays } from './home_overlay_smoke.mjs'

// 正常、平衡以及位移纹理加载失败时，底栏都应通过背景调节明暗。
async function verifyClearDock(bar, theme) {
  const modes = await bar.evaluate((el, theme) => {
    const root = document.documentElement
    const names = ['data-ui-liquid-perf', 'data-ui-lens-fallback']
    const initial = names.map(name => root.getAttribute(name))
    const read = () => {
      const layers = [el, ...el.querySelectorAll('.lg-rim-layer,.lg-frost-layer,.tab-liquid-pill-body')]
      const backdrop = getComputedStyle(el.querySelector('.lg-frost-layer')).backdropFilter
      return {
        clear: layers.every(layer => {
          const style = getComputedStyle(layer)
          return style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.backgroundImage === 'none'
        }),
        focused: backdrop.includes('blur('),
        tone: backdrop.includes('lg-dock-' + theme)
      }
    }
    try {
      names.forEach(name => root.removeAttribute(name))
      const regular = read()
      root.setAttribute(names[0], 'balanced')
      const balanced = read()
      root.removeAttribute(names[0])
      root.setAttribute(names[1], '1')
      return [regular, balanced, read()]
    } finally {
      names.forEach((name, i) => initial[i] == null
        ? root.removeAttribute(name) : root.setAttribute(name, initial[i]))
    }
  }, theme)
  for (const { clear, focused } of modes) assert.ok(clear && focused)
  assert.deepEqual(modes.map(mode => mode.tone), [true, false, false])
}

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
  await tabs.first().press('ArrowRight')
  await $('.schedule-view').waitFor()
  assert.equal(await tabs.nth(1).evaluate(el => el === document.activeElement), true)
  assert.equal(await dock.locator('.tab-projection').count(), 0)
  await page.keyboard.press('Home')
  await $('.dashboard-root').waitFor()
  await page.waitForFunction(() => document.querySelector('.bottom-tab-bar').style.getPropertyValue('--lg-pill-x') === '0.0000')
  await rest(0)
  await settle()
}

// 停在两项之间时，两套文字的遮罩应与透镜对齐，原按钮仍是唯一可访问的控件。
async function verifyProjection({ page, $, shot }, box) {
  const bar = $('.bottom-tab-bar')
  const zoomAt = index => bar.locator('.tab-item').nth(index).evaluate(el => {
    const width = selector => el.querySelector(selector).getBoundingClientRect().width
    return width('.tab-projection .tab-face') / width('.tab-face')
  })
  await page.waitForFunction(() => Number(document.querySelector('.bottom-tab-bar').style.getPropertyValue('--lg-pill-lift')) > .98)
  assert.ok(await zoomAt(1) > 1.13)
  assert.equal(await zoomAt(0), 1)
  const x = box.x + 7 + (box.width - 14) / 4
  await page.mouse.move(x, box.y + box.height / 2)
  await page.waitForFunction(() => {
    const style = document.querySelector('.bottom-tab-bar').style
    return Math.abs(Number(style.getPropertyValue('--lg-pill-x')) - .5) < .002 &&
      Number(style.getPropertyValue('--lg-pill-lift')) > .98
  })
  const lens = await bar.locator('.tab-liquid-lens-body').boundingBox()
  assert.ok(lens.height > box.height && lens.width > box.width / 4)
  assert.equal(await bar.getByRole('button').count(), 4)
  assert.equal(await bar.getByRole('button', { name: '首页', exact: true }).count(), 1)
  assert.equal(await bar.locator('[aria-current=page]').count(), 1)
  const glass = await bar.evaluate(el => {
    const lens = el.querySelector('.tab-liquid-lens-body')
    const center = lens.getBoundingClientRect().left + lens.getBoundingClientRect().width / 2
    return [...el.querySelectorAll('.tab-projection')].map(layer => {
      const original = layer.previousElementSibling
      const face = layer.querySelector('.tab-face')
      const box = face.getBoundingClientRect()
      const origin = parseFloat(getComputedStyle(face).transformOrigin)
      const zoom = box.width / original.querySelector('.tab-face').getBoundingClientRect().width
      const scale = Number(el.style.getPropertyValue('--lg-dock-sx'))
      return {
        originError: Math.abs(box.left + origin * zoom * scale - center),
        zoom, hidden: layer.getAttribute('aria-hidden'),
        inside: getComputedStyle(layer).maskImage.includes('url('),
        outside: getComputedStyle(original).maskComposite.includes('exclude')
      }
    })
  })
  assert.equal(glass.length, 4)
  for (const item of glass) {
    assert.ok(item.hidden === 'true' && item.inside && item.outside)
    assert.ok(Math.abs(item.zoom - 1) < .01 && item.originError < 1.5, JSON.stringify(item))
  }
  await shot('material-dock-between')
}

// 仅使用离线演示数据。覆盖真实点击、按压、取消、拖动和运行中切换显示偏好。
export async function verifyMaterial({ page, $, shot, settle, waitForTheme, checkFit }) {
  const search = $('.home-search-pill')
  const sheet = $('.home-search-sheet')
  const read = el => el.evaluate(node => ({
    lit: node.hasAttribute('data-lg-lit'),
    x: node.style.getPropertyValue('--lg-touch-x'),
    y: node.style.getPropertyValue('--lg-touch-y'),
    shift: node.style.getPropertyValue('--lg-touch-shift'),
    size: node.style.getPropertyValue('--lg-touch-size'),
    light: getComputedStyle(node).backgroundImage
  }))
  const press = async (el, x = .5, y = .5) => {
    const b = await el.boundingBox()
    await page.mouse.move(b.x + b.width * x, b.y + b.height * y)
    await page.mouse.down()
    return b
  }
  const released = async el => {
    const { lit, x, y, shift, size } = await read(el)
    assert.deepEqual({ lit, x, y, shift, size }, { lit: false, x: '', y: '', shift: '', size: '' })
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
  await shot('material-light')
  const weather = $('.home-weather-pill')
  const bell = $('.home-bell')
  for (const [control, shape] of [[search, 'pill-refract-fast'], [weather, 'short-refract'], [bell, 'round-refract']]) {
    const filter = await control.evaluate(el => getComputedStyle(el).backdropFilter)
    assert.ok(filter.includes('lg-' + shape), shape + ' missing in ' + filter)
  }
  for (const [pressed, neighbor] of [[weather, bell], [bell, weather]]) {
    await press(pressed)
    assert.ok((await read(pressed)).lit)
    assert.equal((await read(neighbor)).lit, false)
    if (pressed === weather || await page.evaluate(() => CSS.supports('selector(:has(+ button))'))) {
      await page.waitForFunction(el => Number(getComputedStyle(el, '::before').opacity) > .3,
        await neighbor.elementHandle(), { timeout: 1500 })
    }
    await page.mouse.move(1, 1)
    await released(pressed)
    await page.mouse.up()
    await page.waitForFunction(el => Number(getComputedStyle(el, '::before').opacity) === 0,
      await neighbor.elementHandle(), { timeout: 1500 })
  }
  await press(weather)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await released(weather)
  await leave()

  const initial = await read(search)
  const box = await press(search, .16)
  const first = await read(search)
  assert.ok(first.lit && parseInt(first.x) <= 18)
  assert.equal(parseFloat(first.shift), 0)
  assert.ok(parseFloat(first.size) > 1)
  assert.match(first.light, /radial-gradient/)
  assert.notEqual(initial.light, first.light)
  await page.mouse.move(box.x + .8 * box.width, box.y + .4 * box.height, { steps: 5 })
  await settle()
  const other = await read(search)
  assert.ok(parseFloat(other.shift) > 0 && parseFloat(other.shift) <= 6)
  assert.notEqual(first.size, other.size)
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
  await verifyClearDock(bar, 'light')
  const b = await press(bar, .125)
  await page.mouse.move(b.x + b.width * .38, b.y + b.height / 2, { steps: 10 })
  await $('.bottom-tab-bar.is-liquid-dragging .tab-item.is-lens-hover').waitFor()
  const layer = await bar.evaluate(node => {
    const z = selector => Number(getComputedStyle(node.querySelector(selector)).zIndex)
    const lens = node.querySelector('.tab-liquid-lens-body')
    const texture = document.querySelector('#lg-droplet-lens feImage')
    return {
      cap: z('.tab-liquid-lens-cap'), label: z('.tab-item'),
      widthError: Math.abs(lens.offsetWidth - Number(texture.getAttribute('width'))),
      heightError: Math.abs(lens.offsetHeight - Number(texture.getAttribute('height'))),
      pressing: node.classList.contains('is-liquid-pressing'),
      glint: parseFloat(node.style.getPropertyValue('--lg-lens-light'))
    }
  })
  assert.ok(layer.cap < layer.label, 'The refraction layer must stay behind the labels')
  assert.ok(layer.pressing && layer.glint >= 10 && layer.glint <= 90)
  assert.ok(layer.widthError <= 1 && layer.heightError <= 1, 'The lens texture must fit its own surface')
  await shot('material-dock-pressed')
  await verifyProjection({ page, $, shot }, b)
  await page.mouse.move(b.x + b.width * .125, b.y + b.height / 2, { steps: 5 })
  await page.mouse.up()
  await $('.bottom-tab-bar.is-liquid-engaged').waitFor({ state: 'hidden' })
  assert.equal(await bar.locator('.tab-projection').count(), 0)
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
  await verifyClearDock(bar, 'dark')
  await shot('material-dark')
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
