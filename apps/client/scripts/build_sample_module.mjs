#!/usr/bin/env node
/**
 * 样例模块打包 + 签名（#1169 T08）。
 *
 * 产物（默认写到 `dist-modules/account_security-<version>/`）：
 *   bundle.zip      —— 模块包（index.html / main.js / host.js / parse.js / style.css）
 *   manifest.json   —— 与 Rust 逐字节一致的规范化字节 + Ed25519 签名
 *
 * 用法：
 *   node scripts/build_sample_module.mjs [--version 1.0.0] [--release-seq 1] [--out <dir>]
 *
 * 说明：
 * - 仅生成调试样例。正式发布使用 sign_module_manifest.mjs 和独立签名流程。
 * - 通过现有 fflate 打包，保留嵌套资源目录，重复打包可复现。
 */
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { buildModuleArchive } from './module_archive.mjs'
import { buildManifest } from './sign_module_manifest.mjs'

const seedBytes = Buffer.alloc(32, 7)
const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seedBytes])
const { createPrivateKey, createPublicKey } = await import('node:crypto')
const testKey = createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' })

const fields = ['source', 'module-id', 'name', 'permissions', 'version', 'release-seq', 'out', 'open-url', 'package-url']
const { values: args } = parseArgs({
  options: Object.fromEntries(fields.map((name) => [name, { type: 'string' }]))
})
const root = process.cwd()
const isSample = args.source === undefined && args['module-id'] === undefined
const sourceDir = path.resolve(args.source ?? path.join(root, 'samples/account_security'))
const moduleId = args['module-id'] ?? (isSample ? 'account_security' : '')
const moduleName = args.name || (isSample ? '校园门户查询' : moduleId)
const permissions = args.permissions ?? (isSample ? 'school.portal_client_ip,school.portal_page_view' : '')
const version = args.version ?? '1.0.0'
const releaseSeq = Number(args['release-seq'] ?? 1)
const outDir = path.resolve(args.out ?? path.join(root, `dist-modules/${moduleId}-${version}`))

if (args.source !== undefined && (!args.source.trim() || !moduleId)) throw new Error('请指定 --source 和 --module-id')
if (!Number.isSafeInteger(releaseSeq) || releaseSeq < 1) throw new Error('发布序号必须为正整数')
if (![moduleId, version].every(s => /^[a-z0-9_-][a-z0-9._-]*$/i.test(s))) {
  throw new Error('模块标识或版本格式无效')
}
const relative = path.relative(sourceDir, outDir)
if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))) {
  throw new Error('产物目录必须在模块源目录之外')
}
const bundle = await buildModuleArchive(sourceDir)
const zipPath = path.join(outDir, 'bundle.zip')
const bundleSha256 = createHash('sha256').update(bundle).digest('hex')

const manifestArgs = {
  'module-id': moduleId,
  version,
  'release-seq': String(releaseSeq),
  channel: 'main',
  name: moduleName,
  entry: 'index.html',
  permissions,
  'bridge-protocol': '1',
  'package-size': String(bundle.length),
  'open-url': args['open-url'] || '',
  'package-url': args['package-url'] || `http://127.0.0.1:8899/modules/${moduleId}-${version}/bundle.zip`
}
const publicKeyB64 = createPublicKey(testKey)
  .export({ format: 'der', type: 'spki' })
  .subarray(-32)
  .toString('base64url')
const { manifest, canonical } = buildManifest({
  args: manifestArgs,
  bundleSha256,
  privateKey: testKey,
  publicKeyB64
})

// 只更新本工具产生的三个文件，绝不递归删除调用者指定的输出目录。
await fs.mkdir(outDir, { recursive: true })
await fs.writeFile(zipPath, bundle)

await fs.writeFile(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
// 注意：canonical 必须是**不含 signature** 的那份规范化字节（buildManifest 已返回），
// 不能对完整 manifest 再序列化一次（会把 signature 也算进去，和签名输入不一致）。
await fs.writeFile(path.join(outDir, 'canonical.txt'), canonical, 'utf8')

console.log(`[sample-module] 包: ${zipPath} (${bundle.length} 字节)`)
console.log(`[sample-module] sha256: ${bundleSha256}`)
console.log(`[sample-module] 清单: ${path.join(outDir, 'manifest.json')} (release_seq=${releaseSeq})`)
console.log('[sample-module] 签名密钥: 测试 seed（dev-test-1，仅 debug 构建被信任）')
