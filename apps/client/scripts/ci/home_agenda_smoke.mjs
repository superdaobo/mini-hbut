import assert from 'node:assert/strict'

// 固定本地校历与时间。演示账户周五上午一二节上课，三四节空闲，晚上九十节有课。
export const agendaScenario = {
  locale: 'zh-CN', width: 390, height: 844, settings: { appearanceTheme: 'liquid-glass' },
  at: '2026-12-11T08:05:00+08:00'
}

export async function verifyAgenda({ page, $, shot, settle, checkFit, waitForHome, tab }) {
  const advance = async (time, date = '2026-12-11') => {
    await page.clock.setFixedTime(new Date(date + 'T' + time + ':00+08:00'))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await settle()
  }
  const hero = $('.agenda-moment')
  const resize = async (width, height) => {
    await page.setViewportSize({ width, height })
    await page.waitForFunction(() => Math.abs(document.querySelector('.app-viewport').offsetHeight - innerHeight) <= 1)
  }
  const dates = $('.agenda-week button')
  const picked = () => $('.agenda-week [aria-pressed="true"]').getAttribute('data-day')
  const dialog = $('.t-modal__container')
  const pressBack = () => page.evaluate(() =>
    window.dispatchEvent(new CustomEvent('hbu-overlay-back', { cancelable: true })))
  await hero.waitFor()
  assert.equal(await dates.count(), 7)
  assert.equal(await picked(), '2026-12-11')
  assert.equal(await hero.getAttribute('data-mode'), 'soon')
  assert.match(await hero.innerText(), /15 分钟/)
  assert.doesNotMatch(await $('.home-agenda').innerText(), /导航|路线|去上课/)
  await advance('08:55')
  assert.equal(await hero.getAttribute('data-mode'), 'during')
  assert.match(await hero.innerText(), /剩余 60 分钟/)
  await shot('agenda-during')
  await hero.click()
  await dialog.waitFor()
  assert.match(await dialog.innerText(), /一教 301/)
  assert.equal(await $('.app-shell').evaluate(el => el.style.overflowY), 'hidden')
  assert.equal(await pressBack(), false)
  await dialog.waitFor({ state: 'hidden' })
  assert.notEqual(await $('.app-shell').evaluate(el => el.style.overflowY), 'hidden')

  // #1011 模拟超长的无空格课名。标题容器可被截断，按钮和时间必须仍在卡片内部。
  await resize(320, 568)
  const labels = $('.moment-title, .row-info strong')
  const originals = await labels.allTextContents()
  assert.equal(originals.length, 2)
  await labels.evaluateAll(items => items.forEach(label => { label.textContent = 'COMPILER_编译原理'.repeat(20) }))
  await settle()
  const overflow = await page.evaluate(() => {
    const root = document.querySelector('.home-agenda').getBoundingClientRect()
    return [...document.querySelectorAll('.agenda-moment, .agenda-moment span, .agenda-row, .agenda-row > *, .row-info strong')]
      .flatMap(el => {
        const box = el.getBoundingClientRect()
        if (box.width > 0 && box.left >= root.left && box.right <= root.right) return []
        return [{ name: el.className, width: box.width, left: box.left, right: box.right }]
      })
  })
  assert.deepEqual(overflow, [])
  await checkFit()
  await shot('agenda-long')
  await labels.evaluateAll((items, text) => items.forEach((el, i) => { el.textContent = text[i] }), originals)
  await resize(390, 844)
  await advance('10:07')
  const gap = $('.agenda-gap')
  await gap.waitFor()
  assert.match(await gap.innerText(), /3–4/)
  await shot('agenda-gap')
  await gap.click()
  await $('.classroom-result-meta').filter({ hasText: '第3,4节' }).waitFor()
  assert.match(await $('.classroom-slot').innerText(), /10:15.*11:50/)
  await checkFit()
  await shot('agenda-rooms')
  await $('.classroom-slot button').click()
  await $('.classroom-filter-label').first().waitFor()
  await $('.classroom-page header button').first().click()
  await waitForHome()
  await settle()
  await dates.nth(1).click()
  assert.equal(await picked(), '2026-12-12')
  assert.equal(await gap.count(), 0)
  await tab(2, '.notification-view')
  await tab(0, '.dashboard-root')
  assert.equal(await picked(), '2026-12-12')
  await dates.first().click()
  await $('.agenda-foot [aria-expanded="false"]').click()
  assert.equal(await $('.agenda-row').count(), 2)
  assert.equal(await $('.agenda-row.done').count(), 1)
  await $('.agenda-row').first().click()
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await $('.agenda-link[aria-expanded="true"]').click()
  await advance('22:15')
  assert.equal(await hero.getAttribute('data-mode'), 'preview')
  assert.match(await hero.innerText(), /明早第一节/)
  assert.equal(await picked(), '2026-12-11')
  await shot('agenda-night')
  await $('.agenda-foot .agenda-link').last().click()
  assert.equal(await picked(), '2026-12-12')
  await dates.nth(3).click()
  await advance('00:03', '2026-12-12')
  await $('.agenda-week [aria-current="date"][data-day="2026-12-12"]').waitFor()
  assert.equal(await picked(), '2026-12-12')
}
