import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'
import { buildSync } from 'esbuild'

export const root = fileURLToPath(new URL('../', import.meta.url))
export const pages = ['home', 'notifications', 'me', 'notice', 'schedule', 'exams', 'grades']
  .map(name => 'pages/' + name + '/index')
const files = [
  'app.js', 'app.json', 'app.wxss', 'theme.json', 'sitemap.json', 'links.wxml',
  'services/public.js', 'services/page.js', 'services/link.js', 'services/qr.js',
  'academic.wxml', 'services/academic.js', 'services/academic-page.js', 'services/reading.js',
  ...pages.flatMap(page => ['.json', '.js', '.wxml'].map(ext => page + ext))
]

function check(condition, message) {
  if (!condition) throw new Error(message)
}

// 不递归复制目录。遇到符号链接、未知产物或本地工具配置时保留现场并中止。
function checkTree(dir, expected) {
  if (!existsSync(dir)) return
  check(lstatSync(dir).isDirectory(), '目录异常，请使用独立的干净目录')
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const nested = expected.filter(path => path.startsWith(entry.name + '/'))
    if (entry.isDirectory() && nested.length) {
      checkTree(join(dir, entry.name), nested.map(path => path.slice(entry.name.length + 1)))
    } else {
      check(entry.isFile() && expected.includes(entry.name), '存在未批准的文件或链接，请检查构建目录')
    }
  }
}

function read(path) {
  check(existsSync(path) && lstatSync(path).isFile(), '缺少必需文件 ' + path.split(/[\\/]/).pop())
  return readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
}

export function validate(bundle) {
  for (const name of ['project.config.json', ...files]) {
    const text = bundle.get(name)
    check(text?.trim(), '缺少必需文件 ' + name)
    check(!/wx[\da-f]{16}|appid|appsecret|private.key|\b(mock|demo|fixture)\b|演示数据|示例数据|敬请期待/i.test(text),
      '含私有配置或演示内容 ' + name)
    if (name.endsWith('.json')) {
      try { JSON.parse(text) } catch { throw new Error('JSON 无效 ' + name) }
    }
    if (name.endsWith('.js')) {
      new Script(text, { filename: name })
      const allowed = ['getAppBaseInfo', 'setClipboardData']
      if (name === 'services/link.js') {
        allowed.push('request', 'login')
        check(/^const origin = ''$/m.test(text) && !/https?:\/\//i.test(text), '禁止写入正式服务地址')
        check(/^const academicEnabled = false$/m.test(text), '教务读取必须关闭')
      }
      if (name === 'services/reading.js') allowed.push('getStorageSync', 'setStorageSync')
      if (name === 'services/academic-page.js') allowed.push('onNetworkStatusChange', 'offNetworkStatusChange')
      if (name === 'pages/me/index.js') allowed.push('onNetworkStatusChange', 'offNetworkStatusChange', 'showModal')
      for (const [, api] of text.matchAll(/\bwx\.(\w*)/g)) {
        check(allowed.includes(api), '未经批准的微信能力 ' + name)
      }
    }
  }

  const config = JSON.parse(bundle.get('project.config.json'))
  check(config.compileType === 'miniprogram' && config.miniprogramRoot === 'miniprogram/' &&
    config.projectname === 'mini-hbut' && /^\d+\.\d+\.\d+$/.test(config.libVersion) &&
    config.setting?.es6 === true && config.setting?.urlCheck === true &&
    Object.keys(config).length === 5 && Object.keys(config.setting).length === 2, '正式项目配置无效')

  const app = JSON.parse(bundle.get('app.json'))
  check(JSON.stringify(app.pages) === JSON.stringify(pages) &&
    JSON.stringify(app.tabBar?.list?.map(tab => tab.pagePath)) === JSON.stringify(pages.slice(0, 3)),
    '页面或原生导航配置无效')
  check(app.darkmode && app.themeLocation === 'theme.json', '缺少深色模式配置')
  check(app.sitemapLocation === 'sitemap.json', '缺少页面索引配置')
  const theme = JSON.parse(bundle.get('theme.json'))
  for (const [, key] of bundle.get('app.json').matchAll(/"@(\w+)"/g)) {
    check(theme.light?.[key] && theme.dark?.[key], '缺少主题字段 ' + key)
  }
}

export function build(base = root) {
  check(Number(process.versions.node.split('.')[0]) >= 22, '需要 Node.js 22 或以上版本')
  const src = join(base, 'src')
  const dest = join(base, 'dist')
  checkTree(src, files)
  const bundle = new Map([['project.config.json', read(join(base, 'project.public.json'))]])
  for (const name of files) bundle.set(name, read(join(src, name)))
  const qr = 'services/qr.js'
  const licenses = ['qrcode/LICENSE', 'dijkstrajs/LICENSE.md'].map(path => read(join(base, 'node_modules', path)))
  bundle.set(qr, buildSync({
    absWorkingDir: base, entryPoints: ['src/' + qr], bundle: true, write: false,
    format: 'cjs', platform: 'browser', minify: true, target: 'es2018',
    banner: { js: '/*\n' + licenses.join('\n') + '\n*/' }
  }).outputFiles[0].text)
  validate(bundle)

  const output = name => name === 'project.config.json' ? name : 'miniprogram/' + name
  checkTree(dest, [...bundle.keys()].map(output))
  const project = join(dest, 'project.config.json')
  if (existsSync(project)) {
    check(!/appid/i.test(read(project)), '请保留本地身份配置并改用干净的构建目录')
  }
  for (const [name, text] of bundle) {
    const path = join(dest, output(name))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  return bundle
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    check(process.argv.length === 2, '不支持其他构建模式')
    const bundle = build()
    console.log('[build] dist / ' + bundle.size + ' files')
  } catch (error) {
    console.error('[build] ' + error.message)
    process.exitCode = 1
  }
}
