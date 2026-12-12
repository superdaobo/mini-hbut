#!/usr/bin/env node
/**
 * 模块发布产物校验器（#1169 T13）。
 *
 * 上传 CDN 之前先跑这一条，能提前发现「包/清单不匹配、签名不对、能力没声明」这三类事故：
 *
 *   node scripts/verify_module_artifact.mjs --dir dist-modules/account_security-1.0.0
 *   node scripts/verify_module_artifact.mjs --dir <dir> --expect-capabilities school.portal_client_ip
 *
 * 校验内容：
 * 1. 目录里同时存在 `bundle.zip` 与 `manifest.json`；
 * 2. `manifest.package_sha256` == 实际 zip 的 sha256；
 * 3. 清单签名能在**内置信任根**（从 Rust 源码读取公钥）上验证通过；
 * 4. 清单的规范化字节与重新计算的字节一致（签名输入自洽）；
 * 5. `release_seq` > 0、`entry_path` 指向包内文件、能力在已知集合内；
 * 6. （可选）`--expect-capabilities` 给出的能力都被声明。
 *
 * 退出码：0 通过；1 校验失败；2 用法/IO 错误。
 */
import { createHash, createPublicKey, verify as cryptoVerify } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { canonicalJson } from './sign_module_manifest.mjs'
import { checkModuleContract, readModuleHostContract } from './module_host_contract.mjs'
import { archiveLimits, inspectModuleArchive } from './module_archive.mjs'

const ascii = (value) => String(value ?? '')

const rawEd25519PublicKey = (base64Url) => {
  const raw = Buffer.from(base64Url, 'base64url')
  if (raw.length !== 32) throw new Error(`公钥长度异常: ${raw.length}`)
  // SPKI 前缀 + 32 字节原始公钥 → 可用 crypto.verify 的 KeyObject
  const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw])
  return createPublicKey({ key: spki, format: 'der', type: 'spki' })
}

