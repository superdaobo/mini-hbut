import assert from 'node:assert/strict'

// 用同一个本地演示账号覆盖从空状态到跨日课表的两种操作路径。
export async function verifyAgendaQuestions(scenario) {
  await scenario({
    locale: 'zh-CN', width: 390, height: 844, at: '2026-12-11T08:55:00+08:00',
    settings: { appearanceTheme: 'liquid-glass', homeLayout: 'glance' }
  }, async ({ $, tab, shot, checkFit }) => {
    const search = $('.home-search-pill')
    const input = $('.home-search-sheet input')
    const answer = $('.home-answer')
    const next = $('.home-answer-chips button').first()
    const expectClass = async (day, name) => {
      await $('.home-search-sheet').waitFor({ state: 'hidden' })
      await $('.day-col.is-target[data-date="' + day + '"]').waitFor()
      await $('.widget-highlight').filter({ hasText: name }).first().waitFor()
      await checkFit()
      await tab(0, '.dashboard-root')
    }
    await search.click()
    assert.match(await next.innerText(), /下一节在哪/)
    assert.match(await answer.innerText(), /概率论与数理统计/)
    await next.click()
    assert.match(await answer.innerText(), /软件工程导论/)
    assert.match(await answer.innerText(), /二教 205/)
    assert.doesNotMatch(await answer.innerText(), /概率论/)
    await input.fill('还有多久下课')
    assert.match(await answer.innerText(), /60 分钟/)
    await input.fill('明天有早八吗')
    assert.match(await answer.innerText(), /没有排课/)
    await input.fill('明早有课吗')
    assert.match(await answer.innerText(), /大学物理实验/)
    assert.equal(await $('.answer-plan').count(), 0)
    await shot('search-tomorrow')
    await $('.answer-open').click()
    await expectClass('2026-12-12', '大学物理实验')
    await search.click()
    await input.fill('下节课在哪上课？')
    assert.match(await answer.innerText(), /18:30/)
    await input.press('Enter')
    await expectClass('2026-12-11', '软件工程导论')
    await tab(1, '.schedule-view')
    assert.equal(await $('.day-col.is-target, .course-card.widget-highlight').count(), 0)
  })
  await scenario({
    locale: 'zh-CN', width: 360, height: 776, colorScheme: 'dark', at: '2026-12-11T10:07:00+08:00',
    settings: { appearanceTheme: 'liquid-glass', homeLayout: 'pocket' }
  }, async ({ page, $, shot, settle }) => {
    // Some WebViews only resize the visual viewport when the keyboard opens.
    const resizeVisible = async (height, top, scale = 1) => {
      await page.evaluate(({ height, top, scale }) => {
        const vv = window.visualViewport
        Object.defineProperties(vv, {
          height: { configurable: true, value: height },
          offsetTop: { configurable: true, value: top },
          scale: { configurable: true, value: scale }
        })
        vv.dispatchEvent(new Event('resize'))
        vv.dispatchEvent(new Event('scroll'))
      }, { height, top, scale })
      await settle()
    }
    await $('.home-search-pill').click()
    const dialog = $('.home-search-sheet')
    const input = dialog.locator('input')
    const content = $('.home-search-content')
    await input.waitFor()
    await settle()
    const inputBottom = async () => {
      const box = await input.boundingBox()
      return box.y + box.height
    }
    const base = await inputBottom()
    assert.ok(base > 700 && base < 776)
    await resizeVisible(337, 36)
    const short = await dialog.boundingBox()
    assert.ok(short.y >= 36 && short.y + short.height <= 373)
    assert.ok(await inputBottom() > 318)
    await shot('pocket-search-keyboard')
    await $('.home-answer-chips button').first().click()
    assert.equal(await input.inputValue(), '明早有课吗')
    assert.match(await $('.home-answer').innerText(), /大学物理实验/)
    await input.fill('a')
    await content.evaluate(node => { node.scrollTop = node.scrollHeight })
    assert.ok(await content.evaluate(node => node.scrollTop > 0))
    await input.fill('下一节课')
    assert.equal(await content.evaluate(node => node.scrollTop), 0)
    assert.match(await $('.home-answer').innerText(), /软件工程导论/)
    await resizeVisible(337, 36, 2)
    assert.equal(await inputBottom(), base)
    await resizeVisible(776, 0)
    assert.equal(await inputBottom(), base)
    await input.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await resizeVisible(350, 0)
    await $('.home-search-pill').click()
    await input.waitFor()
    await settle()
    assert.ok(await inputBottom() < 350)
    await input.press('Escape')
  })
}
