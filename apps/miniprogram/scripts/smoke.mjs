import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createContext, runInContext } from 'node:vm'
import { build, pages, root } from './build.mjs'

// 隔离测试只允许在 VM 内替换关闭态地址，构建产物保持原样。
export function launch(wx = {}, enableLink = false, enableAcademic = false) {
  const context = createContext({
    wx, setTimeout, clearTimeout,
    App(options) { context.app = options },
    Page(options) { context.page = options }
  })
  function run(name) {
    let code = readFileSync(join(root, 'dist/miniprogram', name + '.js'), 'utf8')
    if (enableLink && name === 'services/link') {
      code = code.replace("const origin = ''", "const origin = 'https://test.invalid'")
      if (enableAcademic) code = code.replace('const academicEnabled = false', 'const academicEnabled = true')
    }
    return runInContext('(function(){' + code + '\n})()', context, { filename: name, timeout: 1000 })
  }
  const services = new Map()
  context.require = key => {
    assert.ok(services.has(key), '未声明的依赖 ' + key)
    return services.get(key)
  }
  for (const name of ['public', 'page', 'link', 'qr', 'reading', 'academic', 'academic-page']) {
    context.module = { exports: {} }
    run('services/' + name)
    services.set('../../services/' + name, context.module.exports)
    services.set('./' + name, context.module.exports)
  }
  run('app')
  assert.ok(context.app)
  context.app.onLaunch?.()
  context.app.onShow?.()

  return (route, query = {}) => {
    assert.ok(pages.includes(route), '未知页面 ' + route)
    context.page = null
    run(route)
    const page = context.page
    page.setData = (patch, done) => { Object.assign(page.data, patch); done?.() }
    page.onLoad?.(query)
    page.onShow?.()
    return page
  }
}

export function smoke() {
  build()
  const open = launch()
  const home = open(pages[0])
  const list = open(pages[1])
  const me = open(pages[2])
  assert.ok(home.data.links.length && me.data.links.length)
  assert.ok(list.data.notices.length)
  assert.equal(home.data.featured.key, list.data.notices[0].key)
  for (const route of pages.slice(4)) assert.match(open(route).data.info, /未开放/)
  for (const { key, title } of list.data.notices) {
    assert.equal(open(pages[3], { key }).data.notice.title, title)
  }
  console.log('[local] App + ' + pages.length + ' pages / ' + list.data.notices.length + ' notices')
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) smoke()