const main = async () => {
  const { values: args } = parseArgs({ options: {
    dir: { type: 'string' }, release: { type: 'boolean' }, 'expect-capabilities': { type: 'string' },
    visual: { type: 'boolean' }, screenshots: { type: 'string' }
  } })
  if (!args.dir?.trim() || (args.screenshots !== undefined && (!args.visual || !args.screenshots.trim()))) {
    console.error('[verify-artifact] 用法: --dir <产物目录> [--release] [--expect-capabilities a,b] [--visual [--screenshots <目录>]]')
    return 2
  }
  const contract = await readModuleHostContract()
  const dir = path.resolve(args.dir)
  const failures = []
  const notes = []

  const bundlePath = path.join(dir, 'bundle.zip')
  const manifestPath = path.join(dir, 'manifest.json')
  let manifest
  let bundle
  try {
    if ((await fs.stat(manifestPath)).size > 1024 * 1024) throw new Error('清单超过 1 MiB')
    manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('清单应为 JSON 对象')
    if ((await fs.stat(bundlePath)).size > archiveLimits.compressed) throw new Error('压缩包超过上限')
    bundle = await fs.readFile(bundlePath)
  } catch (error) {
    console.error(`[verify-artifact] 读取产物失败: ${ascii(error.message)}`)
    return 2
  }

  // 1. 摘要
  const actualSha = createHash('sha256').update(bundle).digest('hex')
  if (String(manifest.package_sha256 || '').toLowerCase() !== actualSha) {
    failures.push(`package_sha256 与包体不符（清单 ${manifest.package_sha256}，实际 ${actualSha}）`)
  }

  // 2. 签名
  const signature = manifest.signature
  if (!signature || !signature.value || !signature.key_id) {
    failures.push('清单缺少 signature')
  } else {
    const { keys } = contract
    const key = keys.find((item) => item.keyId === signature.key_id)
    if (!key) {
      failures.push(`未知发布者密钥: ${signature.key_id}（内置信任根: ${keys.map((k) => k.keyId).join(',') || '空'}）`)
    } else if (args.release && key.debugOnly) {
      failures.push('正式发布不能使用调试签名')
    } else if (String(signature.alg || '').toLowerCase() !== 'ed25519') {
      failures.push(`不支持的签名算法: ${signature.alg}`)
    } else {
      const payload = Buffer.from(canonicalJson(withoutSignature(manifest)), 'utf8')
      let ok = false
      try {
        ok = cryptoVerify(null, payload, rawEd25519PublicKey(key.publicKeyB64), Buffer.from(signature.value, 'base64url'))
      } catch (error) {
        failures.push(`签名验证异常: ${ascii(error.message)}`)
      }
      if (!ok && !failures.length) failures.push('签名验证失败')
    }
  }

  if (signature?.alg?.toLowerCase?.() !== 'ed25519' || signature?.key_id !== manifest.publisher_key_id) {
    failures.push('签名算法或发布者与清单不匹配')
  }
  // 3. 用与宿主相同的能力表与签名策略检查清单，再读取压缩包内容。
  const expected = (args['expect-capabilities'] || '').split(',').map(item => item.trim()).filter(Boolean)
  failures.push(...checkModuleContract(manifest, contract, {
    release: args.release, expected, size: bundle.length
  }))
  const entry = String(manifest.entry_path || '')
  if (!failures.length) {
    try {
      const assets = inspectModuleArchive(bundle, entry, { readAssets: args.visual })
      if (args.visual) {
        const { inspectModuleLayout } = await import('./ci/module_visual.mjs')
        const reports = await inspectModuleLayout({ assets, entry, screenshots: args.screenshots })
        notes.push(...reports)
      }
    } catch (error) {
      failures.push('包内容校验失败 ' + error.message)
    }
  }
  const declared = Array.isArray(manifest.permissions) ? manifest.permissions : []
  notes.push(`module_id=${manifest.module_id} version=${manifest.version} release_seq=${manifest.release_seq}`)
  notes.push(`permissions=${declared.join(',') || '(none)'}`)
  notes.push(`bundle=${bundle.length} bytes sha256=${actualSha.slice(0, 16)}…`)

  if (failures.length) {
    console.error('[verify-artifact] 产物不可发布：')
    for (const failure of failures) console.error(`  - ${failure}`)
    return 1
  }
  console.log('[verify-artifact] 通过：')
  for (const note of notes) console.log(`  · ${note}`)
  return 0
}

/**
 * 与 Rust `ModuleManifest` 一致的字段集合：**只有这些字段参与规范化与签名**。
 * package_url、open_url、package_size 与 schema_version 也参与签名。
 * 因此在计算规范化字节时必须先投影掉，否则校验结论会与运行期不一致。
 */
const MODULE_MANIFEST_FIELDS = [
  'module_id',
  'version',
  'release_seq',
  'channel',
  'module_name',
  'entry_path',
  'package_sha256',
  'min_compatible_version',
  'compat',
  'permissions',
  'publisher_key_id',
  // 2026-11-06 起纳入签名覆盖（此前为未签名扩展字段）
  'package_url',
  'package_size',
  'open_url',
  'schema_version'
]

const withoutSignature = (manifest) => {
  const projected = {}
  // 默认值必须与 Rust `#[serde(default)]` 语义一致（字段缺失时的规范化结果）。
  for (const field of MODULE_MANIFEST_FIELDS) {
    if (field === 'compat') {
      projected[field] = projectCompat(manifest.compat)
      continue
    }
    if (field === 'package_size' || field === 'schema_version') {
      projected[field] = Number(manifest[field] ?? 0)
      continue
    }
    if (field === 'package_url' || field === 'open_url') {
      projected[field] = String(manifest[field] ?? '')
      continue
    }
    projected[field] = manifest[field]
  }
  return projected
}

const projectCompat = (compat) => ({
  host_min: compat?.host_min ?? '',
  bridge_protocol: compat?.bridge_protocol ?? 0
})

try {
  process.exitCode = await main()
} catch (error) {
  console.error('[verify-artifact]', error.message)
  process.exitCode = 2
}
