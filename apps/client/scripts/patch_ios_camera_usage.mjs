#!/usr/bin/env node
/**
 * 确定性写入 iOS 相机与相册权限 usage 描述。
 *
 * 背景（TestFlight 1.5.1(133) 真机崩溃）：
 * 「设置 → 扫码登录校园应用 → 拍摄二维码」通过 `<input type="file" capture="environment">`
 * 拉起 UIImagePickerController 相机。iOS TCC 要求 Info.plist 必须包含
 * `NSCameraUsageDescription`，缺失时系统直接以 SIGABRT 杀掉 App（无任何弹窗）。
 * 相册选图同理需要 `NSPhotoLibraryUsageDescription` 兜底完整相册访问场景。
 *
 * Tauri 的 `tauri ios init` 每次重新生成 `gen/apple/*_iOS/Info.plist`（默认模板不含这些 key），
 * 故与定位权限脚本一致，在 init 之后、xcodebuild 之前做确定性幂等注入并立即校验。
 *
 * 用法：
 *   node scripts/patch_ios_camera_usage.mjs          # 写入（幂等）
 *   node scripts/patch_ios_camera_usage.mjs --check  # 只校验，缺失或值不对则 exit 1
 */
import fs from 'node:fs'
import path from 'node:path'

const APPLE_DIR_LABEL = 'src-tauri/gen/apple'

export const CAMERA_USAGE_KEY = 'NSCameraUsageDescription'
export const PHOTO_LIBRARY_USAGE_KEY = 'NSPhotoLibraryUsageDescription'

export const CAMERA_USAGE_TEXT =
  '用于实时扫描二维码或拍摄二维码图片，识别仅在本机完成，不上传画面。'
export const PHOTO_LIBRARY_USAGE_TEXT =
  '用于从相册选择二维码图片，在本机识别校园登录码、网址或文本。'

export const USAGE_DESCRIPTIONS = [
  { key: CAMERA_USAGE_KEY, text: CAMERA_USAGE_TEXT },
  { key: PHOTO_LIBRARY_USAGE_KEY, text: PHOTO_LIBRARY_USAGE_TEXT }
]

const fail = (message, details = []) => {
  console.error(`[ios-camera] ✗ ${message}`)
  for (const detail of details) console.error(`[ios-camera]   ${detail}`)
  process.exit(1)
}

export const escapeXmlText = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

export const unescapeXmlText = (value) =>
  String(value)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

const findUsageStringSpan = (xml, key) => {
  const keyIndex = xml.indexOf(`<key>${key}</key>`)
  if (keyIndex < 0) return null
  const openIndex = xml.indexOf('<string>', keyIndex)
  if (openIndex < 0) return null
  const closeIndex = xml.indexOf('</string>', openIndex)
  if (closeIndex < 0) return null
  const valueStart = openIndex + '<string>'.length
  return {
    valueStart,
    end: closeIndex + '</string>'.length,
    value: xml.slice(valueStart, closeIndex)
  }
}

export const hasUsageDescription = (xml, key, text) => {
  const span = findUsageStringSpan(xml, key)
  return span !== null && unescapeXmlText(span.value) === text
}

export const hasCameraUsage = (xml) =>
  USAGE_DESCRIPTIONS.every(({ key, text }) => hasUsageDescription(xml, key, text))

export const upsertUsageDescription = (xml, key, text) => {
  const escaped = escapeXmlText(text)
  const span = findUsageStringSpan(xml, key)
  if (span) {
    if (unescapeXmlText(span.value) === text) return { xml, changed: false }
    const closeStart = span.end - '</string>'.length
    return {
      xml: `${xml.slice(0, span.valueStart)}${escaped}${xml.slice(closeStart)}`,
      changed: true
    }
  }
  const rootCloseIndex = xml.lastIndexOf('</dict>')
  if (rootCloseIndex < 0) {
    throw new Error(`Info.plist 缺少根 </dict>，无法插入 ${key}`)
  }
  const block = `\t<key>${key}</key>\n\t<string>${escaped}</string>\n`
  return { xml: `${xml.slice(0, rootCloseIndex)}${block}${xml.slice(rootCloseIndex)}`, changed: true }
}

export const upsertCameraUsage = (xml) => {
  let current = xml
  let changedAny = false
  for (const { key, text } of USAGE_DESCRIPTIONS) {
    const res = upsertUsageDescription(current, key, text)
    current = res.xml
    changedAny = changedAny || res.changed
  }
  return { xml: current, changed: changedAny }
}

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
      if (!hasCameraUsage(xml)) {
        fail(`${rel} 缺失相机或相册权限说明：${CAMERA_USAGE_KEY} / ${PHOTO_LIBRARY_USAGE_KEY}`, [
          '缺失 NSCameraUsageDescription 会导致点击「拍摄二维码」时 App 被 iOS 直接杀死'
        ])
      }
      console.log(`[ios-camera] ✓ ${rel} 已含相机与相册权限说明`)
      continue
    }
    const { xml: next, changed } = upsertCameraUsage(xml)
    if (changed) {
      fs.writeFileSync(plistPath, next)
      touched += 1
      console.log(`[ios-camera] ✓ 已写入 ${rel}`)
    } else {
      console.log(`[ios-camera] = ${rel} 已是最新（幂等跳过）`)
    }
  }
  if (!checkOnly) console.log(`[ios-camera] 完成：权限写入改动 ${touched} 个文件`)
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  main()
}
