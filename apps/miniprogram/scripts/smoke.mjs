import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createContext, runInContext } from 'node:vm'
import { build, pages, root } from './build.mjs'

// 本地执行打包后的 App / Page 生命周期，只提供字号与模拟剪贴板。
export function launch(wx = {}) {
  const context = createContext({
    wx,
    App(options) { context.app = options },
    Page(options) { context.page = options }
  })
  function run(name) {
    const code = readFileSync(join(root, 'dist/miniprogram', name + '.js'), 'utf8')
    return runInContext('(function(){' + code + '\n})()', context, { filename: name, timeout: 1000 })
  }
  const services = new Map()
  context.require = key => {
    assert.ok(services.has(key), '未声明的依赖 ' + key)
    return services.get(key)
  }
  for (const name of ['public', 'page']) {
    context.module = { exports: {} }
    run('services/' + name)
    services.set('../../services/' + name, context.module.exports)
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
    page.setData = patch => Object.assign(page.data, patch)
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
  for (const { key, title } of list.data.notices) {
    assert.equal(open(pages[3], { key }).data.notice.title, title)
  }
  console.log('[local] App + ' + pages.length + ' pages / ' + list.data.notices.length + ' notices')
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) smoke()
