import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createContext, runInContext } from 'node:vm'
import { build, pages, root } from './build.mjs'
import { launch } from './smoke.mjs'

const dir = process.argv[2]
assert.ok(dir, '请传入微信开发者工具中同时包含 wcc 和 wcsc 的目录')
function compile(name, args) {
  const bin = resolve(dir, name + (process.platform === 'win32' ? '.exe' : ''))
  assert.ok(existsSync(bin), '缺少微信编译器 ' + name)
  const result = execFileSync(bin, args, {
    cwd: join(root, 'dist/miniprogram'), timeout: 10000, windowsHide: true, encoding: 'utf8'
  })
  assert.ok(result.trim(), name + ' 没有返回编译结果')
  return result
}

const bundle = build()
const styles = compile('wcsc', ['-lc', './app.wxss'])
assert.match(styles, /prefers-color-scheme/)
assert.match(styles, /exam-filter/)
assert.match(styles, /overflow-wrap/)
const templates = [...bundle.keys()].filter(name => name.endsWith('.wxml')).map(name => './' + name)
const code = compile('wcc', templates)
const runtime = createContext({
  window: {},
  console: { log(message) { throw new Error(String(message)) }, warn: console.warn }
})
runInContext(code, runtime, { timeout: 3000 })
let copied
const open = launch({
  getAppBaseInfo: () => ({ fontSizeScaleFactor: 1.5 }),
  setClipboardData({ data }) { copied = data }
})

