/**
 * 确定性写入 iOS ATS 本地网络例外 `NSAppTransportSecurity.NSAllowsLocalNetworking = true`。
 *
 * ## 背景
 * iOS 客户端在进程内监听 loopback Bridge（127.0.0.1:4399）与模块静态内容服务
 * （127.0.0.1:4398），WKWebView 内嵌页面（如图书馆预约代理、本地已验签模块包）需要
 * 访问 loopback HTTP。`tauri ios init` 生成的默认 `Info.plist` 不含该声明；
 * 仅开启 `NSAllowsLocalNetworking`（不开启宽泛的 `NSAllowsArbitraryLoads`），
 * 兼顾本地回环可达性与 App Store 审核合规。
 *
 * 用法：
 *   node scripts/patch_ios_local_networking.mjs          # 幂等写入
 *   node scripts/patch_ios_local_networking.mjs --check  # 仅校验，缺失则 exit 1
 */
import fs from 'node:fs'
import path from 'node:path'

const APPLE_DIR_LABEL = 'src-tauri/gen/apple'
export const ATS_KEY = 'NSAppTransportSecurity'
export const LOCAL_NETWORKING_KEY = 'NSAllowsLocalNetworking'

const fail = (message, details = []) => {
  console.error(`[ios-ats] ✗ ${message}`)
  for (const detail of details) console.error(`[ios-ats]   ${detail}`)
  process.exit(1)
}

/** 定位 `<key>NSAppTransportSecurity</key>` 紧随其后的 `<dict>...</dict>` 区间（支持嵌套 dict）。 */
const findAtsDictSpan = (xml) => {
  const keyToken = `<key>${ATS_KEY}</key>`
  const keyIndex = xml.indexOf(keyToken)
  if (keyIndex < 0) return null
  const openIndex = xml.indexOf('<dict>', keyIndex + keyToken.length)
  if (openIndex < 0) return null

  const tagRe = /<\/?dict\b[^>]*>/g
  tagRe.lastIndex = openIndex
  let depth = 0
  let match
  while ((match = tagRe.exec(xml)) !== null) {
    if (match[0].startsWith('</')) {
      depth -= 1
      if (depth === 0) {
        return {
          openIndex,
          bodyStart: openIndex + '<dict>'.length,
          closeIndex: match.index,
          end: match.index + match[0].length
        }
      }
    } else if (!match[0].endsWith('/>')) {
      depth += 1
    }
  }
  return null
}

/** 判断 Info.plist 是否已显式启用 `NSAppTransportSecurity.NSAllowsLocalNetworking = <true/>`。 */
export const hasLocalNetworkingEnabled = (xml) => {
  const span = findAtsDictSpan(xml)
  if (!span) return false
  const body = xml.slice(span.bodyStart, span.closeIndex)
  return new RegExp(`<key>${LOCAL_NETWORKING_KEY}<\\/key>\\s*<true\\s*\\/>`).test(body)
}

/**
 * 幂等写入 `NSAppTransportSecurity.NSAllowsLocalNetworking = <true/>`（纯函数）。
 * - 若不存在 `NSAppTransportSecurity`：在根 `</dict>` 之前追加完整块；
 * - 若已存在但缺 `NSAllowsLocalNetworking` 或为 `<false/>`：就地补齐/修正，保留其它 ATS 键。
 */
export const upsertLocalNetworking = (xml) => {
  if (hasLocalNetworkingEnabled(xml)) {
    return { xml, changed: false }
  }

  const span = findAtsDictSpan(xml)
  if (span) {
    const body = xml.slice(span.bodyStart, span.closeIndex)
    const falsePattern = new RegExp(`(<key>${LOCAL_NETWORKING_KEY}<\\/key>\\s*)<false\\s*\\/>`)
    if (falsePattern.test(body)) {
      const updatedBody = body.replace(falsePattern, '$1<true/>')
      return {
        xml: `${xml.slice(0, span.bodyStart)}${updatedBody}${xml.slice(span.closeIndex)}`,
        changed: true
      }
    }
    const insertion = `\n\t\t<key>${LOCAL_NETWORKING_KEY}</key>\n\t\t<true/>\n\t`
    return {
      xml: `${xml.slice(0, span.closeIndex)}${insertion}${xml.slice(span.closeIndex)}`,
      changed: true
    }
  }

  const rootCloseIndex = xml.lastIndexOf('</dict>')
  if (rootCloseIndex < 0) {
    throw new Error(`Info.plist 缺少根 </dict>，无法插入 ${ATS_KEY}`)
  }
  const block = [
    `\t<key>${ATS_KEY}</key>`,
    '\t<dict>',
    `\t\t<key>${LOCAL_NETWORKING_KEY}</key>`,
    '\t\t<true/>',
    '\t</dict>',
    ''
  ].join('\n')
  return {
    xml: `${xml.slice(0, rootCloseIndex)}${block}${xml.slice(rootCloseIndex)}`,
    changed: true
  }
}

/** 递归收集 `gen/apple` 下的 `*_iOS/Info.plist`（与 deep_link / location 脚本同发现逻辑）。 */
const collectIosInfoPlists = (dir) => {
  const found = []
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile() && entry.name === 'Info.plist') found.push(full)
    }
  }
  walk(dir)
  return found.filter((file) => file.split(path.sep).join('/').includes('_iOS/'))
}

const main = () => {
  const checkOnly = process.argv.includes('--check')
  const rootDir = process.cwd()

  const appleDir = path.join(rootDir, ...APPLE_DIR_LABEL.split('/'))
  if (!fs.existsSync(appleDir)) {
    fail(`${APPLE_DIR_LABEL} 不存在（iOS 工程只能在 macOS 生成）`, [
      '请先执行 `npm exec -- tauri ios init`（iOS CI 里该步已内置）'
    ])
  }
  const plists = collectIosInfoPlists(appleDir)
  if (plists.length === 0) fail(`在 ${APPLE_DIR_LABEL} 下找不到 *_iOS/Info.plist`)

  let touched = 0
  for (const plistPath of plists) {
    const rel = path.relative(rootDir, plistPath).split(path.sep).join('/')
    const xml = fs.readFileSync(plistPath, 'utf8')
    if (checkOnly) {
      if (!hasLocalNetworkingEnabled(xml)) {
        fail(`${rel} 缺失 ${ATS_KEY}.${LOCAL_NETWORKING_KEY}=true`)
      }
      console.log(`[ios-ats] ✓ ${rel} 已启用 ${ATS_KEY}.${LOCAL_NETWORKING_KEY}`)
      continue
    }
    const { xml: next, changed } = upsertLocalNetworking(xml)
    if (changed) {
      fs.writeFileSync(plistPath, next)
      touched += 1
      console.log(`[ios-ats] ✓ 已写入 ${rel}：${ATS_KEY}.${LOCAL_NETWORKING_KEY}=true`)
    } else {
      console.log(`[ios-ats] = ${rel} 已是最新（幂等跳过）`)
    }
  }

  if (!checkOnly) {
    console.log(`[ios-ats] 完成：${ATS_KEY}.${LOCAL_NETWORKING_KEY}，改动文件 ${touched} 个`)
  }
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  main()
}
