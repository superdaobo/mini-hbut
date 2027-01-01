import assert from 'node:assert/strict'

const cases = [
  ['.home-weather-pill', '.weather-detail-panel'],
  ['.home-bell', '.home-notice-panel'],
  ['.home-search-pill', '.home-search-sheet'],
  ['.agenda-moment', '.glass-detail-panel'],
  ['.home-edit-shortcuts', '.quick-entry-editor-panel']
]

async function pullSheet(page, panel, distance, cancel) {
  const grip = panel.locator('.glass-sheet-grip')
  const box = await grip.boundingBox()
  assert.ok(box?.height > 0)
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const top = (await panel.boundingBox()).y
  if (cancel) {
    const session = await page.context().newCDPSession(page)
    try {
      const touch = (type, dy) => session.send('Input.dispatchTouchEvent', {
        type, touchPoints: dy == null ? [] : [{ x, y: y + dy }]
      })
      await touch('touchStart', 0)
      await touch('touchMove', distance / 2)
      await touch('touchMove', distance)
      assert.ok((await panel.boundingBox()).y > top + 12)
      await touch('touchCancel')
    } finally {
      await session.detach()
    }
  } else {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y + distance, { steps: 5 })
    assert.ok((await panel.boundingBox()).y > top + 10)
    await page.mouse.up()
  }
}

// A transparent overlay is allowed to dim the scene, but its content sheet
// must be legible and a disallowed blur must not survive on nested controls.
export async function verifyOverlays({ page, $, shot, settle, checkFit }, opaque = false) {
  const focusInside = panel => panel.evaluate(node => node.contains(document.activeElement))
  const shell = $('.app-shell')
  const top = 44
  const bottom = 34
  await page.evaluate(({ top, bottom }) => {
    document.documentElement.style.setProperty('--app-safe-top', top + 'px')
    document.documentElement.style.setProperty('--app-safe-bottom', bottom + 'px')
  }, { top, bottom })
  await settle()
  const dark = await $('html').evaluate(n => n.classList.contains('dark'))
  const size = page.viewportSize()
  for (const [triggerSelector, expected] of cases) {
    const selector = expected === '.glass-detail-panel' && !(await $('html[data-ui-appearance="liquid-glass"]').count())
      ? '.t-modal__container' : expected
    const trigger = $(triggerSelector)
    const panel = $(selector)
    await trigger.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await trigger.focus()
    await page.keyboard.press('Enter')
    await panel.waitFor()
    await settle()
    assert.ok(await focusInside(panel), selector + ' must receive keyboard focus')
    const bounds = await panel.boundingBox()
    assert.ok(bounds.y >= top - 1 && bounds.x >= -1 &&
      bounds.x + bounds.width <= size.width + 1, selector + ' top/side insets ' + JSON.stringify(bounds))
    const last = selector === '.quick-entry-editor-panel' ? await $('.quick-entry-save').boundingBox() : bounds
    assert.ok(last.y + last.height <= size.height - bottom + 1, selector + ' bottom inset ' + JSON.stringify(last))
    const state = await panel.evaluate(node => {
      const style = getComputedStyle(node.querySelector('.home-search-optic') ?? node)
      const overlay = node.parentElement
      return {
        fill: style.backgroundImage === 'none' ? style.backgroundColor : style.backgroundImage,
        overflow: node.scrollWidth - node.clientWidth,
        blurred: [overlay, ...overlay.querySelectorAll('*')].filter(el =>
          !['', 'none', undefined].includes(getComputedStyle(el).backdropFilter)).map(el => el.className)
      }
    })
    assert.ok(state.overflow <= 1, selector + ' horizontal overflow ' + state.overflow)
    if (opaque) assert.deepEqual(state.blurred, [], selector)
    if (selector === '.t-modal__container' || opaque) {
      assert.doesNotMatch(state.fill, /rgba\(|transparent/, selector + ' must have an opaque fill')
    }
    if (selector === '.home-search-sheet') {
      assert.ok(await panel.locator('input').first().evaluate(el => document.activeElement === el))
    }
    if (selector === '.quick-entry-editor-panel') {
      const body = $('.quick-entry-body')
      const box = await body.boundingBox()
      assert.ok(box.y + box.height <= last.y, 'Save button covers the shortcut choices')
      await body.evaluate(el => { el.scrollTop = el.scrollHeight })
      const item = await $('.quick-entry-editor-item').last().boundingBox()
      assert.ok(item.y + item.height <= last.y, 'Cannot reach the final choice')
      await body.evaluate(el => { el.scrollTop = 0 })
    }
    if (!opaque) await shot('overlay-' + (dark ? 'dark-' : 'light-') + selector.slice(1))
    const glass = panel.locator('.glass-sheet-grip')
    if (await glass.count()) {
      assert.equal(await panel.locator('.glass-sheet-optic').count(), 1)
      await pullSheet(page, panel, dark ? 125 : 22, dark)
      await settle()
      assert.ok(Math.abs((await panel.boundingBox()).y - bounds.y) < 1, 'Cancelled pull did not settle')
    }
    for (const key of ['Shift+Tab', 'Tab', 'Tab']) {
      await page.keyboard.press(key)
      assert.ok(await focusInside(panel), selector + ' leaked ' + key)
    }
    const y = await shell.evaluate(el => el.scrollTop)
    await page.mouse.move(4, 8)
    await page.mouse.wheel(0, y > 0 ? -550 : 550)
    await settle()
    assert.equal(await shell.evaluate(el => el.scrollTop), y, 'Scroll passed through ' + selector)
    if (dark && await glass.count()) await pullSheet(page, panel, 132, false)
    else await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    await settle()
    assert.ok(await trigger.evaluate(el => el === document.activeElement), selector + ' did not restore focus')
    assert.notEqual(await shell.evaluate(el => getComputedStyle(el).overflowY), 'hidden')
  }
  await page.evaluate(() => {
    document.documentElement.style.removeProperty('--app-safe-top')
    document.documentElement.style.removeProperty('--app-safe-bottom')
    document.querySelector('.app-shell').scrollTop = 0
  })
  await settle()
  await checkFit()
}
