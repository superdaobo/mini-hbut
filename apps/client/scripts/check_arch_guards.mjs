#!/usr/bin/env node
/**
 * 阶段3架构收敛守卫（check:architecture）
 *
 * 1. src/utils/api.ts 与 api.js 不得同时存在（api.ts 已重命名为 server_api.ts）
 * 2. 组件 / composables 内禁止新增 iphone/ipad/ipod/android UA 判断：
 *    - 平台判断唯一来源是 src/platform/runtime.ts（isIOSLike / isAndroidLike ...）
 *    - 明确业务特定的 Mobile / HarmonyOS 关键字不受限（如 ScheduleView 兜底）
 * 3. lib.rs 与 http_server.rs 的 sync_grades handler 都必须构造/调用 grade::service::GradeService
 * 4. src-tauri/src/modules/grades.rs 不得存在（成绩域已收敛到 grade/ 模块）
 * 5. 四个 ICS 函数只定义于 crates/mini-hbut-core/src/utils/ics.rs（且旧 src-tauri/src/utils/ics.rs 不得存在），两传输文件只 import 复用
 * 6. #1445：禁止未引入的遗留全局样式（style.css / ui_ux_pro_max.css / overrides.css）回流
 * 7. #1445：CSS !important 棘轮上限（只减不增，推动样式向语义化 CSS 变量收敛）
 * 8. #1445：生产 CSS 文件行数上限
 * 9. #1479/#1484：src/platform/ 之外非测试源码禁止直接引用 @tauri-apps/*（防回流守卫）
 * 10. #1484：hbut-helper（src-tauri/src/）禁止调用 mini_hbut_core::dispatch / CoreDispatcher（五端零损耗防回流）
 *
 * 任一断言失败：输出清晰错误并以非零码退出。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LIMITS, scanGodFileViolations } from './lib/god_file_guard.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const rel = (p) => relative(repoRoot, p)
const failures = []

const fail = (msg) => {
  failures.push(msg)
  console.error(`❌ ${msg}`)
}
const pass = (msg) => console.log(`✅ ${msg}`)

function read(relativePath) {
  const file = join(repoRoot, relativePath)
  if (!existsSync(file)) return null
  return readFileSync(file, 'utf8')
}

function walkFiles(dir, extensions) {
  const results = []
  let entries = []
  try {
    entries = readdirSync(dir)
  } catch {
    return results // 目录不存在则视为空
  }
  for (const entry of entries) {
    if (entry === 'node_modules' || entry === '.git') continue
    const full = join(dir, entry)
    try {
      const stat = statSync(full)
      if (stat.isDirectory()) {
        results.push(...walkFiles(full, extensions))
      } else if (extensions.some((ext) => full.toLowerCase().endsWith(ext.toLowerCase()))) {
        results.push(full)
      }
    } catch {
      /* 跳过不可访问项 */
    }
  }
  return results
}

// ---------------------------------------------------------------- 1. api 双文件
{
  const apiTs = join(repoRoot, 'src/utils/api.ts')
  const apiJs = join(repoRoot, 'src/utils/api.js')
  const both = existsSync(apiTs) && existsSync(apiJs)
  if (both) {
    fail(
      'src/utils/api.ts 与 src/utils/api.js 同时存在：api.ts 应已重命名为 server_api.ts（允许保留 server_api.ts）'
    )
  } else {
    pass('src/utils/api.ts 与 api.js 未同时存在（server_api.ts 可保留）')
  }
}

