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
}
