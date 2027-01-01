import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from '../../website/open-platform/node_modules/playwright-core/index.mjs'
import { cases, origin, syntheticId } from './fixtures.mjs'
import { isolate } from './network.mjs'
import { installProbe } from './probe.mjs'
import { project } from './metrics.mjs'

const [scenario, count = '1'] = process.argv.slice(2)
const panel = process.argv[4] === '--panel'
if (scenario === '--list') {
  console.log(cases.join('\n'))
  process.exit(0)
}
if (!cases.includes(scenario) || !/^(?:[1-9]|1\d|20)$/.test(count)) {
  console.error('node scripts/interaction-baseline/run.mjs <case> [1..20]\n' + cases.join(' '))
  process.exit(1)
}
const [scene, mode] = scenario.split('-')
const failure = ['denied', 'fail', 'offline'].includes(mode)
const targets = {
  home: ['.agenda-moment', '.t-modal__container'],
  login: ['.agenda-moment', '.t-modal__container'],
  schedule: ['.course-card', '.modal-content .modal-header'],
  grades: ['.grade-card', '.detail-score'],
  entry: ['#featured', '#player #game-back']
}

let step = 'launch'
async function measure(context) {
  const network = await isolate(context, scene, mode, panel)
  await context.exposeFunction('beginM03', network.begin)
  await context.addInitScript(installProbe, { scene, mode, syntheticId })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  let pageErrors = 0
  page.on('pageerror', () => pageErrors++)
  const show = selector => page.locator(selector).first().waitFor({ state: 'visible' })
  const click = selector => page.locator(selector).first().click()
  const go = async suffix => {
    await page.goto(origin + '/' + suffix, { waitUntil: 'domcontentloaded' })
    if (scene !== 'entry') await show('.bottom-tab-bar')
  }
  const tab = index => page.locator('.bottom-tab-bar .tab-item').nth(index - 1).click()
  const enter = () => scene === 'schedule' ? tab(2) : click('.home-quick-list > *')
  step = 'prepare'
  try {
    if (scene === 'entry') {
      network.begin()
      await go('?container=miniapp')
      if (['first', 'denied'].includes(mode)) {
        step = 'confirm'
        await page.waitForURL('**/confirm')
        await page.waitForFunction(() => window.confirmVisible)
        await wait(250)
        await click('button')
        await page.waitForURL('**/?container=miniapp*')
      }
    } else if (scene === 'home') {
      if (mode === 'hot') {
        await go('')
        await page.waitForFunction(() => window.m03?.content > 0)
        await wait(250)
      }
      network.begin()
      await go('')
    } else {
      if (scene === 'schedule') await go('#/' + syntheticId + '/me')
      else await go('')
      if (scene === 'login') {
        await tab(4)
        await page.locator('.form-container input[type=text]').first().fill(syntheticId)
        await page.locator('.form-container input[type=password]').first().fill('×')
      } else {
        await show(scene === 'schedule' ? '.me-view' : '.agenda-moment')
        if (mode === 'hot') {
          await enter()
          await show(targets[scene][0])
          if (scene === 'schedule') await tab(4)
          else await click('.grade-stitch-back')
        }
      }
      await wait(350)
      step = 'click'
      await page.evaluate(() => window.armProbe())
      if (scene === 'login') await click('.login-actions .login-btn')
      else await enter()
    }
    step = failure ? 'error' : 'content'
    await page.waitForFunction(() => window.m03?.content || window.m03?.error)
    if (!failure) {
      step = 'action'
      await click(targets[scene][0])
      await show(targets[scene][1])
      // 额外口径使用结果面板可见时刻，主对照保留原始点击事件时间。
      if (panel) await page.evaluate(() => {
        if (window.m03.ready === null) throw Error('missing trusted click')
        window.m03.ready = window.resultVisible()
      })
    }
    // 成功后观察后台请求，失败多留一轮 1.2s 会话轮询。
    await wait(failure ? 1500 : 900)
    const timing = await page.evaluate(() => window.m03)
    step = 'validate'
    const row = project(scenario, timing, network.read())
    if (pageErrors) throw Error()
    return row
  } catch {
    // 禁止输出 Playwright 异常、页面文本、URL、日志、截图或请求正文。
    const flags = await page.evaluate(() => [
      '.dashboard-root', '.agenda-moment', '.schedule-view', '.course-card',
      '.grade-view', '.grade-card', '.login-container', '.toast-container', '#coin'
    ].map(s => document.querySelectorAll(s).length)).catch(() => [])
    console.error(JSON.stringify({ scenario, step, flags, pageErrors, ...network.read() }))
    throw Error()
  }
}

const timeout = setTimeout(() => process.exit(124), 55000)
let browser
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-gpu', '--disable-background-networking', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND'] })
  const rows = []
  for (let i = 0; i < Number(count); i++) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 },
      locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block', reducedMotion: 'reduce' })
    try { rows.push(await measure(context)) }
    finally { await context.close() }
  }
  console.log(rows.map(row => JSON.stringify(row)).join('\n'))
} catch {
  console.error('采样未完成，阶段 ' + step)
  process.exitCode = 1
} finally {
  try { await browser?.close() } finally { clearTimeout(timeout) }
}