// 遍历 WCC 真实输出的节点，逐个执行按钮，核对跳转目标与原生 tabBar 类型。
function render(route, query, state) {
  const page = open(route, query)
  if (state) page.setData({ configured: true, ...state })
  runtime.path = './' + route + '.wxml'
  // WCC 在自身上下文判断数组类型，跨 VM 的数组会把 picker.range 渲染成 null。
  runtime.serialized = JSON.stringify(page.data)
  const tree = runInContext('$gwx(path)(JSON.parse(serialized))', runtime, { timeout: 1000 })
  assert.match(tree.children[0].attr.style, /26px/)
  const urls = []
  const buttons = []
  function visit(node) {
    if (node.tag === 'wx-navigator') {
      const { url, openType } = node.attr
      const path = url.slice(1).split('?')[0]
      assert.ok(pages.includes(path))
      assert.equal(openType === 'switchTab', pages.slice(0, 3).includes(path))
      urls.push(url)
    }
    if (node.tag === 'wx-button') {
      assert.equal(typeof page[node.attr.bindtap], 'function')
    }
    if (['wx-checkbox-group', 'wx-picker', 'wx-switch'].includes(node.tag)) {
      assert.equal(typeof page[node.attr.bindchange], 'function')
    }
    if (node.tag === 'wx-button' && node.attr.bindtap === 'copyLink') {
      const index = node.attr['data-index']
      copied = undefined
      page[node.attr.bindtap]({ currentTarget: { dataset: { index } } })
      assert.equal(copied, page.data.links[buttons.length].url)
      buttons.push(copied)
    }
    node.children?.forEach(visit)
  }
  visit(tree)
  assert.equal(buttons.length, page.data.links?.length || 0)
  return { text: JSON.stringify(tree), urls, data: page.data }
}
const home = render(pages[0])
const list = render(pages[1])
const me = render(pages[2])
assert.match(home.text, /湖北工业大学/)
assert.match(home.text, /校图书馆/)
assert.match(me.text, /尚未配置/)
const unlinked = render(pages[2], {}, { status: { canStart: true } })
assert.match(unlinked.text, /获取数字码/)
assert.match(unlinked.text, /显示二维码/)
assert.match(unlinked.text, /成绩/)
assert.doesNotMatch(unlinked.text, /解除关联/)
const status = { pending: true, range: '考试' }
const pending = render(pages[2], {}, { status, digits: '001234' })
assert.match(pending.text, /001234/)
assert.match(pending.text, /取消本次配对/)
assert.doesNotMatch(pending.text, /获取数字码/)
const qr = render(pages[2], {}, { status, qr: true, suffix: 'abcd' })
assert.match(qr.text, /wx-canvas/)
assert.match(qr.text, /abcd/)
const linked = render(pages[2], {}, { status: { linked: true, account: '1***2', range: '课表' } })
assert.match(linked.text, /解除关联/)
assert.doesNotMatch(linked.text, /获取数字码/)
assert.deepEqual(me.urls, ['/pages/grades/index', '/pages/home/index'])
assert.deepEqual(home.urls, ['/pages/me/index', '/pages/schedule/index', '/pages/exams/index', '/pages/notifications/index', list.urls[0]])
assert.doesNotMatch(home.text, /成绩|绩点|GPA|score|grades/i)
for (const path of pages.slice(4)) assert.match(render(path).text, /尚未配置/)
const sync = { info: '', refreshed: '时间未知', synced: '时间未知', fontSize: 26 }
const timetable = render(pages[4], {}, {
  ...sync, week: 2, last: 5, expanded: 0, rows: [{ index: 0, name: '合成课', detail: '第 2、5 周' }]
})
assert.match(timetable.text, /第 2、5 周/)
assert.match(timetable.text, /教务刷新/)
assert.match(timetable.text, /云端同步/)
const exams = render(pages[5], {}, {
  ...sync, terms: ['当前学期', '2025-2026-3'], term: '当前学期',
  rows: [{ index: 0, name: '合成考试', term: '2026-2027-1', inferred: true }]
})
assert.match(exams.text, /合成考试/)
assert.match(exams.text, /按考试日期推算/)
assert.match(exams.text, /2026-2027-1（推算）/)
const currentEmpty = render(pages[5], {}, {
  ...sync, terms: ['当前学期', '2025-2026-3'], term: '当前学期', info: '本期暂无考试。'
})
assert.match(currentEmpty.text, /本期暂无考试/)
assert.match(currentEmpty.text, /wx-picker/)
assert.match(currentEmpty.text, /exam-filter/)
assert.match(currentEmpty.text, /2025-2026-3/)
const termEmpty = render(pages[5], {}, {
  ...sync, term: '2025-2026-3', showCurrent: true, info: '所选学期暂无考试。'
})
assert.match(termEmpty.text, /所选学期暂无考试/)
assert.match(termEmpty.text, /返回当前学期/)
assert.doesNotMatch(termEmpty.text, /wx-picker|按考试日期推算/)
const marks = { ...sync, eligible: true, rows: [{ index: 0, name: '合成分数', score: '0' }] }
assert.doesNotMatch(render(pages[6], {}, marks).text, /合成分数/)
assert.match(render(pages[6], {}, { ...marks, enabled: true }).text, /成绩 · 0/)
assert.match(render(pages[1], {}, { read: [true] }).text, /已读/)
assert.match(render(pages[2], {}, {
  status: { linked: true, canCheckSync: true }, academicEnabled: true,
  sync: [{ label: '考试', info: '本期暂无考试。' }]
}).text, /本期暂无考试/)
assert.equal(list.urls.length, list.data.notices.length)
for (const [i, notice] of list.data.notices.entries()) {
  assert.equal(list.urls[i], '/pages/notice/index?key=' + notice.key)
  const detail = render(pages[3], { key: notice.key })
  assert.ok(list.text.includes(notice.title))
  assert.ok(detail.text.includes(notice.detail) && detail.text.includes(notice.source))
  assert.doesNotMatch(detail.text, /未找到/)
}
const missing = render(pages[3], { key: 'unknown' })
assert.match(missing.text, /未找到/)
assert.deepEqual(missing.urls, ['/pages/notifications/index'])
console.log('[wechat] WCC + WCSC / ' + pages.length + ' pages')
