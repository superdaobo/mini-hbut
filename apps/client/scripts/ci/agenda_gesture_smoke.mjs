import assert from 'node:assert/strict'

export async function verifyAgendaGestures({ $, page, checkFit, shot, settle }) {
  const week = $('.agenda-week')
  const buttons = week.locator('button')
  const picked = () => week.locator('[aria-pressed="true"]').getAttribute('data-day')
  const isPicked = async index => {
    assert.equal(await picked(), await buttons.nth(index).getAttribute('data-day'))
    assert.equal(await week.locator('[tabindex="0"]').getAttribute('data-day'), await picked())
  }
  const box = await week.boundingBox()
  const x = i => box.x + box.width * (i + .5) / 7
  const y = box.y + box.height / 2
  await page.mouse.move(x(0), y)
  await page.mouse.down()
  await page.mouse.move(x(4), y, { steps: 10 })
  await isPicked(4)
  assert.equal(await week.evaluate(node => node.classList.contains('is-scrubbing')), true)
  await shot('agenda-drag-preview')
  await page.mouse.up()
  await isPicked(4)
  for (const [key, index] of [['ArrowLeft', 3], ['End', 6], ['ArrowRight', 6], ['Home', 0]]) {
    await page.keyboard.press(key)
    await isPicked(index)
    assert.equal(await page.evaluate(() => document.activeElement.dataset.day), await picked())
  }
  await page.mouse.move(x(2), y)
  await page.mouse.down()
  await page.mouse.move(x(5), y, { steps: 4 })
  await isPicked(5)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await isPicked(0)
  await buttons.nth(1).click()
  await isPicked(1)

  // Exercise native scrolling and compatibility clicks with real Chromium touch dispatch.
  const session = await page.context().newCDPSession(page)
  const touch = (type, i, dy = 0) => session.send('Input.dispatchTouchEvent', {
    type, touchPoints: i === undefined ? [] : [{ x: x(i), y: y + dy }]
  })
  try {
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    await touch('touchStart', 1)
    await touch('touchMove', 3)
    await touch('touchMove', 5)
    await settle()
    await isPicked(5)
    await touch('touchCancel')
    await settle()
    await isPicked(1)
    await touch('touchStart', 1)
    await touch('touchMove', 3)
    await touch('touchMove', 4)
    await touch('touchEnd')
    await settle()
    await isPicked(4)
    await checkFit()
    await touch('touchStart', 2)
    for (let offset = -12; offset > -85; offset -= 12) await touch('touchMove', 2, offset)
    await touch('touchEnd')
    await page.waitForFunction(() => document.querySelector('.app-shell').scrollTop > 5)
    await isPicked(4)
    assert.equal(await page.evaluate(() => String(window.getSelection())), '')
  } finally {
    await session.detach()
  }
}
