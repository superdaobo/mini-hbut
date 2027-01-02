import assert from 'node:assert/strict'

// The compact demo uses a date rail. These regressions were reported in the
// dark "glance" layout, including on small Android-sized windows.
export async function verifyGlassFeedback({ page, $, tab, shot, settle, checkFit, openSettings }) {
  const shell = $('.app-shell')
  const ready = () => page.waitForFunction(() => !document.querySelector('[data-lg-opening],[data-tab-enter],[data-tab-exit]'))
  async function escape(panel) {
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'detached' })
  }
  // Content follows the opening glass. Once the title is legible, the top
  // edge should approach its destination without bouncing up and down.
  async function landsOnce(title) {
    const reversal = await title.evaluate(async el => {
      const layer = el.closest('[role=dialog]').parentElement
      const frames = []
      const start = performance.now()
      do {
        if (Number(getComputedStyle(el).opacity) > .1) frames.push(el.getBoundingClientRect().top)
        if (!layer.hasAttribute('data-lg-opening')) break
        await new Promise(requestAnimationFrame)
      } while (performance.now() - start < 1800)
      if (!frames.length || layer.hasAttribute('data-lg-opening')) return null
      let nearest = Infinity
      let bounce = 0
      for (const top of frames) {
        nearest = Math.min(nearest, top)
        bounce = Math.max(bounce, top - nearest)
      }
      return bounce
    })
    assert.ok(reversal !== null && reversal <= .5, 'Sheet title bounced back by ' + reversal + 'px')
  }
  async function bottomDistance(last) {
    await shell.evaluate(el => { el.scrollTop = el.scrollHeight })
    await settle()
    return last.evaluate(el => innerHeight - el.getBoundingClientRect().bottom)
  }
  // The first click must work even when the moving lens has not compiled yet.
  await tab(3, '.me-view')
  await $('.kit-dock [role=tablist][data-glass-ready]').waitFor({ timeout: 23000 })
  assert.equal(await $('.kit-dock [role=tab]').nth(3).getAttribute('aria-selected'), 'true')
  const settings = $('.me-view .grid-item').filter({ hasText: 'settings' }).first()
  const settingsBottom = await settings.evaluate(el => el.getBoundingClientRect().bottom)
  assert.ok(settingsBottom < (await $('.kit-dock').boundingBox()).y, 'First row should clear the dock')
  await shell.evaluate(el => { el.scrollTop = 300 })
  // Sample actual frames rather than only checking the destination.
  const check = await shell.evaluateHandle(shell => {
    const stage = shell.querySelector('.view-transition-root')
    const state = { blank: 0, double: 0, oldCanvas: 0, raf: 0 }
    const sample = () => {
      const pages = Array.from(stage.children).filter(p => p.offsetWidth > 0)
      const width = stage.clientWidth
      const strips = pages.map(p => {
        const r = p.getBoundingClientRect()
        return [Math.max(0, r.left), Math.min(width, r.right)]
      })
      const covered = strips.reduce((sum, [left, right]) => sum + Math.max(0, right - left), 0)
      if (covered < width - 2 || Number(getComputedStyle(stage).opacity) === 0) state.blank++
      if (covered > width + 2) state.double++
      const canvas = stage.querySelector('[data-tab-enter] .home-search-pill canvas')
      if (canvas && getComputedStyle(canvas).visibility !== 'hidden') state.oldCanvas++
      state.raf = requestAnimationFrame(sample)
    }
    sample()
    return state
  })
  await tab(0, '.dashboard-root')
  await ready()
  assert.deepEqual(await check.evaluate(state => {
    cancelAnimationFrame(state.raf)
    return [state.blank, state.double, state.oldCanvas]
  }), [0, 0, 0])
  await check.dispose()
  await shot('glass-return-home')

  const show = $('.agenda-foot [aria-expanded=false]')
  const collapse = $('.agenda-list-title [aria-expanded=true]')
  await show.focus()
  await page.keyboard.press('Enter')
  await collapse.waitFor()
  assert.equal(await $('.agenda-row').count(), 2)
  assert.ok(await collapse.evaluate(el => el === document.activeElement))
  await settle()
  const item = $('.agenda-row').first()
  await item.click()
  const detail = $('.glass-detail-panel')
  await detail.waitFor()
  await ready()
  await detail.locator('.glass-sheet-optic').waitFor()
  await shot('glass-detail')
  // An interrupted child effect must not leave an invisible dialog above the page.
  const suspended = await detail.evaluate(panel => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    return Promise.resolve().then(() => {
      const child = panel.querySelector('.glass-detail-body').getAnimations()[0]
      child?.pause()
      return !!child
    })
  })
  assert.equal(suspended, true)
  await detail.waitFor({ state: 'detached' })
  assert.ok(await item.evaluate(el => el === document.activeElement))
  // Dismiss before the browser can advance the first frame. No rewind flash.
  assert.equal(await item.evaluate(async el => {
    el.click()
    await Promise.resolve()
    const button = document.querySelector('.glass-detail-panel .sheet-dismiss')
    if (!button) return false
    button.click()
    await Promise.resolve()
    return !document.querySelector('.glass-detail-overlay')
  }), true)
  assert.ok(await item.evaluate(el => el === document.activeElement))
  await collapse.click()
  await show.waitFor()
  await settle()
  assert.equal(await $('.agenda-row').count(), 0)

  // The field is editable while it rises. Idle scopes must respect IME input,
  // keep focus and shrink away when the user starts an unrestricted search.
  const field = $('.home-search-editor')
  await $('.home-search-pill').click()
  await field.waitFor()
  await field.fill('电费')
  await ready()
  assert.ok(await $('.home-answer, .home-search-item').count() > 0)
  await field.fill('')
  await field.dispatchEvent('compositionstart')
  await page.waitForTimeout(2050)
  assert.equal(await $('.search-buds.apart').count(), 0)
  // Gboard keeps even a Latin word composing until Space. Matches and
  // clear must reflect the text in the field before the composition ends.
  await field.evaluate(el => {
    el.value = 'dianfei'
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'dianfei', isComposing: true }))
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))
  })
  await $('.home-answer, .home-search-item').first().waitFor()
  await $('.home-search-clear').click()
  assert.ok(await field.evaluate(el => el.value === '' && document.activeElement === el))
  await field.dispatchEvent('compositionend')
  const buds = $('.search-buds.apart')
  await buds.locator('[data-layer=course]').click()
  await $('.search-scope').waitFor()
  assert.ok(await field.evaluate(el => document.activeElement === el))
  assert.ok(await $('.home-search-item').count() > 0)
  await field.fill('电费')
  await $('.home-search-item').first().waitFor({ state: 'detached' })
  assert.equal(await $('.home-answer').count(), 0)
  await $('.home-search-clear').click()
  await field.press('Backspace')
  await $('.search-scope').waitFor({ state: 'detached' })
  await field.fill('电费')
  await $('.home-answer, .home-search-item').first().waitFor()
  assert.equal(await buds.count(), 0)
  const filters = $('.search-layer-chips')
  assert.equal(await filters.count(), 0)
  await field.fill('学')
  await filters.locator('[data-layer=course]').click()
  assert.equal(await field.inputValue(), '学')
  assert.ok(await field.evaluate(el => document.activeElement === el))
  assert.deepEqual(await $('.home-search-results section > p').allTextContents(), ['本周课程'])
  await $('.search-scope').click()
  await filters.locator('[data-layer=service]').waitFor()
  assert.equal(await field.inputValue(), '学')
  await escape($('.home-search-overlay'))
  await checkFit()

  await tab(1, '.schedule-view')
  const dock = $('.kit-dock [role=tablist]')
  const grid = $('.schedule-view .grid-body')
  await grid.evaluate(el => { el.scrollTop = 40 })
  assert.ok(await grid.evaluate(el => el.scrollTop > 0))
  assert.match(await dock.evaluate(el => getComputedStyle(el).backdropFilter), /blur/)
  const lastSlot = grid.locator('.time-axis .time-slot').last()
  await grid.evaluate(el => { el.scrollTop = el.scrollHeight })
  const endGap = (await dock.boundingBox()).y - await lastSlot.evaluate(el => el.getBoundingClientRect().bottom)
  assert.ok(endGap >= 0 && endGap < 64, 'Grid should reserve a single dock gap: ' + endGap)
  const menu = $('.schedule-topbar .menu-btn')
  await menu.click()
  const tools = $('[data-sheet-entry="schedule-tools"]')
  await tools.waitFor()
  await landsOnce(tools.locator('.drawer-title'))
  await ready()
  assert.equal(await tools.locator('.drawer-control[role=radiogroup]').count(), 3)
  await shot('glass-schedule-tools')
  const term = tools.locator('.drawer-select .ios26-select-trigger')
  assert.equal(await term.locator('canvas').count(), 0, 'Do not refract the underlying courses twice')
  await term.click()
  const terms = $('[data-sheet-entry="choices"]')
  await terms.waitFor()
  await ready()
  await escape(terms)
  assert.equal(await term.evaluate(el => el === document.activeElement), true)
  await tools.locator('.drawer-panel').evaluate(el => { el.scrollTop = el.scrollHeight })
  await escape(tools)
  assert.equal(await menu.evaluate(el => el === document.activeElement), true)
  const week = $('.schedule-topbar .ios26-select-trigger')
  await week.click()
  await landsOnce(terms.locator('.ios26-select-title'))
  await escape(terms)
  assert.equal(await week.evaluate(el => el === document.activeElement), true)

  await tab(2, '.notification-view')
  const openNotifications = $('.notification-view .header-pill')
  const geometry = () => shell.evaluate(el => [el.scrollHeight, el.scrollTop])
  const notificationSize = await geometry()
  await openNotifications.click()
  const settingsPanel = $('#notify-settings-sheet')
  const toggle = settingsPanel.locator('.glass-switch input:not(:disabled)').first()
  await toggle.waitFor()
  await landsOnce(settingsPanel.locator('header'))
  await settle()
  await ready()
  await shot('glass-notification-settings')
  assert.deepEqual(await geometry(), notificationSize)
  assert.ok(await settingsPanel.evaluate(panel => !panel.closest('.app-shell')))
  for (const button of ['.types-heading .layout-edit-btn', '.action-btn']) {
    const pill = settingsPanel.locator(button).first()
    assert.ok(await pill.evaluate(el => {
      const css = getComputedStyle(el)
      return parseFloat(css.borderRadius) >= el.offsetHeight / 2 && css.boxShadow !== 'none'
    }), 'Teleported settings lost the button material on ' + button)
  }
  const lens = settingsPanel.locator('.glass-switch .lens').first()
  const resting = await lens.evaluate(el => getComputedStyle(el, '::after').backdropFilter)
  assert.equal(resting, 'none', 'A resting switch must not sample a backdrop')
  const panel = await settingsPanel.boundingBox()
  assert.ok(panel.y + panel.height <= (await dock.boundingBox()).y)
  const before = await toggle.isChecked()
  // A short tap has no intermediate pointermove. It must still lift the
  // lens, and rapid reversals must settle on the last requested value.
  const crossing = await toggle.evaluate(async el => {
    el.click()
    await Promise.resolve()
    const lens = el.closest('.glass-switch').querySelector('.lens')
    const gliding = lens.classList.contains('gliding')
    el.click()
    return gliding
  })
  assert.ok(crossing)
  await page.waitForFunction(() => !document.querySelector('#notify-settings-sheet .lens.gliding'))
  assert.equal(await toggle.isChecked(), before)
  await toggle.scrollIntoViewIfNeeded()
  const box = await toggle.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const dragSwitch = async () => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + (before ? -17 : 17), y, { steps: 6 })
  }
  await dragSwitch()
  await page.waitForFunction(() => {
    const el = document.querySelector('#notify-settings-sheet .glass-switch .lens.gliding')
    return el && getComputedStyle(el, '::after').opacity > .6
  })
  assert.ok(await lens.evaluate(el => {
    const rail = getComputedStyle(el.parentElement, '::before')
    return rail.maskImage.includes('linear-gradient') && el.getBoundingClientRect().width < 48
  }), 'The color boundary should follow a compact lens while dragging')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.equal(await toggle.isChecked(), before)
  assert.equal(await settingsPanel.isVisible(), true)
  await dragSwitch()
  assert.equal(await toggle.isChecked(), before)
  await page.mouse.up()
  await settle()
  assert.equal(await toggle.isChecked(), !before)
  await toggle.press('Space')
  await settle()
  assert.equal(await toggle.isChecked(), before)
  await page.waitForFunction(() => !document.querySelector('#notify-settings-sheet .lens.gliding'))
  assert.equal(await lens.evaluate(el => getComputedStyle(el, '::after').backdropFilter), 'none')
  const times = settingsPanel.locator('.sync-interval-row .ios26-select-trigger')
  assert.equal(await times.count(), 2)
  assert.equal(await times.locator('.ios26-select-arrow').count(), 0)
  const interval = times.first()
  await interval.click()
  await terms.waitFor()
  await ready()
  assert.ok(await terms.evaluate(el => el.hasAttribute('data-value-menu') && el.hasAttribute('data-picker-attached')))
  assert.equal(await terms.locator('.ios26-select-title, .ios26-select-cancel').count(), 0)
  const finalInterval = terms.locator('.ios26-select-item').last()
  const finalLabel = await finalInterval.locator('.ios26-select-item-label').innerText()
  await page.keyboard.press('End')
  assert.ok(await finalInterval.evaluate(el => el === document.activeElement))
  await page.keyboard.press('Enter')
  await terms.waitFor({ state: 'detached' })
  assert.ok((await interval.innerText()).includes(finalLabel.trim()))
  assert.ok(await interval.evaluate(el => el === document.activeElement))
  const reminder = times.last()
  await reminder.click()
  await terms.waitFor()
  await ready()
  assert.ok(await terms.evaluate(el => el.hasAttribute('data-picker-attached')))
  const lastTime = terms.locator('.ios26-select-item').last()
  await page.keyboard.press('End')
  assert.ok(await lastTime.evaluate(el => {
    const box = el.getBoundingClientRect()
    const list = el.parentElement.getBoundingClientRect()
    return el === document.activeElement && box.bottom <= list.bottom + 1 && box.bottom <= innerHeight
  }))
  await shot('glass-reminder-values')
  await escape(terms)
  assert.ok(await reminder.evaluate(el => el === document.activeElement))
  assert.equal(await settingsPanel.isVisible(), true)
  assert.deepEqual(await geometry(), notificationSize)
  await escape(settingsPanel)
  assert.ok(await openNotifications.evaluate(el => el === document.activeElement))
  assert.deepEqual(await geometry(), notificationSize)
  await checkFit()

  await openNotifications.click()
  await settingsPanel.waitFor()
  await ready()
  await openSettings()
  await settingsPanel.waitFor({ state: 'detached' })
  await $('.settings-choices [role=radio]').first().waitFor()
  assert.ok(await $('.settings-toolbar').evaluate(toolbar => {
    const back = toolbar.querySelector('header button')
    const first = toolbar.querySelector('[role=radio]')
    const gap = first.getBoundingClientRect().top - back.getBoundingClientRect().bottom
    return getComputedStyle(toolbar).position === 'sticky' &&
      getComputedStyle(back.parentElement).zIndex === 'auto' &&
      getComputedStyle(first.parentElement).overflow === 'visible' && gap >= 9
  }), 'Keep the pressed tab lens clear of the sticky header and back button')
  await shot('glass-settings')
  // Readable labels and a visible focus return are separate from the glass
  // canvas. A pointer press should never dim the keyboard outline or text.
  const navStyle = $('[data-preference="navStyle"] .ios26-select-trigger')
  await navStyle.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await navStyle.locator('canvas[aria-hidden]').waitFor()
  await $('[data-preference="navStyle"] [data-glass-ready][data-glass-tone="dark"]').waitFor()
  assert.ok(await navStyle.evaluate(el => {
    const canvas = el.querySelector('canvas[aria-hidden]')
    return Number(getComputedStyle(canvas).opacity) < .5 &&
      getComputedStyle(el.querySelector('.ios26-select-text')).opacity === '1'
  }), 'Only the highlight should dim on a dark card')
  await navStyle.press('Enter')
  const styleMenu = $('.ios26-select-overlay[data-value-menu]')
  const styleItem = styleMenu.locator('.ios26-select-item').first()
  await styleItem.waitFor()
  await ready()
  assert.equal(await styleItem.evaluate(el => getComputedStyle(el).boxShadow), 'none',
    'Glass rows must not cast the full-size legacy menu shadow')
  await escape(styleMenu)
  assert.ok(await navStyle.evaluate(el => el.matches(':focus-visible') &&
    getComputedStyle(el).outlineStyle !== 'none'), 'Escape should return visible keyboard focus')
  await shot('glass-settings-focus')
  const gap = await bottomDistance($('.settings-section').last())
  assert.ok(gap >= 0 && gap <= 48, 'Settings should end near the last section: ' + gap)
  await $('.settings-choices button').nth(1).click()
  await settle()
  assert.equal(await shell.evaluate(el => el.scrollTop), 0)
  await $('.settings-view header button').first().click()
  await $('.me-view').waitFor()
  await settle()
  await tab(0, '.dashboard-root')
  await $('.home-quick-card').getByText('考试安排', { exact: true }).first().click()
  await $('.exam-page').waitFor()
  await ready()
  const distance = await bottomDistance($('.exam-updated-at'))
  assert.ok(distance >= 0 && distance <= 48, 'Exam page should end near the timestamp: ' + distance)
  await shot('glass-exam-bottom')
  await checkFit()
}
