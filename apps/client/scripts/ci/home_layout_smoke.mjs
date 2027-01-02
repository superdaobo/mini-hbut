import assert from 'node:assert/strict'

const styles = ['glance', 'pocket']
const option = name => '[data-layout-option="' + name + '"] input'
const at = '2026-12-11T10:07:00+08:00'

async function verifyVisibility({ $, checkFit }, layout, firstScreen) {
  await checkFit()
  const dashboard = $('.dashboard-root')
  assert.equal(await dashboard.getAttribute('data-home-layout'), layout)
  const icons = $('.home-quick-list .home-service-glyph')
  assert.equal(await icons.count(), layout === 'compact' ? 0 : await $('.home-quick-list button').count())
  assert.deepEqual(await icons.evaluateAll(nodes => nodes.filter(svg => {
    const shape = svg.querySelector('path[stroke]')
    return svg.getAttribute('aria-hidden') !== 'true' || !shape || shape.getTotalLength() < 10 ||
      svg.getBoundingClientRect().width < 20 || getComputedStyle(svg).color === getComputedStyle(svg).backgroundColor
  }).map(el => el.parentNode.dataset.module)), [])
  assert.equal(await $('.app-shell').getAttribute('data-home-surface'), layout)
  assert.doesNotMatch(await $('.home-agenda').innerText(), /导航|路线|去上课/)
  const root = await dashboard.boundingBox()
  const bar = await $('.bottom-tab-bar').boundingBox()
  const search = await $('.home-search-pill').boundingBox()
  if (styles.includes(layout)) {
    const moment = await $('.agenda-moment').boundingBox()
    assert.ok(moment.y + moment.height <= search.y, layout + ' must show the class before search')
    assert.equal(await $('.pocket-switch [role="radiogroup"] button').count(), layout === 'pocket' ? 3 : 0)
  }
  const controls = await $('.home-quick-list button, .home-directory-bar button, .pocket-switch button').evaluateAll(nodes =>
    nodes.map(n => [n.innerText, n.offsetWidth, n.offsetHeight, n.getBoundingClientRect().bottom]))
  assert.ok(controls.length >= 5)
  for (const [label, width, height, bottom] of controls) {
    assert.ok(width >= 42 && height >= 42, label + ' needs a usable target ' + [width, height])
    if (firstScreen) assert.ok(bottom <= bar.y, layout + ' dock covers ' + label)
  }
  const clipped = await dashboard.evaluate(node => [...node.querySelectorAll(
    '.home-quick-label, .layout-caption, .pocket-switch button, .agenda-week button, .dayline-item, .dayline-gap'
  )].filter(el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 ||
    (el.classList.contains('home-quick-label') && el.clientWidth < 34)).map(el => [el.className, el.innerText]))
  assert.deepEqual(clipped, [])
  assert.ok(search.x >= root.x - 1 && search.width >= root.width - 64)
  if (firstScreen) assert.ok(search.y + search.height <= bar.y - 4)
  if (layout === 'pocket') {
    const surface = await $('.home-agenda').evaluate(el => getComputedStyle(el).backgroundColor)
    assert.equal(surface, 'rgba(0, 0, 0, 0)', 'The hero was covered by a legacy panel')
  }
}

