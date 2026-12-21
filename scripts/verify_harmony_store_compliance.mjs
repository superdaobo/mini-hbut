#!/usr/bin/env node
/**
 * Mini-HBUT 华为应用市场（HarmonyOS NEXT）静态上架合规自检门禁（#1504）。
 *
 * 在 `sync_harmony_assets.mjs --harmony-store` 同步就绪后执行，机械守卫：
 * 1. `scripts/verify_harmony_project.mjs` 全套 Stage 模型结构/权限最小化/卡片/深链/NAPI/安全凭据检查；
 * 2. `rawfile/web/sync-manifest.json` 必须明确由 `VITE_HARMONY_STORE_BUILD=1` 产出且 `indexSha256` 一致；
 * 3. 8 个高风险视图物理零残留，并存在编译期 `_harmony-store-excluded` 剔除锚点；
 * 4. 源码 `app_store_policy.ts` 全会话合规策略零 AB 面；
 * 5. 编译产物无调试面板（vConsole/eruda）、无 sourceMap、无 GitHub Releases 安装包直链与热更脚本执行器、无 `eval(`；
 * 6. 编译产物包含华为应用市场更新通道（`huawei_appgallery`）、隐私政策 URL 与非官方开源声明；
 * 7. `index.html` 离线加载零外链脚本、`app_icon.png` 为合法 PNG、`resources/dark` 色彩令牌与 `base` 完整对齐；
 * 8. `libmini_hbut_ohos.so` 跨平台 ELF64 AArch64 二进制头校验 +（在具备 readelf 时）动态导出符号与零桌面库 NEEDED 校验；
 * 9. 仓库与 `apps/harmony/` 零 `.p12`/`.csr`/`.cer`/`.p7b`/`.jks`/`.keystore` 签名证书泄漏。
 *
 * 用法：
 *   node scripts/verify_harmony_store_compliance.mjs [--require-so | --allow-missing-so] [--report-out <path>]
 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const defaultRepoRoot = path.resolve(scriptDir, '..')

export const HARMONY_EXCLUDED_VIEW_CHUNKS = [
  'MoreView',
  'MoreModuleHostView',
  'AppCenterView',
  'GameCenterView',
  'AiChatView',
  'ForumView',
  'ConfigEditor',
  'ServiceStatsView'
]

export const REQUIRED_OHOS_SYMBOLS = [
  'napi_register_module_v1',
  'mini_hbut_ohos_init_core',
  'mini_hbut_ohos_invoke_command',
  'mini_hbut_ohos_dispatch_scheme_request',
  'mini_hbut_ohos_free_string'
]

export const FORBIDDEN_BUNDLE_PATTERNS = [
  { id: 'debug-vconsole', label: '调试面板 vConsole 残留', regex: /\b(?:vConsole|VConsole)\b/ },
  { id: 'debug-eruda', label: '调试面板 eruda 残留', regex: /\beruda\b/i },
  { id: 'sourcemap-leak', label: 'SourceMap 映射注释泄漏', regex: /sourceMappingURL/ },
  {
    id: 'github-release-dl',
    label: '应用内 GitHub Releases 安装包直链',
    regex: /github\.com\/superdaobo\/mini-hbut\/releases\/download/i
  },
  {
    id: 'hot-update-exec',
    label: '远程热更新下载/应用函数调用',
    regex: /\b(?:applyHotUpdate|downloadHotUpdate)\b/
  },
  { id: 'dynamic-eval', label: '动态 eval() 代码执行', regex: /\beval\s*\(/ }
]

export const REQUIRED_BUNDLE_MARKERS = [
  { id: 'huawei-update-mode', label: '华为应用市场更新通道标识 (huawei_appgallery)', regex: /huawei_appgallery/ },
  { id: 'privacy-policy-url', label: '隐私政策地址 (hbut.6661111.xyz/privacy)', regex: /hbut\.6661111\.xyz\/privacy/ },
  {
    id: 'non-official-statement',
    label: '非官方开源工具中文声明',
    regex: /独立开发、社区维护的开源学生工具/
  }
]

const FORBIDDEN_NEEDED_REGEX =
  /libX11|libxcb|libdbus|libpipewire|libwebkit2gtk|libgtk-3|libgdk-3|libayatana|libsecret/i

const FORBIDDEN_CERT_EXT_REGEX = /\.(?:p12|csr|cer|p7b|jks|keystore)$/i

/**
 * 跨平台纯二进制 ELF64 AArch64 共享库头校验（不依赖外部 `file` 命令，Windows/macOS/Linux 通用）。
 * ELF64 Header 偏移定义：
 * - 0..4:  Magic `\x7fELF`
 * - 4:     EI_CLASS = 2 (ELFCLASS64)
 * - 5:     EI_DATA  = 1 (ELFDATA2LSB, little-endian)
 * - 16..18: e_type   = 3 (ET_DYN, shared object)
 * - 18..20: e_machine = 183 (0xB7, EM_AARCH64)
 */
