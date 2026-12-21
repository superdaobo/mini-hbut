#!/usr/bin/env node
/**
 * Mini-HBUT HarmonyOS NEXT 资源与原生库确定性同步脚本（#1500）。
 *
 * 功能：
 * 1. 可选执行前端生产构建（--build 默认构建 / --harmony-store 启用 VITE_HARMONY_STORE_BUILD=1）；
 * 2. 确定性清空并同步 `apps/client/dist` 至 `apps/harmony/entry/src/main/resources/rawfile/web/`；
 * 3. 可选或自动探测同步 `libmini_hbut_ohos.so` 至 `apps/harmony/entry/libs/arm64-v8a/libmini_hbut_ohos.so`；
 * 4. 校验关键离线文件（index.html / assets）并输出同步摘要（文件数、字节数与 SHA256）。
 *
 * 用法：
 *   node scripts/sync_harmony_assets.mjs [--build] [--harmony-store] [--so-path <path>] [--allow-missing-so]
 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(scriptDir, '..')
const clientDir = path.join(repoRoot, 'apps', 'client')
const clientDistDir = path.join(clientDir, 'dist')
const harmonyRawWebDir = path.join(
  repoRoot,
  'apps',
  'harmony',
  'entry',
  'src',
  'main',
  'resources',
  'rawfile',
  'web'
)
const harmonyLibsDir = path.join(repoRoot, 'apps', 'harmony', 'entry', 'libs', 'arm64-v8a')
const defaultSoCandidates = [
  path.join(
    repoRoot,
    'apps',
    'client',
    'src-tauri',
    'target',
    'aarch64-unknown-linux-ohos',
    'release',
    'libmini_hbut_ohos.so'
  ),
  path.join(
    repoRoot,
    'apps',
    'client',
    'src-tauri',
    'target',
    'aarch64-unknown-linux-ohos',
    'debug',
    'libmini_hbut_ohos.so'
  )
]

function parseArgs(argv) {
  const opts = {
    build: false,
    harmonyStore: false,
    allowMissingSo: false,
    soPath: ''
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--build') opts.build = true
    else if (arg === '--harmony-store') {
      opts.build = true
      opts.harmonyStore = true
    } else if (arg === '--allow-missing-so') opts.allowMissingSo = true
    else if (arg === '--so-path') {
      opts.soPath = argv[i + 1] || ''
      i += 1
    } else if (arg.startsWith('--so-path=')) {
      opts.soPath = arg.slice('--so-path='.length)
    } else {
      throw new Error(`未知参数: ${arg}`)
    }
  }
  return opts
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function copyTree(srcDir, dstDir) {
  mkdirSync(dstDir, { recursive: true })
  let files = 0
  let totalBytes = 0
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name)
    const dstPath = path.join(dstDir, entry.name)
    if (entry.isDirectory()) {
      const sub = copyTree(srcPath, dstPath)
      files += sub.files
      totalBytes += sub.totalBytes
    } else if (entry.isFile()) {
      copyFileSync(srcPath, dstPath)
      files += 1
      totalBytes += statSync(dstPath).size
    }
  }
  return { files, totalBytes }
}

function cleanWebOutputKeepingGitkeep(targetDir) {
  mkdirSync(targetDir, { recursive: true })
  for (const entry of readdirSync(targetDir)) {
    if (entry === '.gitkeep') continue
    rmSync(path.join(targetDir, entry), { recursive: true, force: true })
  }
}

function runFrontendBuild(harmonyStore) {
  const env = { ...process.env }
  if (harmonyStore) {
    env.VITE_HARMONY_STORE_BUILD = '1'
  }
  console.log(
    `[harmony-sync] 构建前端离线产物 (VITE_HARMONY_STORE_BUILD=${harmonyStore ? '1' : '0'})...`
  )
  // Windows 下通过 cmd.exe /d /s /c 执行 npm run build，规避 Node 24 直接 spawn('.cmd') EINVAL 与 shell:true DEP0190 告警
  const result =
    process.platform === 'win32'
      ? spawnSync(process.env.comspec || 'cmd.exe', ['/d', '/s', '/c', 'npm run build'], {
          cwd: clientDir,
          env,
          stdio: 'inherit'
        })
      : spawnSync('npm', ['run', 'build'], {
          cwd: clientDir,
          env,
          stdio: 'inherit'
        })
  if (result.error) {
    throw new Error(`前端构建启动失败: ${result.error.message}`)
  }
  if (result.status !== 0) {
    throw new Error(`前端构建失败 (exit=${result.status ?? 'signal'})`)
  }
}

function resolveSoPath(explicitPath) {
  if (explicitPath) {
    const resolved = path.resolve(repoRoot, explicitPath)
    if (!existsSync(resolved)) {
      throw new Error(`指定的 --so-path 不存在: ${resolved}`)
    }
    return resolved
  }
  for (const candidate of defaultSoCandidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.build) {
    runFrontendBuild(opts.harmonyStore)
  }

  const indexHtml = path.join(clientDistDir, 'index.html')
  if (!existsSync(indexHtml)) {
    throw new Error(
      `未找到前端构建产物 ${indexHtml}，请先在 apps/client 执行 npm run build 或附加 --build 参数`
    )
  }

  cleanWebOutputKeepingGitkeep(harmonyRawWebDir)
  const webStats = copyTree(clientDistDir, harmonyRawWebDir)
  const syncedIndex = path.join(harmonyRawWebDir, 'index.html')
  if (!existsSync(syncedIndex)) {
    throw new Error('同步后缺少 rawfile/web/index.html')
  }
  if (opts.harmonyStore) {
    // 仅同步 index.html 静态首屏文档标题与占位首屏标题，绝不对编译后 JS 资产做文本替换。
    const rawHtml = readFileSync(syncedIndex, 'utf8')
    const brandedHtml = rawHtml
      .replace(/<title>[^<]*<\/title>/i, '<title>觅里校园</title>')
      .replace(
        /<h1 class="native-splash-title">[^<]*<\/h1>/i,
        '<h1 class="native-splash-title">觅里校园</h1>'
      )
    if (brandedHtml !== rawHtml) {
      writeFileSync(syncedIndex, brandedHtml, 'utf8')
    }
  }
  const indexSha256 = sha256File(syncedIndex)

  const soSource = resolveSoPath(opts.soPath)
  let soInfo = null
  if (soSource) {
    mkdirSync(harmonyLibsDir, { recursive: true })
    const soDest = path.join(harmonyLibsDir, 'libmini_hbut_ohos.so')
    copyFileSync(soSource, soDest)
    soInfo = {
      source: path.relative(repoRoot, soSource).replace(/\\/g, '/'),
      dest: path.relative(repoRoot, soDest).replace(/\\/g, '/'),
      bytes: statSync(soDest).size,
      sha256: sha256File(soDest)
    }
  } else if (!opts.allowMissingSo) {
    throw new Error(
      '未找到 libmini_hbut_ohos.so（请通过 --so-path 指定，或先经 scripts/build_ohos_so.sh 编译，本地仅同步前端请加 --allow-missing-so）'
    )
  }

  const manifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    harmonyStoreBuild: opts.harmonyStore,
    web: {
      files: webStats.files,
      totalBytes: webStats.totalBytes,
      indexSha256
    },
    nativeLibrary: soInfo
  }
  writeFileSync(
    path.join(harmonyRawWebDir, 'sync-manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8'
  )

  console.log(
    `[harmony-sync] 前端同步完成: files=${webStats.files}, bytes=${webStats.totalBytes}, indexSha256=${indexSha256.slice(0, 12)}`
  )
  if (soInfo) {
    console.log(
      `[harmony-sync] 原生库同步完成: ${soInfo.dest} (${soInfo.bytes} bytes, sha256=${soInfo.sha256.slice(0, 12)})`
    )
  } else {
    console.log('[harmony-sync] 跳过 libmini_hbut_ohos.so 同步（--allow-missing-so）')
  }
}

try {
  main()
} catch (err) {
  console.error(`[harmony-sync] ERROR: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
}