async function verifyScrub({ $, page, settle }) {
  const dates = $('.agenda-week button')
  const first = await dates.first().boundingBox()
  const last = await dates.last().boundingBox()
  const y = first.y + first.height / 2
  const before = await $('.moment-title').innerText()
  await page.mouse.move(first.x + first.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(last.x + last.width / 2, y, { steps: 10 })
  await $('.agenda-week.is-scrubbing').waitFor()
  assert.notEqual(await $('.moment-title').innerText(), before)
  assert.ok(Math.abs(first.y - (await dates.last().boundingBox()).y) <= 1, 'Date rail moved during drag')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await settle()
  assert.equal(await $('.moment-title').innerText(), before)
  await dates.first().focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await dates.nth(1).getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Home')
  assert.equal(await dates.first().getAttribute('aria-pressed'), 'true')
}

async function verifyDirectoryTabs({ $, page, settle }) {
  const strip = $('.home-feature-tabs')
  const tabs = strip.getByRole('tab')
  const panel = $('.home-feature-grid')
  const count = await tabs.count()
  assert.ok(count > 1)
  const selected = strip.locator('[aria-selected="true"]')
  const check = async index => {
    await settle()
    assert.equal(await strip.locator('[tabindex="0"]').count(), 1)
    assert.equal(await selected.getAttribute('id'), await tabs.nth(index).getAttribute('id'))
    assert.equal(await panel.getAttribute('aria-labelledby'), await selected.getAttribute('id'))
    assert.equal(await panel.getAttribute('id'), await selected.getAttribute('aria-controls'))
    assert.ok(await selected.evaluate(el => {
      const box = el.parentElement.getBoundingClientRect()
      const rect = el.getBoundingClientRect()
      return document.activeElement === el && rect.height >= 44 && rect.left >= box.left - 1 && rect.right <= box.right + 1
    }))
  }
  await selected.focus()
  await page.keyboard.press('End')
  await check(count - 1)
  await page.keyboard.press('ArrowRight')
  await check(0)
  await page.keyboard.press('ArrowLeft')
  await check(count - 1)
  await page.keyboard.press('Home')
  await check(0)
  await page.keyboard.press('Tab')
  assert.ok(await panel.evaluate(el => el.contains(document.activeElement)))
}

async function verifySwitching(tools) {
  const { $, page, settle, shot, checkFit, waitForHome, tab } = tools
  const edit = $('.home-edit-shortcuts')
  const panel = $('.quick-entry-editor-panel')
  const save = $('.quick-entry-save')
  const picker = name => $(option(name))
  const key = 'hbu_ui_settings_v2'
  const settings = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key)
  const pins = () => $('.home-quick-list [data-module]').evaluateAll(list => list.map(el => el.dataset.module))
  const initial = await pins()
  const before = await settings()
  const change = async (name, confirm = true) => {
    await edit.click()
    await panel.waitFor()
    await settle()
    assert.deepEqual(await panel.locator('[data-layout-option]').evaluateAll(nodes =>
      nodes.map(node => node.dataset.layoutOption)), ['glance', 'pocket', 'compact'])
    await picker(name).check()
    assert.ok(await picker(name).isChecked())
    if (confirm) await save.click()
    else await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    await settle()
    if (confirm) assert.equal((await settings()).homeLayout, name)
    const after = await settings()
    for (const prop of ['motionScale', 'visualEffects', 'appearanceTheme', 'workspaceLayout']) {
      assert.deepEqual(after[prop], before[prop], prop + ' was unexpectedly changed')
    }
  }
  await verifyVisibility(tools, 'glance', true)
  await shot('layouts-glance')
  assert.equal(await $('.agenda-previous').count(), 1)
  assert.equal(await $('.home-agenda .agenda-week, .agenda-row').count(), 0)
  assert.equal(await $('.moment-time strong').innerText(), '18:30')
  assert.equal(await $('.moment-title').innerText(), '软件工程导论')
  await $('.agenda-foot [aria-expanded="false"]').click()
  assert.deepEqual(await $('.agenda-row strong').allTextContents(), ['概率论与数理统计', '软件工程导论'])
  await $('.agenda-link[aria-expanded="true"]').click()
  await change('pocket', false)
  assert.equal((await settings()).homeLayout, 'glance')
  await change('pocket')
  await verifyVisibility(tools, 'pocket', true)
  await shot('layouts-pocket')
  assert.deepEqual(await pins(), initial)
  const tabs = $('.pocket-switch [role="radiogroup"] button')
  assert.equal(await tabs.count(), 3)
  await tabs.nth(1).click()
  await $('.dayline').waitFor()
  assert.equal(await $('.home-quick-card, .dayline-gap').count(), 0)
  assert.equal(await $('.agenda-gap').count(), 1)
  assert.equal(await $('.dayline-item.done').count(), 1)
  assert.equal(await $('.dayline-now time').innerText(), '10:07')
  assert.match(await $('.agenda-gap').innerText(), /3–4/)
  await $('.agenda-gap').click()
  await $('.classroom-result-meta').filter({ hasText: '第3,4节' }).waitFor()
  await $('.classroom-page header button').first().click()
  await waitForHome()
  await settle()
  await $('.dayline-item').last().click()
  await $('.agenda-detail').waitFor()
  assert.match(await $('.agenda-detail').innerText(), /二教 205/)
  await page.keyboard.press('Escape')
  await $('.agenda-detail').waitFor({ state: 'hidden' })
  await verifyScrub(tools)
  await shot('layouts-pocket-day')
  await $('.pocket-search').click()
  await $('.home-search-sheet').waitFor()
  await page.keyboard.press('Escape')
  await $('.home-search-sheet').waitFor({ state: 'hidden' })
  await $('.agenda-week button').nth(1).click()
  assert.equal(await $('.dayline-now').count(), 0)
  await tabs.nth(2).click()
  await $('.home-feature-grid').waitFor()
  assert.equal(await $('.home-feature-grid .home-service-glyph').count(), await $('.home-feature-grid button').count())
  assert.equal(await $('.dayline, .home-quick-card').count(), 0)
  assert.match(await $('.moment-title').innerText(), /软件工程导论/)
  await checkFit()
  await shot('layouts-pocket-all')
  await verifyDirectoryTabs(tools)
  await tabs.first().click()
  assert.deepEqual(await pins(), initial)
  await $('.home-quick-list [data-module="exams"]').click()
  await $('.exam-page').waitFor()
  await $('.exam-page header button').first().click()
  await waitForHome()
  await settle()
  await page.reload()
  await waitForHome()
  await settle()
  await verifyVisibility(tools, 'pocket', true)
  await page.setViewportSize({ width: 1024, height: 820 })
  await page.waitForFunction(() => Math.abs(document.querySelector('.app-viewport').offsetHeight - innerHeight) <= 1)
  await $('.dayline').waitFor()
  assert.equal(await $('.pocket-switch').count(), 0)
  await checkFit()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForFunction(() => Math.abs(document.querySelector('.app-viewport').offsetHeight - innerHeight) <= 1)
  await tabs.first().waitFor()
  await settle()
  await change('compact')
  assert.equal(await $('.dashboard-root').getAttribute('data-home-layout'), 'compact')
  await verifyScrub(tools)
  assert.equal(await $('.home-quick-list .home-service-glyph').count(), 0)
  assert.ok(await $('.app-shell').evaluate(el => el.scrollHeight - el.clientHeight <= 1),
    'a short day should not scroll through a second dock spacer')
  assert.deepEqual(await pins(), initial)
  await tab(1, '.schedule-view')
  assert.equal(await $('.app-shell').getAttribute('data-home-surface'), null)
}

