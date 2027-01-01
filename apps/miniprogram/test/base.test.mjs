import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { build, pages, root, validate } from '../scripts/build.mjs'
import { launch } from '../scripts/smoke.mjs'

const bundle = build()
const [home, notifications, me, detail] = pages

test('打包两次字节一致，仅输出批准的公开文件', () => {
  for (const [name, text] of bundle) {
    const path = name === 'project.config.json' ? name : 'miniprogram/' + name
    assert.equal(readFileSync(join(root, 'dist', path), 'utf8'), text)
    assert.doesNotMatch(text, /直连|模拟|敬请期待|占位|假数据|今日课表|当前天气|成绩单|考试安排|学号|GPA/i)
    if (name !== 'services/link.js') assert.doesNotMatch(text, /\b(?:weather|studentId|access_token)\b/i)
    if (name.startsWith('pages/home/')) assert.doesNotMatch(text, /成绩|绩点|score|grades?/i)
    if (name !== 'services/reading.js') assert.doesNotMatch(text, /wx\.\w*Storage/)
    assert.doesNotMatch(text, /<(?:input|form|web-view|open-data|image)\b|\b(?:fetch|XMLHttpRequest)\b/)
  }
  assert.deepEqual(build(), bundle)
})

test('配置、依赖缺失或私有字段、演示数据、未批准的网络调用均阻断构建', () => {
  assert.throws(() => build(join(root, 'test')), /缺少必需文件 project.public.json/)
  for (const name of bundle.keys()) {
    const incomplete = new Map(bundle)
    incomplete.delete(name)
    assert.throws(() => validate(incomplete), /缺少必需文件/)
  }
  for (const [name, text, reason] of [
    ['project.config.json', '{}', /正式项目配置无效/],
    ['project.config.json', '{"appid":""}', /私有配置/],
    ['app.json', '{', /JSON 无效/],
    ['theme.json', '{}', /缺少主题字段/],
    ['app.js', 'wx.request({})', /未经批准/],
    ['app.js', 'const demo = []', /演示内容/]
  ]) {
    assert.throws(() => validate(new Map(bundle).set(name, text)), reason)
  }
})

test('未关联时启动所有页面，首页与归档一致，详情按公开 key 精确查找', () => {
  const open = launch()
  const first = open(home).data
  const { notices } = open(notifications).data
  assert.equal(first.featured, notices[0])
  assert.equal(new Set(notices.map(n => n.key)).size, notices.length)
  for (const [i, notice] of notices.entries()) {
    assert.equal(open(detail, { key: notice.key }).data.notice, notice)
    assert.equal(notice.kind, 'list')
    if (i) assert.ok(notice.updatedAt < notices[i - 1].updatedAt)
  }
  for (const key of [undefined, '', '__proto__', 'https://invalid.example']) {
    const missing = open(detail, { key }).data
    assert.equal(missing.notice, null)
    assert.equal(missing.links.length, 0)
  }
  assert.match(open(me).data.info, /尚未配置/)
  assert.equal(open(me).data.status.canStart, undefined)
})

test('系统字体变化、缺省字号、安全区、深色和原生导航', () => {
  let settings = { fontSizeSetting: 22 }
  const open = launch({ getAppBaseInfo: () => settings })
  for (const route of pages) {
    const page = open(route)
    assert.equal(page.data.fontSize, 22)
    settings = { fontSizeScaleFactor: 2 }
    page.onShow()
    assert.equal(page.data.fontSize, 34)
    assert.match(bundle.get(route + '.wxml'), /font-size: {{fontSize/)
    assert.equal(launch()(route).data.fontSize, 17)
    settings = { fontSizeSetting: 22 }
  }
  assert.match(bundle.get('app.wxss'), /env\(safe-area-inset-bottom\)/)
  assert.match(bundle.get('app.wxss'), /prefers-color-scheme: dark/)
  const app = JSON.parse(bundle.get('app.json'))
  assert.deepEqual(app.tabBar.list.map(tab => tab.text), ['首页', '通知', '我的'])
})

test('只在点击后复制指定网址，失败时可以手动复制，越界点击不写入', () => {
  let calls = 0
  const page = launch({
    setClipboardData({ data, fail }) {
      assert.equal(data, 'https://lib.hbut.edu.cn')
      if (++calls === 1) fail()
    }
  })(home)
  const tap = index => page.copyLink({ currentTarget: { dataset: { index } } })
  tap(90)
  assert.equal(calls, 0)
  tap(1)
  assert.equal(page.data.manualUrl, page.data.links[1].url)
  assert.match(bundle.get('links.wxml'), /user-select>{{manualUrl}}/)
  tap(1)
  assert.equal(calls, 2)
  assert.equal(page.data.manualUrl, '')
})

test('深浅主题正文、辅助文字和操作色在页面与卡片底色上对比度达 4.5', () => {
  const style = bundle.get('app.wxss')
  const palettes = [...style.matchAll(/page\s*\{([^}]+)\}/g)]
  assert.equal(palettes.length, 2)
  function luminance(hex) {
    const [r, g, b] = hex.match(/../g).map(pair => parseInt(pair, 16) / 255)
      .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  for (const [, css] of palettes) {
    const colors = Object.fromEntries([...css.matchAll(/--(\w+): #([\da-f]{6});/gi)]
      .map(([, key, hex]) => [key, luminance(hex)]))
    for (const fg of ['ink', 'muted', 'accent']) {
      for (const bg of ['surface', 'canvas']) {
        const a = colors[fg], b = colors[bg]
        assert.ok((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5, fg + '/' + bg)
      }
    }
  }
})

const repo = join(root, '../..')
test('公开链接、版本日期及摘要依据可在主仓逐条核对', {
  skip: existsSync(join(repo, 'apps/client')) ? false : '独立目录无主仓资料'
}, () => {
  const read = path => readFileSync(join(repo, path), 'utf8')
  const open = launch()
  const { links } = open(home).data
  assert.ok(read('apps/client/src/utils/school_website_embed.ts').includes("SCHOOL_WEBSITE_URL = '" + links[0].url + "'"))
  assert.ok(read('apps/client/src/utils/app_settings.ts').includes("library: '" + links[1].url + "'"))
  assert.ok(read('README.md').includes('[官网下载页](' + open(me).data.links[0].url + ')'))
  const evidence = ['首页通知旁新增一键扫码入口', '连续节次与楼栋查询空教室', '首页新增「推荐应用」']
  const { notices } = open(notifications).data
  assert.equal(notices.length, evidence.length)
  notices.forEach(({ key, url, updatedAt }, i) => {
    const source = 'RELEASE_' + key + '.md'
    assert.equal(url, 'https://github.com/superdaobo/mini-hbut/blob/4fd3c025b827092d69847f27f9da460b02013c97/' + source)
    const note = read(source)
    assert.ok(note.includes('发布日期：' + updatedAt) && note.includes(evidence[i]))
  })
})
