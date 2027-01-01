import assert from 'node:assert/strict'

// Follow the entry point the user actually tapped, including with a persisted filter.
export async function verifyGlassRoutes({ page, $, tab, settle, shot, checkFit }) {
  const menu = $('.schedule-topbar .menu-btn')
  const choices = $('.drawer-control').first()
  const events = choices.getByRole('radio', { name: '日程' })
  const dismiss = async () => {
    await page.keyboard.press('Escape')
    await choices.waitFor({ state: 'detached' })
  }
  await tab(1, '.schedule-view')
  await menu.click()
  await events.click()
  await dismiss()
  await tab(0, '.dashboard-root')

  await $('.home-search-pill').click()
  await $('.home-search-sheet input').fill('课表')
  const answer = $('.home-answer')
  await answer.getByText('软件工程导论', { exact: true }).first().waitFor()
  await $('.answer-open').click()
  await $('.day-col.is-target[data-date="2026-12-11"]').waitFor()
  await $('.widget-highlight').filter({ hasText: '软件工程导论' }).first().waitFor()
  await settle()
  await shot('schedule-search-target')
  await menu.click()
  await choices.getByRole('radio', { name: '全部', checked: true }).waitFor()
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('hbu_ui_settings_v2')).scheduleViewMode), 'events')
  await dismiss()
  await tab(0, '.dashboard-root')
  await tab(1, '.schedule-view')
  await menu.click()
  await choices.getByRole('radio', { name: '日程', checked: true }).waitFor()
  await dismiss()

  await tab(2, '.notification-view')
  const grades = $('[data-channel=grades] .notify-open-btn')
  await grades.click()
  await $('.grade-stitch-back').click()
  await grades.waitFor()
  await settle()
  await $('[data-channel=exams] .notify-open-btn').click()
  await $('.exam-page').waitFor()
  await settle()
  await page.goBack()
  await grades.waitFor()
  await settle()
  await checkFit()

  // The notification origin must not leak into a later visit from Home.
  await tab(0, '.dashboard-root')
  await $('.home-quick-card').getByText('成绩查询', { exact: true }).first().click()
  await $('.grade-stitch-back').click()
  await $('.dashboard-root').waitFor()
  await settle()
  await checkFit()
}