// ------------------------------------------------- 2. 组件/composables UA 判断守卫
{
  const stripComments = (source) =>
    source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1')

  const UA_ACCESS = String.raw`(?:navigator\s*(?:\.\s*userAgent|\[\s*['"]userAgent['"]\s*\])|navigator\s*\.\s*userAgentData|userAgentData)`
  const BRAND = String.raw`(?:iphone|ipad|ipod|android)`

  const detectUaBrandChecks = (source) => {
    const code = stripComments(source)
    const hits = []
    const variables = new Set()
    const assignment = new RegExp(
      String.raw`\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[^;\n]*${UA_ACCESS}[^;\n]*`,
      'gi'
    )
    for (const match of code.matchAll(assignment)) variables.add(match[1])

    const patterns = [
      new RegExp(
        String.raw`${UA_ACCESS}[^;\n]{0,240}(?:includes|startsWith|endsWith|match|search)\s*\([^;\n]{0,120}${BRAND}`,
        'gi'
      ),
      new RegExp(String.raw`\/${BRAND}[^/\n]*\/[a-z]*\s*\.\s*test\s*\(\s*${UA_ACCESS}`, 'gi')
    ]
    for (const variable of variables) {
      const escaped = variable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      patterns.push(
        new RegExp(
          String.raw`\b${escaped}\s*\.\s*(?:includes|startsWith|endsWith|match|search)\s*\([^;\n]{0,120}${BRAND}`,
          'gi'
        ),
        new RegExp(String.raw`\/${BRAND}[^/\n]*\/[a-z]*\s*\.\s*test\s*\(\s*${escaped}\b`, 'gi')
      )
    }
    for (const pattern of patterns) {
      for (const match of code.matchAll(pattern)) {
        const line = code.slice(0, match.index).split('\n').length
        hits.push({ line, snippet: match[0].replace(/\s+/g, ' ').slice(0, 180) })
      }
    }
    return hits
  }

  const fixtures = [
    {
      code: "const ua = navigator.userAgent.toLowerCase()\nif (ua.includes('android')) {}",
      detected: true
    },
    {
      code: "const ua = navigator['userAgent']\nif (/iphone/.test(ua)) {}",
      detected: true
    },
    {
      code: "if (navigator.userAgent.toLowerCase().includes('ipad')) {}",
      detected: true
    },
    { code: "// navigator.userAgent includes android\nconst note = 'android docs'", detected: false },
    { code: "const url = 'https://android.example/path'", detected: false }
  ]
  for (const fixture of fixtures) {
    const actual = detectUaBrandChecks(fixture.code).length > 0
    if (actual !== fixture.detected) {
      fail(`UA 守卫自测失败：${JSON.stringify(fixture.code)}`)
    }
  }

  const targets = [
    ...walkFiles(join(repoRoot, 'src/components'), ['.vue']),
    ...walkFiles(join(repoRoot, 'src/composables'), ['.ts', '.js'])
  ]
  const hits = []
  for (const file of targets) {
    for (const hit of detectUaBrandChecks(readFileSync(file, 'utf8'))) {
      hits.push(`${rel(file)}:${hit.line}: ${hit.snippet}`)
    }
  }
  if (hits.length > 0) {
    fail(
      `组件/composables 内发现 ${hits.length} 处直接 UA 品牌判断（应收敛到 src/platform/runtime.ts）：`
    )
    for (const hit of hits) console.error(`    ${hit}`)
  } else {
    pass('UA 守卫自测通过，组件/composables 无 iphone/ipad/ipod/android 直接判断')
  }
}