export function inspectElf64Aarch64Header(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 64) {
    return { ok: false, reason: '文件长度不足 64 字节，非合法 ELF64 文件' }
  }
  if (
    buffer[0] !== 0x7f ||
    buffer[1] !== 0x45 ||
    buffer[2] !== 0x4c ||
    buffer[3] !== 0x46
  ) {
    return { ok: false, reason: '缺少 ELF 魔数 (\\x7fELF)' }
  }
  const eiClass = buffer[4]
  const eiData = buffer[5]
  if (eiClass !== 2) {
    return { ok: false, reason: `EI_CLASS 必须为 2 (ELF64)，实际: ${eiClass}` }
  }
  if (eiData !== 1) {
    return { ok: false, reason: `EI_DATA 必须为 1 (Little-Endian)，实际: ${eiData}` }
  }
  const eType = buffer.readUInt16LE(16)
  const eMachine = buffer.readUInt16LE(18)
  if (eType !== 3) {
    return { ok: false, reason: `e_type 必须为 3 (ET_DYN 共享库)，实际: ${eType}` }
  }
  if (eMachine !== 183) {
    return { ok: false, reason: `e_machine 必须为 183 (EM_AARCH64)，实际: ${eMachine}` }
  }
  return {
    ok: true,
    eiClass,
    eiData,
    eType,
    eMachine,
    summary: 'ELF 64-bit LSB shared object, ARM aarch64 (e_type=ET_DYN, e_machine=183)'
  }
}

/**
 * 扫描已同步的 `rawfile/web/assets/` JS 产物，验证：
 * 1. 8 个高风险视图零残留且含 `_harmony-store-excluded` 编译期剔除锚点；
 * 2. 禁止模式 0 命中；
 * 3. 必选合规声明与更新通道标识全部命中。
 */
export function auditSyncedWebAssets(assetsDir) {
  const issues = []
  if (!existsSync(assetsDir)) {
    return { ok: false, jsFileCount: 0, excludedStubPresent: false, issues: [`缺少前端构建资源目录: ${assetsDir}`] }
  }
  const jsFiles = readdirSync(assetsDir).filter((f) => f.endsWith('.js')).sort()
  if (jsFiles.length === 0) {
    return { ok: false, jsFileCount: 0, excludedStubPresent: false, issues: ['rawfile/web/assets 下未找到任何 .js 产物'] }
  }

  const chunkRe = new RegExp(`^(?:${HARMONY_EXCLUDED_VIEW_CHUNKS.join('|')})[-.]`)
  const leakedChunks = jsFiles.filter((f) => chunkRe.test(f))
  if (leakedChunks.length > 0) {
    issues.push(`发现被鸿蒙合规门禁禁止的高风险视图 chunk 残留: ${leakedChunks.join(', ')}`)
  }

  const excludedStubPresent = jsFiles.some((f) => f.startsWith('_harmony-store-excluded'))
  if (!excludedStubPresent) {
    issues.push('未检测到 _harmony-store-excluded 编译期剔除占位 chunk（疑似非 VITE_HARMONY_STORE_BUILD=1 产物）')
  }

  const markerHits = new Map(REQUIRED_BUNDLE_MARKERS.map((m) => [m.id, false]))
  for (const fileName of jsFiles) {
    const content = readFileSync(path.join(assetsDir, fileName), 'utf8')
    for (const rule of FORBIDDEN_BUNDLE_PATTERNS) {
      if (rule.regex.test(content)) {
        issues.push(`${rule.label} [${rule.id}] 命中产物文件: ${fileName}`)
      }
    }
    for (const marker of REQUIRED_BUNDLE_MARKERS) {
      if (!markerHits.get(marker.id) && marker.regex.test(content)) {
        markerHits.set(marker.id, true)
      }
    }
  }

  for (const marker of REQUIRED_BUNDLE_MARKERS) {
    if (!markerHits.get(marker.id)) {
      issues.push(`产物缺失必选合规标识: ${marker.label} [${marker.id}]`)
    }
  }

  return {
    ok: issues.length === 0,
    jsFileCount: jsFiles.length,
    excludedStubPresent,
    issues
  }
}

