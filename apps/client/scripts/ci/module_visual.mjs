// #1455 可选的离线双主题预检。只读取已通过清单与整包校验的内存快照。
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'

const origin = 'https://module.invalid'
const parent = 'https://host.invalid'
const sizes = [{ width: 320, height: 568 }, { width: 390, height: 844 }]
const types = new Map(Object.entries({
  html: 'text/html', htm: 'text/html', css: 'text/css', js: 'application/javascript',
  mjs: 'application/javascript', json: 'application/json', svg: 'image/svg+xml',
  png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', ico: 'image/x-icon', woff2: 'font/woff2', woff: 'font/woff',
  ttf: 'font/ttf', otf: 'font/otf', wasm: 'application/wasm', txt: 'text/plain'
}))
const policy = [
  "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self' data:", "media-src 'self' blob:",
  "base-uri 'none'", "form-action 'none'", "object-src 'none'", "frame-src 'none'",
  "worker-src 'none'", 'frame-ancestors ' + parent
].join('; ')

async function renderRoute(route, assets, url, problems) {
  const request = route.request()
  const target = new URL(request.url())
  if (target.href === parent + '/' && request.isNavigationRequest() && !request.frame().parentFrame()) {
    // 两个不同的临时来源。同源模块脚本和 CSS 可以加载，宿主没有真实桥、存储或账号。
    const html = '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><style>body{margin:0}iframe{display:block;width:100%;height:100vh;border:0}</style>' +
      '<iframe title="preview" sandbox="allow-scripts allow-same-origin" src="' + url + '"></iframe>'
    return route.fulfill({ status: 200, contentType: 'text/html', body: html })
  }
  if (target.origin !== origin || request.method() !== 'GET' ||
    (request.isNavigationRequest() && target.href !== url)) {
    problems.add('出现非预期联网或导航')
    return route.abort()
  }
  let name
  try { name = decodeURIComponent(target.pathname.slice(1)) } catch { /* 当作缺失资源 */ }
  const asset = assets.get(name)
  if (!asset) {
    problems.add('包内资源缺失 ' + (name || '未知路径'))
    return route.abort()
  }
  const mime = types.get(path.extname(name).slice(1).toLowerCase()) || 'application/octet-stream'
  return route.fulfill({
    status: 200, contentType: mime, body: Buffer.from(asset),
    headers: { 'content-security-policy': policy, 'x-content-type-options': 'nosniff' }
  })
}

// 在 iframe 里测实际生效的前景和底色，避免只声明 color-scheme 就算双主题通过。
function inspectDocument() {
  const root = document.documentElement
  const body = document.body
  const rect = body.getBoundingClientRect()
  const controls = [...document.querySelectorAll('button,a[href],input,select,textarea,[role="button"]')]
  const clipped = controls.filter((element) => {
    const box = element.getBoundingClientRect()
    return box.width > 0 && box.height > 0 && (box.left < -1 || box.right > innerWidth + 1)
  })
  const surface = document.querySelector('main') || body
  const styles = [surface, body, root].map(element => getComputedStyle(element))
  const background = styles.map(style => style.backgroundColor).find(color => color !== 'rgba(0, 0, 0, 0)')
  return {
    visible: rect.height > 0 && (body.innerText.trim().length > 0 || Boolean(body.querySelector('img,canvas,svg,input'))),
    overflow: root.scrollWidth > root.clientWidth + 1 || clipped.length > 0,
    background,
    color: styles[0].color,
    brokenImage: [...document.images].some(image => image.complete && !image.naturalWidth)
  }
}

async function measure(browser, options, viewport, colorScheme) {
  const { assets, entry, screenshots } = options
  const label = viewport.width + '-' + colorScheme
  const context = await browser.newContext({
    viewport, colorScheme, serviceWorkers: 'block', acceptDownloads: false, offline: true,
    permissions: [], locale: 'zh-CN'
  })
  const problems = new Set()
  try {
    const url = origin + '/' + entry.split('/').map(encodeURIComponent).join('/') + '?host_origin=' + encodeURIComponent(parent)
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    page.on('dialog', dialog => { problems.add('全局对话框'); void dialog.dismiss().catch(() => {}) })
    page.on('popup', popup => { problems.add('新窗口'); void popup.close().catch(() => {}) })
    page.on('pageerror', () => problems.add('页面脚本异常'))
    page.on('console', message => {
      if (message.type() === 'error') {
        const local = message.location().url.split('?')[0]
        const source = local.startsWith(origin + '/') ? local.slice(origin.length) : '宿主'
        const reason = message.text().match(/net::ERR_[A-Z_]+/)?.[0] || '执行失败'
        problems.add('页面或资源报错 ' + source + ' ' + reason)
      }
      if (/sandboxed.*allow-(?:modals|popups)/i.test(message.text())) problems.add('尝试弹窗')
    })
    await context.routeWebSocket('**/*', socket => {
      problems.add('尝试连接 WebSocket')
      void socket.close()
    })
    await context.route('**/*', route => renderRoute(route, assets, url, problems))
    await page.goto(parent)
    const frame = page.frame({ url })
    if (!frame) throw new Error('入口未加载')
    await frame.locator('body').waitFor({ state: 'attached' })
    await frame.evaluate(async () => {
      await document.fonts.ready
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    })
    const metrics = await frame.evaluate(inspectDocument)
    if (!metrics.visible) problems.add('首屏无内容')
    if (metrics.overflow) problems.add('横向溢出或控件越界')
    if (metrics.brokenImage) problems.add('图片损坏')
    for (const role of ['button', 'link', 'textbox', 'checkbox', 'combobox', 'radio']) {
      if (await frame.getByRole(role, { name: '', exact: true }).count()) problems.add('控件没有无障碍名称 ' + role)
    }
    if (screenshots) {
      await page.screenshot({ path: path.join(screenshots, 'module-' + label + '.png') })
    }
    if (problems.size) throw new Error([...problems].join('、'))
    return metrics
  } catch (error) {
    throw new Error(label + ' ' + error.message)
  } finally {
    await context.close()
  }
}

export async function inspectModuleLayout(options) {
  const load = createRequire(process.env.PLAYWRIGHT_PACKAGE || new URL('../../../../identity-platform/e2e/package.json', import.meta.url))
  const { chromium } = load('playwright')
  if (options.screenshots) await mkdir(options.screenshots, { recursive: true })
  const browser = await chromium.launch({
    headless: true, chromiumSandbox: true, executablePath: process.env.CHROME_PATH || undefined,
    args: ['--disable-background-networking', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp']
  })
  // evaluate 等待页面脚本时没有默认超时。模块初始化卡住时也要关闭独立浏览器。
  const watchdog = setTimeout(() => { void browser.close().catch(() => {}) }, 30000)
  try {
    const reports = []
    for (const viewport of sizes) {
      const light = await measure(browser, options, viewport, 'light')
      const dark = await measure(browser, options, viewport, 'dark')
      if (light.background === dark.background && light.color === dark.color) {
        throw new Error(viewport.width + 'px 未检测到主区域的深浅色变化')
      }
      reports.push(viewport.width + '×' + viewport.height + ' 浅色与深色通过')
    }
    return reports
  } finally {
    clearTimeout(watchdog)
    await browser.close()
  }
}