// ------------------------------------------------- 3. sync_grades 必须走 GradeService
{
  const extractHandler = (src, name) => {
    const start = src.indexOf(`async fn ${name}(`)
    if (start < 0) return null
    const rest = src.slice(start)
    const next = rest.search(/\nasync fn /)
    return next < 0 ? rest : rest.slice(0, next)
  }
  const transports = [
    [
      'src-tauri/src/transport/tauri/grades.rs',
      read('src-tauri/src/transport/tauri/grades.rs')
    ],
    [
      'src-tauri/src/http_server/routes/academic.rs',
      read('src-tauri/src/http_server/routes/academic.rs')
    ]
  ]
  for (const [label, src] of transports) {
    const body = extractHandler(src, 'sync_grades')
    if (body === null) {
      fail(`${label} 未找到 async fn sync_grades handler`)
      continue
    }
    const hasCtor = /GradeService::new/.test(body)
    const hasCall = /\.sync_grades\(/.test(body)
    if (!hasCtor || !hasCall) {
      fail(
        `${label} 的 sync_grades handler 未构造/调用 grade::service::GradeService` +
          (hasCtor ? '' : '（缺少 GradeService::new）') +
          (hasCall ? '' : '（缺少 .sync_grades( 调用）')
      )
      continue
    }
    if (label.endsWith('http_server/routes/academic.rs')) {
      const forwardsCurrentOnly = /req\.current_only\.or\(req\.teacher_current_only\)/.test(body) &&
        /\.sync_grades\(uid\.as_deref\(\),\s*current_only\)/s.test(body)
      const hardcodesFalse = /\.sync_grades\(uid\.as_deref\(\),\s*false\)/s.test(body)
      if (!forwardsCurrentOnly || hardcodesFalse) {
        fail(`${label} 的 sync_grades 未透传 current_only/teacher_current_only，或仍硬编码 false`)
        continue
      }
    }
    pass(`${label} sync_grades handler 构造并调用 GradeService，参数语义一致`)
  }
}

// ------------------------------------------------- 4. modules/grades.rs 不得存在
{
  if (existsSync(join(repoRoot, 'src-tauri/src/modules/grades.rs'))) {
    fail('src-tauri/src/modules/grades.rs 不应存在：成绩域已收敛到 src-tauri/src/grade/')
  } else {
    pass('src-tauri/src/modules/grades.rs 不存在（成绩域已收敛到 grade/）')
  }
}

// ------------------------------------------------- 5. ICS 函数唯一定义于 crates/mini-hbut-core/src/utils/ics.rs
{
  const ICS_FNS = ['sanitize_filename_part', 'escape_ics_text', 'fold_ics_line', 'parse_ics_datetime']
  const legacyIcsPath = join(repoRoot, 'src-tauri/src/utils/ics.rs')
  if (existsSync(legacyIcsPath)) {
    fail('src-tauri/src/utils/ics.rs 不应再存在：ICS 共享模块已收敛至 src-tauri/crates/mini-hbut-core/src/utils/ics.rs')
  }
  const coreIcsRel = 'src-tauri/crates/mini-hbut-core/src/utils/ics.rs'
  const icsSrc = read(coreIcsRel)
  if (icsSrc === null) {
    fail(`${coreIcsRel} 不存在：ICS 共享模块缺失`)
  } else {
    for (const fn of ICS_FNS) {
      if (!new RegExp(`pub fn ${fn}\\b`).test(icsSrc)) {
        fail(`${coreIcsRel} 未定义 pub fn ${fn}`)
      }
    }
    if (ICS_FNS.every((fn) => new RegExp(`pub fn ${fn}\\b`).test(icsSrc))) {
      pass(`四个 ICS 函数唯一定义于 ${coreIcsRel}（旧 src-tauri/src/utils/ics.rs 已清除）`)
    }
  }
  for (const [label, src] of [
    [
      'src-tauri/src/transport/tauri/schedule.rs',
      read('src-tauri/src/transport/tauri/schedule.rs')
    ],
    [
      'src-tauri/src/http_server/routes/schedule.rs',
      read('src-tauri/src/http_server/routes/schedule.rs')
    ]
  ]) {
    let ok = true
    for (const fn of ICS_FNS) {
      if (new RegExp(`fn ${fn}\\b`).test(src)) {
        fail(`${label} 仍直接定义 ${fn}：应只从 utils::ics import 复用`)
        ok = false
      }
    }
    if (!/utils::ics/.test(src)) {
      fail(`${label} 未 import utils::ics（ICS 共享函数应只 import 复用）`)
      ok = false
    }
    if (ok) pass(`${label} 仅 import 复用 utils::ics 的四个 ICS 函数（无本地定义）`)
  }
}

// ------------------------------------------------- 6. #1445 禁止遗留全局 CSS 回流
{
  const retiredLegacyCss = [
    'src/style.css',
    'src/styles/ui_ux_pro_max.css',
    'src/styles/overrides.css'
  ]
  const resurrected = retiredLegacyCss.filter((p) => existsSync(join(repoRoot, p)))
  if (resurrected.length > 0) {
    fail(
      `发现已退役的遗留全局样式回流（#1445）：${resurrected.join(', ')}。请使用 src/index.css 与语义化 CSS 变量。`
    )
  } else {
    pass('已退役遗留全局样式未回流（style.css / ui_ux_pro_max.css / overrides.css）')
  }
}

// ------------------------------------------------- 7. #1445 CSS !important 棘轮守卫
{
  const MAX_TOTAL_IMPORTANT = 384
  const MAX_DARK_MODE_IMPORTANT = 299
  const MAX_VUE_INLINE_IMPORTANT = 64
  const stripCssComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '')
  const countImportant = (source) => (stripCssComments(source).match(/!important/gi) || []).length

  const collectCssImportGraph = (entryFile, visited = new Set()) => {
    const abs = resolve(entryFile)
    if (visited.has(abs) || !existsSync(abs)) return visited
    visited.add(abs)
    const content = stripCssComments(readFileSync(abs, 'utf8'))
    const baseDir = dirname(abs)
    for (const match of content.matchAll(/@import\s+(?:url\()?\s*['"]([^'"]+)['"]\s*\)?\s*;/g)) {
      const specifier = match[1]
      if (specifier && specifier.startsWith('.')) {
        collectCssImportGraph(resolve(baseDir, specifier), visited)
      }
    }
    return visited
  }

  const darkModeGraph = collectCssImportGraph(join(repoRoot, 'src/styles/dark-mode.css'))
  const cssFiles = walkFiles(join(repoRoot, 'src'), ['.css'])
  let totalImportant = 0
  let darkModeImportant = 0
  for (const file of cssFiles) {
    const count = countImportant(readFileSync(file, 'utf8'))
    totalImportant += count
    const normalized = rel(file).replace(/\\/g, '/')
    if (
      darkModeGraph.has(resolve(file)) ||
      normalized === 'src/styles/dark-mode.css' ||
      normalized.startsWith('src/styles/dark/')
    ) {
      darkModeImportant += count
    }
  }

  const vueFiles = walkFiles(join(repoRoot, 'src'), ['.vue'])
  let vueInlineImportant = 0
  for (const file of vueFiles) {
    const content = readFileSync(file, 'utf8')
    for (const match of content.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
      vueInlineImportant += countImportant(match[1])
    }
  }

  if (totalImportant > MAX_TOTAL_IMPORTANT) {
    fail(
      `src/**/*.css 中 !important 总数已达 ${totalImportant}，超过棘轮上限 ${MAX_TOTAL_IMPORTANT}（#1445：只减不增，请优先用语义 CSS 变量替代 !important）`
    )
  } else {
    pass(`CSS !important 总数守卫通过（当前 ${totalImportant} <= 上限 ${MAX_TOTAL_IMPORTANT}）`)
  }

  if (darkModeImportant > MAX_DARK_MODE_IMPORTANT) {
    fail(
      `暗色样式（src/styles/dark-mode.css 及 @import 模块）中 !important 数量已达 ${darkModeImportant}，超过棘轮上限 ${MAX_DARK_MODE_IMPORTANT}（#1445：只减不增）`
    )
  } else {
    pass(`暗色样式 !important 守卫通过（当前 ${darkModeImportant} <= 上限 ${MAX_DARK_MODE_IMPORTANT}）`)
  }

  if (vueInlineImportant > MAX_VUE_INLINE_IMPORTANT) {
    fail(
      `src/**/*.vue 内联 <style> 中 !important 总数已达 ${vueInlineImportant}，超过棘轮上限 ${MAX_VUE_INLINE_IMPORTANT}（禁止将 !important 迁入 .vue 绕过守卫）`
    )
  } else {
    pass(`Vue SFC 内联样式 !important 守卫通过（当前 ${vueInlineImportant} <= 上限 ${MAX_VUE_INLINE_IMPORTANT}）`)
  }
}

