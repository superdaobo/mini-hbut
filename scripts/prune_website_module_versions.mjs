import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 裁剪 modules 历史版本目录，避免 website-pages 体积膨胀。
 *
 * 关键约束（#392）：
 * - 根目录 `manifest.json` 的 `version` 对应目录 **必须保留**
 * - 禁止仅用版本名字典序（`2026…` 会压过 `1.4.3-beta.xxx` 误删刚构建版本）
 * - 其余版本按发布清单的时间新→旧补足 KEEP_VERSIONS；旧目录没有时间时回退到 mtime
 */

const MODULES_ROOT = path.resolve(process.argv[2] || 'website/dist/modules')
export const DEFAULT_KEEP_VERSIONS = 5
const KEEP_VERSIONS = Math.max(
  1,
  Number.parseInt(process.env.MODULE_KEEP_VERSIONS || String(DEFAULT_KEEP_VERSIONS), 10) ||
    DEFAULT_KEEP_VERSIONS
)
const RESERVED_DIR_NAMES = new Set(['site'])

const removeDir = (targetPath) => {
  if (!fs.existsSync(targetPath)) return
  fs.rmSync(targetPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
}

const listChannels = (root) => {
  if (!fs.existsSync(root)) return []
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(root, entry.name))
}

const listModuleDirs = (channelDir) =>
  fs
    .readdirSync(channelDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(channelDir, entry.name))

const listVersionDirs = (moduleDir) =>
  fs
    .readdirSync(moduleDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !RESERVED_DIR_NAMES.has(entry.name))
    .map((entry) => path.join(moduleDir, entry.name))

const readManifest = (directory) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'))
  } catch {
    return null
  }
}

const dirMtimeMs = (dirPath) => {
  try {
    return fs.statSync(dirPath).mtimeMs || 0
  } catch {
    return 0
  }
}

/**
 * @param {string} moduleDir
 * @param {{ keepVersions?: number }} [options]
 * @returns {number} removed count
 */
export const pruneModuleDir = (moduleDir, options = {}) => {
  const keepVersions = Math.max(1, Number(options.keepVersions || KEEP_VERSIONS) || 1)
  const versionDirs = listVersionDirs(moduleDir).map((dir) => path.resolve(dir))
  if (versionDirs.length <= keepVersions) return 0

  const preferredVersion = String(readManifest(moduleDir)?.version || '').trim()
  const preferredDir = versionDirs.find((dir) => path.basename(dir) === preferredVersion)
  const keep = new Set(preferredDir ? [preferredDir] : [])

  const others = versionDirs
    .filter((dir) => !keep.has(dir))
    .map((dir) => {
      const publishedAt = Date.parse(readManifest(dir)?.published_at)
      const hasPublishedAt = Number.isFinite(publishedAt)
      return { dir, hasPublishedAt, time: hasPublishedAt ? publishedAt : dirMtimeMs(dir) }
    })
    .sort((left, right) => (
      Number(right.hasPublishedAt) - Number(left.hasPublishedAt) ||
      right.time - left.time ||
      (left.dir < right.dir ? -1 : Number(left.dir > right.dir))
    ))

  const remainingSlots = Math.max(0, keepVersions - keep.size)
  for (const { dir } of others.slice(0, remainingSlots)) {
    keep.add(dir)
  }

  let removed = 0
  for (const versionDir of versionDirs) {
    if (keep.has(versionDir)) continue
    removeDir(versionDir)
    removed += 1
  }

  return removed
}

const main = () => {
  if (!fs.existsSync(MODULES_ROOT)) {
    console.log(`[modules-prune] skip missing path: ${MODULES_ROOT}`)
    return
  }

  let removedVersions = 0
  for (const channelDir of listChannels(MODULES_ROOT)) {
    for (const moduleDir of listModuleDirs(channelDir)) {
      removedVersions += pruneModuleDir(moduleDir)
    }
  }

  console.log(`[modules-prune] removed ${removedVersions} old version dirs under ${MODULES_ROOT}`)
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isDirectRun) {
  main()
}