async function verifySmall(tools, layout, locale) {
  const { page, $, settle, shot, checkFit } = tools
  await verifyVisibility(tools, layout, false)
  await shot('layouts-' + layout + '-' + locale)
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  await settle()
  await checkFit()
  await $('.app-shell').evaluate(el => { el.scrollTop = el.scrollHeight })
  await settle()
  const dock = await $('.bottom-tab-bar').boundingBox()
  const last = await $(layout === 'pocket' ? '.home-quick-list button' : '.home-directory-bar button').last().boundingBox()
  assert.ok(last.y + last.height <= dock.y, layout + ' last action inaccessible')
  await $('.home-edit-shortcuts').evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await $('.home-edit-shortcuts').click()
  await $('.home-layout-picker').waitFor()
  await settle()
  assert.ok(await $(option(layout)).isChecked())
  assert.ok(await $('.quick-entry-body').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await page.keyboard.press('Escape')
  await $('.quick-entry-editor-panel').waitFor({ state: 'hidden' })
  await $('.home-search-pill').evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await $('.home-search-pill').click()
  await $('.home-search-sheet').waitFor()
  await page.keyboard.press('Escape')
  await $('.home-search-sheet').waitFor({ state: 'hidden' })
}

export async function verifyHomeLayouts(scenario) {
  const settings = { appearanceTheme: 'liquid-glass', homeLayout: 'glance' }
  await scenario({ locale: 'zh-CN', width: 390, height: 844, at, settings }, verifySwitching)
  // A previously reordered Compact home must not move the class below search or detach Pocket's switcher.
  const widgetsOrder = ['module_grid', 'today_panel']
  for (const homeLayout of styles) {
    await scenario({ locale: 'zh-CN', width: 396, height: 758, at: '2026-12-11T19:44:00+08:00',
      settings: { ...settings, homeLayout, workspaceLayout: { home: { widgetsOrder } } } }, async tools => {
      const { $, page, shot, settle } = tools
      await shot('tools-first-' + homeLayout)
      await verifyVisibility(tools, homeLayout, true)
      assert.equal(await $('.agenda-week, .agenda-row').count(), 0)
      await $('.home-edit-shortcuts').click()
      await $('.home-layout-picker').waitFor()
      await $(option('compact')).check()
      await $('.quick-entry-save').click()
      await settle()
      await $('.dashboard-main.is-tools-first').waitFor()
      assert.deepEqual(await page.evaluate(() =>
        JSON.parse(localStorage.getItem('hbu_ui_settings_v2')).workspaceLayout.home.widgetsOrder), widgetsOrder)
    })
  }
  // 周六有两项安排。即使没有横排日期，也能从预告回到今天，且不用默认展开全天。
  await scenario({ locale: 'zh-CN', width: 390, height: 844, at: '2026-12-11T22:15:00+08:00', settings },
    async ({ $ }) => {
      const link = $('.agenda-foot .agenda-link').last()
      assert.equal(await $('.agenda-moment').getAttribute('data-mode'), 'preview')
      await link.click()
      assert.equal(await $('.agenda-moment').getAttribute('data-mode'), 'future')
      assert.equal(await $('.agenda-row').count(), 1)
      await link.click()
      assert.equal(await $('.agenda-moment').getAttribute('data-mode'), 'preview')
      assert.equal(await $('.agenda-week').count(), 0)
    })
  await scenario({ locale: 'zh-CN', width: 390, height: 844, at, settings: { ...settings, homeLayout: 'timeline' } },
    async tools => {
      await verifyVisibility(tools, 'glance', true)
      assert.equal(await tools.$('.agenda-week').count(), 0)
    })
  await scenario({ locale: 'zh-CN', width: 320, height: 600, at,
    settings: { homeLayout: 'compact' } }, async tools => {
    await tools.page.evaluate(() => {
      document.documentElement.style.setProperty('--app-safe-top', '32px')
      document.documentElement.style.setProperty('--app-safe-bottom', '28px')
    })
    await verifySmall(tools, 'compact', 'zh-CN')
  })
  for (const layout of styles) {
    await scenario({ locale: 'zh-CN', width: 320, height: 640, at, settings: { ...settings, homeLayout: layout } },
      async tools => {
        await verifyVisibility(tools, layout, true)
        await tools.page.setViewportSize({ width: 390, height: 774 })
        await tools.page.waitForFunction(() =>
          Math.abs(document.querySelector('.app-viewport').offsetHeight - innerHeight) <= 1)
        await tools.settle()
        await verifyVisibility(tools, layout, true)
        if (layout === 'pocket') {
          await tools.page.evaluate(() => {
            document.documentElement.style.setProperty('--app-safe-top', '40px')
            document.documentElement.style.setProperty('--app-safe-bottom', '30px')
          })
          await tools.settle()
          await verifyVisibility(tools, layout, true)
          await tools.shot('layouts-pocket-insets')
        }
      })
    await scenario({ locale: 'en', width: 320, height: 600, at, colorScheme: 'dark',
      settings: { ...settings, homeLayout: layout, visualEffects: 'reduced' } },
    tools => verifySmall(tools, layout, 'en'))
    await scenario({ locale: 'ja', width: 360, height: 740, at,
      settings: { homeLayout: layout, preset: 'graphite_night' } },
    tools => verifySmall(tools, layout, 'ja'))
  }
}