// ------------------------------------------------- 8. #1445 CSS 文件规模守卫
{
  const { violations } = scanGodFileViolations(repoRoot, { cssOnly: true })
  for (const violation of violations) fail(`CSS 文件行数守卫：${violation.message}`)
  if (violations.length === 0) pass(`CSS 文件行数守卫通过（默认上限 ${LIMITS.css} 行）`)
}

// ------------------------------------------------- 9. #1479/#1484 前端 @tauri-apps/* 收口防回流守卫
{
  const srcRoot = join(repoRoot, 'src')
  const codeFiles = walkFiles(srcRoot, ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.vue'])
  const TEST_FILE_RE = /(?:^|\/)(?:__tests__|fixtures?)(?:\/|$)|(?:\.spec|\.test)\.[cm]?[jt]sx?$/i
  const TAURI_IMPORT_RE =
    /(?:^|[^\w$])(?:import\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?|import\s*\(\s*|require\s*\(\s*)['"]@tauri-apps\/[^'"]+['"]/g
  const stripCodeComments = (source) =>
    source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1')

  const hits = []
  for (const file of codeFiles) {
    const normalized = rel(file).replace(/\\/g, '/')
    if (normalized.startsWith('src/platform/') || TEST_FILE_RE.test(normalized)) {
      continue
    }
    const content = stripCodeComments(readFileSync(file, 'utf8'))
    const matches = content.match(TAURI_IMPORT_RE)
    if (matches && matches.length > 0) {
      hits.push(`${normalized} (${matches.length} 处)`)
    }
  }

  if (hits.length > 0) {
    fail(
      `发现 src/platform/ 之外非测试源码直接引用 @tauri-apps/*（#1479/#1484 防回流守卫）：${hits.join(', ')}。请收口至 src/platform/ 统一适配层。`
    )
  } else {
    pass('src/platform/ 之外非测试源码零直接引用 @tauri-apps/*（#1479/#1484 防回流守卫）')
  }
}

// ------------------------------------------------- 10. #1484 禁止 Tauri 五端壳绕道非 Tauri JSON 分发器
{
  const tauriSrcRoot = join(repoRoot, 'src-tauri/src')
  const rustFiles = walkFiles(tauriSrcRoot, ['.rs'])
  const DISPATCH_REF_RE = /mini_hbut_core::dispatch|\bCoreDispatcher\b/
  const hits = []
  for (const file of rustFiles) {
    const content = readFileSync(file, 'utf8')
    const lines = content.split(/\r?\n/)
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trimStart()
      if (trimmed.startsWith('//')) continue
      if (DISPATCH_REF_RE.test(trimmed)) {
        hits.push(`${rel(file).replace(/\\/g, '/')}:${i + 1}`)
      }
    }
  }

  if (hits.length > 0) {
    fail(
      `hbut-helper（src-tauri/src/）不得调用非 Tauri JSON 命令分发器（#1484 红线 4）：${hits.join(', ')}`
    )
  } else {
    pass('hbut-helper（src-tauri/src/）零调用 mini_hbut_core::dispatch（五端保持强类型直调零损耗）')
  }
}

console.log('')
if (failures.length > 0) {
  console.error(`架构守卫失败：${failures.length} 项违规`)
  process.exit(1)
}
console.log('架构守卫全部通过（check:architecture）')
