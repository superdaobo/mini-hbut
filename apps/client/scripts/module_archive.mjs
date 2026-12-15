import { promises as fs } from 'node:fs'
import path from 'node:path'
import { zipSync, unzipSync } from 'fflate'

// 与 Rust 的缓存安装器共用边界。既限制压缩前的文件，也检查开发者自行打包的产物。
export const archiveLimits = Object.freeze({
  entries: 512, entry: 16 * 1024 * 1024, total: 64 * 1024 * 1024, compressed: 65 * 1024 * 1024
})

function createBudget() {
  const paths = new Set()
  let bytes = 0
  return (name, size) => {
    const relative = name.replace(/\/$/, '')
    const parts = relative.split('/')
    if (parts.some(part => !part || part === '.' || part === '..' || /[\\:\x00-\x1f]|[. ]$/.test(part))
      || ['bundle.zip', '.module-cache-meta.json', '__proto__'].includes(relative.toLowerCase())) {
      throw new Error('非法包内路径 ' + name)
    }
    const key = relative.toLowerCase()
    if (paths.has(key)) throw new Error('包内路径重复 ' + name)
    paths.add(key)
    bytes += size
    if (!Number.isSafeInteger(size) || size < 0 || size > archiveLimits.entry ||
      paths.size > archiveLimits.entries || bytes > archiveLimits.total) {
      throw new Error('模块文件数量或大小超出限制')
    }
  }
}

export async function buildModuleArchive(sourceDir) {
  const check = createBudget()
  const entries = Object.create(null)
  const skip = new Set(['README.md', 'manifest.json', 'canonical.txt', 'bundle.zip'])
  async function collect(dir, prefix) {
    const files = await fs.readdir(dir, { withFileTypes: true })
    for (const entry of files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      if (entry.name.startsWith('.') || entry.name.endsWith('.d.ts') || skip.has(entry.name)) continue
      const file = path.join(dir, entry.name)
      const name = prefix + entry.name
      if (entry.isSymbolicLink()) throw new Error('模块不能包含符号链接 ' + name)
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') throw new Error('请传入构建后的静态目录')
        await collect(file, name + '/')
        continue
      }
      if (!entry.isFile() || /\.(?:key|p12|pfx|pem|jks|keystore)$/i.test(name)) {
        throw new Error('不能打包此文件 ' + name)
      }
      const { size } = await fs.stat(file)
      check(name, size)
      entries[name] = new Uint8Array(await fs.readFile(file))
    }
  }
  await collect(sourceDir, '')
  if (!entries['index.html']?.length) throw new Error('模块缺少可用的 index.html')
  return zipSync(entries, { level: 6, mtime: new Date(2000, 0, 1) })
}

export function inspectModuleArchive(bundle, entryPath, { readAssets = false } = {}) {
  if (bundle.byteLength > archiveLimits.compressed) throw new Error('压缩包超过上限')
  const check = createBudget()
  const sizes = new Map()
  // 先遍历完整中央目录再解压。普通预检只读取入口，双主题检查需要整包静态资源。
  unzipSync(bundle, {
    filter(file) {
      check(file.name, file.originalSize)
      if (file.compression !== 0 && file.compression !== 8) throw new Error('压缩方式不受支持')
      if (!file.name.endsWith('/')) sizes.set(file.name, file.originalSize)
      return false
    }
  })
  if (!sizes.get(entryPath) || !entryPath.endsWith('.html')) {
    throw new Error('压缩包缺少有效 HTML 入口 ' + entryPath)
  }
  const files = unzipSync(bundle, {
    filter: file => (readAssets || file.name === entryPath) && sizes.has(file.name)
  })
  const assets = new Map()
  for (const [name, size] of sizes) {
    if (readAssets || name === entryPath) {
      if (!Object.hasOwn(files, name) || files[name]?.byteLength !== size) throw new Error('解压长度不符 ' + name)
      assets.set(name, files[name])
    }
  }
  return assets
}