/**
 * 校验 `rawfile/web/sync-manifest.json` 完整性与 `VITE_HARMONY_STORE_BUILD=1` 标记。
 */
export function auditSyncManifest(rawWebDir) {
  const manifestPath = path.join(rawWebDir, 'sync-manifest.json')
  const indexPath = path.join(rawWebDir, 'index.html')
  if (!existsSync(indexPath)) {
    return { ok: false, issues: ['缺少同步产物 rawfile/web/index.html'] }
  }
  if (!existsSync(manifestPath)) {
    return { ok: false, issues: ['缺少 sync-manifest.json，请使用 node scripts/sync_harmony_assets.mjs --harmony-store 同步'] }
  }
  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (err) {
    return { ok: false, issues: [`sync-manifest.json 解析失败: ${err instanceof Error ? err.message : String(err)}`] }
  }
  const issues = []
  if (manifest.harmonyStoreBuild !== true) {
    issues.push(`sync-manifest.json 中 harmonyStoreBuild 必须为 true，实际: ${String(manifest.harmonyStoreBuild)}`)
  }
  const actualSha = createHash('sha256').update(readFileSync(indexPath)).digest('hex')
  if (manifest.web?.indexSha256 !== actualSha) {
    issues.push(`rawfile/web/index.html SHA256 与 sync-manifest.json 不一致 (expected=${manifest.web?.indexSha256}, actual=${actualSha})`)
  }
  return { ok: issues.length === 0, manifest, actualIndexSha256: actualSha, issues }
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function findReadelfTool() {
  const ndkRoot = process.env.OHOS_NDK_HOME || process.env.OHOS_SDK_HOME || ''
  const candidates = []
  if (ndkRoot) {
    candidates.push(path.join(ndkRoot, 'llvm', 'bin', 'llvm-readelf'))
    candidates.push(path.join(ndkRoot, 'native', 'llvm', 'bin', 'llvm-readelf'))
  }
  candidates.push('llvm-readelf', 'readelf')
  for (const bin of candidates) {
    const res = spawnSync(bin, ['--version'], { encoding: 'utf8' })
    if (!res.error && res.status === 0) return bin
  }
  return null
}

function parseJsonStrict(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'))
}

function checkPngMagic(filePath) {
  if (!existsSync(filePath)) return false
  const buf = readFileSync(filePath)
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return buf.length >= 8 && buf.subarray(0, 8).equals(pngSig)
}

function parseCliArgs(argv) {
  const opts = {
    requireSo: false,
    allowMissingSo: false,
    reportOut: '',
    repoRoot: defaultRepoRoot
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--require-so') opts.requireSo = true
    else if (arg === '--allow-missing-so') opts.allowMissingSo = true
    else if (arg === '--report-out') {
      opts.reportOut = argv[i + 1] || ''
      i += 1
    } else if (arg.startsWith('--report-out=')) {
      opts.reportOut = arg.slice('--report-out='.length)
    } else if (arg === '--repo-root') {
      opts.repoRoot = path.resolve(argv[i + 1] || defaultRepoRoot)
      i += 1
    } else {
      throw new Error(`未知参数: ${arg}`)
    }
  }
  if (opts.requireSo && opts.allowMissingSo) {
    throw new Error('--require-so 与 --allow-missing-so 互斥')
  }
  return opts
}

export function runComplianceAudit(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || defaultRepoRoot)
  const requireSo = Boolean(options.requireSo)
  const allowMissingSo = Boolean(options.allowMissingSo)
  const harmonyRoot = path.join(repoRoot, 'apps', 'harmony')
  const rawWebDir = path.join(harmonyRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'web')
  const soPath = path.join(harmonyRoot, 'entry', 'libs', 'arm64-v8a', 'libmini_hbut_ohos.so')

  const checks = []
  const record = (name, ok, detail) => {
    checks.push({ name, ok, detail })
    const icon = ok ? '✅' : '❌'
    const logger = ok ? console.log : console.error
    logger(`${icon} [harmony-store-audit] ${name}: ${detail}`)
  }

  // 1. 复用 Stage 工程静态与权限最小化 15 项门禁
  const projectVerifyScript = path.join(repoRoot, 'scripts', 'verify_harmony_project.mjs')
  const projRes = spawnSync(process.execPath, [projectVerifyScript], {
    cwd: repoRoot,
    encoding: 'utf8'
  })
  record(
    'Stage 工程与最小权限/卡片/深链/NAPI/安全凭据守卫',
    projRes.status === 0,
    projRes.status === 0
      ? 'scripts/verify_harmony_project.mjs 全项通过'
      : `exit=${projRes.status} ${(projRes.stderr || projRes.stdout || '').trim().slice(0, 300)}`
  )

  // 2. sync-manifest.json 与 VITE_HARMONY_STORE_BUILD=1 校验
  const manifestAudit = auditSyncManifest(rawWebDir)
  record(
    '同步清单与 VITE_HARMONY_STORE_BUILD=1 标识',
    manifestAudit.ok,
    manifestAudit.ok
      ? `harmonyStoreBuild=true, files=${manifestAudit.manifest.web?.files}, indexSha256=${manifestAudit.actualIndexSha256.slice(0, 12)}`
      : manifestAudit.issues.join(' | ')
  )

  // 3. 高风险视图零残留 & 禁止模式 & 必选合规声明扫描
  const assetsAudit = auditSyncedWebAssets(path.join(rawWebDir, 'assets'))
  record(
    '前端合规裁剪产物零回流与调试残留扫描',
    assetsAudit.ok,
    assetsAudit.ok
      ? `扫描 ${assetsAudit.jsFileCount} 个 JS chunk，8 个高风险视图 0 残留，_harmony-store-excluded 存在，0 调试/热更/sourceMap 泄漏`
      : assetsAudit.issues.join(' | ')
  )

  // 4. 源码全会话策略零 AB 面校验
  const policyPath = path.join(repoRoot, 'apps', 'client', 'src', 'config', 'app_store_policy.ts')
  const policySrc = existsSync(policyPath) ? readFileSync(policyPath, 'utf8') : ''
  const policyBlockMatch = policySrc.match(/const HARMONY_STORE_POLICY:[\s\S]*?Object\.freeze\(\{([\s\S]*?)\}\)/)
  const policyBlock = policyBlockMatch ? policyBlockMatch[1] : ''
  const mustBeFalseFlags = ['remoteCode', 'remoteModules', 'customJavaScript', 'externalAI', 'userGeneratedContent', 'serviceStats', 'debugTools']
  const badFlags = mustBeFalseFlags.filter((f) => !new RegExp(`\\b${f}:\\s*false\\b`).test(policyBlock))
  const noAbGate = /if\s*\(\s*isHarmonyStoreBuild\(\)\s*\)\s*return\s+HARMONY_STORE_POLICY/.test(policySrc)
  record(
    '全会话策略零 AB 面守卫 (app_store_policy.ts)',
    Boolean(policyBlock) && badFlags.length === 0 && noAbGate,
    Boolean(policyBlock) && badFlags.length === 0 && noAbGate
      ? `${mustBeFalseFlags.length} 项高风险开关全为 false，且 getFeaturePolicy() 不按登录会话切 AB 面`
      : `策略校验异常: badFlags=[${badFlags.join(',')}] noAbGate=${noAbGate}`
  )

  // 5. index.html 离线安全与外部脚本检查
  const indexPath = path.join(rawWebDir, 'index.html')
  const indexHtml = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : ''
  const hasExternalScript = /<script[^>]+src=["']https?:\/\//i.test(indexHtml)
  record(
    'ArkWeb 离线 index.html 零外部脚本引用',
    Boolean(indexHtml) && !hasExternalScript,
    Boolean(indexHtml) && !hasExternalScript
      ? 'index.html 仅引用本地相对离线资源，无外部 HTTP/HTTPS <script>'
      : 'index.html 缺失或包含外部 HTTP(S) <script> 引用'
  )

  // 6. 图标 PNG 完整性与深色模式 color token 对齐
  const appIconPath = path.join(harmonyRoot, 'AppScope', 'resources', 'base', 'media', 'app_icon.png')
  const startIconPath = path.join(harmonyRoot, 'entry', 'src', 'main', 'resources', 'base', 'media', 'startIcon.png')
  const baseColorPath = path.join(harmonyRoot, 'entry', 'src', 'main', 'resources', 'base', 'element', 'color.json')
  const darkColorPath = path.join(harmonyRoot, 'entry', 'src', 'main', 'resources', 'dark', 'element', 'color.json')
  let resourceOk = checkPngMagic(appIconPath) && checkPngMagic(startIconPath)
  let resourceDetail = ''
  if (!resourceOk) {
    resourceDetail = 'app_icon.png 或 startIcon.png 缺失或非合法 PNG 文件头'
  } else {
    const baseColors = new Set((parseJsonStrict(baseColorPath).color || []).map((c) => c.name))
    const darkColors = new Set((parseJsonStrict(darkColorPath).color || []).map((c) => c.name))
    const missingDarkTokens = [...baseColors].filter((k) => !darkColors.has(k))
    resourceOk = missingDarkTokens.length === 0 && baseColors.size >= 6
    resourceDetail = resourceOk
      ? `app_icon.png / startIcon.png PNG 校验通过，resources/dark 完整覆盖全部 ${baseColors.size} 个色彩 token`
      : `resources/dark/element/color.json 缺失 token: ${missingDarkTokens.join(', ')}`
  }
  record('应用图标 PNG 完整性与深色资源令牌对齐', resourceOk, resourceDetail)

  // 7. libmini_hbut_ohos.so ELF AArch64 与导出符号验真
  if (existsSync(soPath)) {
    const soBuf = readFileSync(soPath)
    const elf = inspectElf64Aarch64Header(soBuf)
    const soSha = sha256File(soPath)
    const soIssues = []
    if (!elf.ok) {
      soIssues.push(elf.reason)
    }
    const readelf = findReadelfTool()
    let symNote = '宿主机无 readelf，已完成跨平台 ELF64 AArch64 头校验'
    if (elf.ok && readelf) {
      const symRes = spawnSync(readelf, ['--dyn-syms', '--wide', soPath], { encoding: 'utf8' })
      const dynRes = spawnSync(readelf, ['-d', soPath], { encoding: 'utf8' })
      const symOut = symRes.stdout || ''
      const dynOut = dynRes.stdout || ''
      if (symRes.status !== 0 || dynRes.status !== 0) {
        soIssues.push(`${readelf} 读取动态符号或动态段失败`)
      } else {
        for (const sym of REQUIRED_OHOS_SYMBOLS) {
          const lineRe = new RegExp(`\\s${sym}(?:\\s|$)`)
          const defined = symOut.split(/\r?\n/).some((line) => lineRe.test(line) && !/\bUND\b/.test(line))
          if (!defined) soIssues.push(`.dynsym 缺少已定义导出符号: ${sym}`)
        }
        const neededLines = dynOut.split(/\r?\n/).filter((l) => l.includes('(NEEDED)'))
        const badNeeded = neededLines.filter((l) => FORBIDDEN_NEEDED_REGEX.test(l))
        if (badNeeded.length > 0) {
          soIssues.push(`NEEDED 含禁止的桌面共享库: ${badNeeded.join('; ')}`)
        }
        symNote = `ELF64 AArch64 + ${readelf} 已验证 ${REQUIRED_OHOS_SYMBOLS.length} 个导出符号且零桌面 NEEDED 依赖`
      }
    }
    record(
      '原生库 libmini_hbut_ohos.so ELF AArch64 与符号校验',
      soIssues.length === 0,
      soIssues.length === 0
        ? `${soBuf.length} bytes, sha256=${soSha.slice(0, 12)}, ${symNote}`
        : soIssues.join(' | ')
    )
  } else if (requireSo || !allowMissingSo) {
    record(
      '原生库 libmini_hbut_ohos.so ELF AArch64 与符号校验',
      false,
      `未找到 ${path.relative(repoRoot, soPath).replace(/\\/g, '/')}（请先编译同步 .so，或本地无 NDK 时传 --allow-missing-so）`
    )
  } else {
    record(
      '原生库 libmini_hbut_ohos.so ELF AArch64 与符号校验',
      true,
      '已显式指定 --allow-missing-so（无本地 OHOS NDK 宿主机分层验证；云端 CI 强制 --require-so 验真）'
    )
  }

  // 8. 全仓 Git 追踪文件零鸿蒙签名证书泄漏
  const gitLs = spawnSync('git', ['ls-files'], { cwd: repoRoot, encoding: 'utf8' })
  if (gitLs.status === 0) {
    const trackedCerts = (gitLs.stdout || '')
      .split(/\r?\n/)
      .filter(Boolean)
      .filter((f) => FORBIDDEN_CERT_EXT_REGEX.test(f))
    record(
      '全仓 Git 追踪文件零签名密钥证书泄漏',
      trackedCerts.length === 0,
      trackedCerts.length === 0
        ? '0 个 .p12/.csr/.cer/.p7b/.jks/.keystore 文件入库'
        : `发现禁止入库证书文件: ${trackedCerts.join(', ')}`
    )
  }

  // 9. 上架 Runbook 文档集齐备校验
  const requiredDocs = [
    'docs/harmony-store/APP_REVIEW_NOTES.md',
    'docs/harmony-store/PRIVACY_DATA_MAP.md',
    'docs/harmony-store/AGC_CLOUD_TEST_CHECKLIST.md',
    'docs/harmony-store/ICP_FILING_CERT_GUIDE.md'
  ]
  const missingDocs = requiredDocs.filter((rel) => !existsSync(path.join(repoRoot, rel)))
  record(
    'docs/harmony-store/ 上架 Runbook 文档集完整性',
    missingDocs.length === 0,
    missingDocs.length === 0
      ? `全部 ${requiredDocs.length} 份 Runbook 就位`
      : `缺失上架文档: ${missingDocs.join(', ')}`
  )

  const failed = checks.filter((c) => !c.ok)
  return { ok: failed.length === 0, checks, failedCount: failed.length }
}

function formatMarkdownReport(result) {
  const lines = [
    '## Mini-HBUT HarmonyOS NEXT 商店合规静态上架自检报告',
    '',
    `- **最终结论**：${result.ok ? 'PASS（全部门禁通过）' : `FAIL（${result.failedCount} 项未通过）`}`,
    `- **生成时间**：\`${new Date().toISOString()}\``,
    '',
    '| 状态 | 检查项 | 实测摘要 |',
    '| :---: | :--- | :--- |'
  ]
  for (const item of result.checks) {
    const safeDetail = item.detail.replace(/\\/g, '\\\\').replace(/\|/g, '\\|')
    lines.push(`| ${item.ok ? '✅' : '❌'} | ${item.name} | ${safeDetail} |`)
  }
  lines.push('')
  return `${lines.join('\n')}\n`
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2))
  const result = runComplianceAudit(opts)
  if (opts.reportOut) {
    const outPath = path.resolve(opts.repoRoot, opts.reportOut)
    mkdirSync(path.dirname(outPath), { recursive: true })
    writeFileSync(outPath, formatMarkdownReport(result), 'utf8')
    console.log(`[harmony-store-audit] 报告已写入: ${outPath}`)
  }
  console.log('')
  if (!result.ok) {
    console.error(`[harmony-store-audit] 合规自检失败：${result.failedCount} 项不通过`)
    process.exit(1)
  }
  console.log(`[harmony-store-audit] 全部 ${result.checks.length} 项鸿蒙商店静态上架合规门禁通过`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main()
  } catch (err) {
    console.error(`[harmony-store-audit] ERROR: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}
