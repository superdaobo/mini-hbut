/**
 * 发布侧清单契约（`scripts/build_website_modules.mjs` / `scripts/module_manifest_signer.mjs` ↔ 运行期 `ModuleManifest`）。
 *
 * 1. 锁住「发布必须写运行期必填字段 channel 及全部安全分发字段」；
 * 2. 锁住生产签名器与 `apps/client/scripts/sign_module_manifest.mjs` 的 15 字段规范化 JSON 逐字节一致；
 * 3. 锁住签名器对 PEM / 转义 PEM / Base64-PEM / hex seed、单调 release_seq、fail-closed 策略的行为；
 * 4. 锁住 4 个模块/官网发布工作流同步注入签名环境变量，以及 Rust 信任根包含非 debug_only 的生产公钥。
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../../../..')

const readRepoFile = (relPath: string) => readFileSync(path.join(REPO_ROOT, relPath), 'utf8')

const runNodeEvalJson = <T>(code: string, envOverrides: Record<string, string> = {}): T => {
  const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...envOverrides },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  })
  return JSON.parse(stdout.trim()) as T
}

describe('发布侧清单契约', () => {
  it('manifest 必须写运行期必填字段 channel', () => {
    const source = readRepoFile('scripts/build_website_modules.mjs')
    expect(source).toContain('channel: publishChannel')
    // 保留 published_channel 供站点侧消费（向后兼容）
    expect(source).toContain('published_channel: publishChannel')
  })

  it('manifest 覆盖运行期会消费的分发字段并接入生产签名器', () => {
    const source = readRepoFile('scripts/build_website_modules.mjs')
    for (const field of ['package_url', 'package_sha256', 'package_size', 'entry_path', 'open_url', 'schema_version']) {
      expect(source).toContain(`${field}:`)
    }
    expect(source).toContain('loadModuleSignerFromEnv')
    expect(source).toContain('signPublishedManifest')
  })

  it('生产签名器与 sign_module_manifest.mjs 的 15 字段规范化字节与签名输出逐字节一致', () => {
    const signerUrl = pathToFileURL(path.join(REPO_ROOT, 'scripts/module_manifest_signer.mjs')).href
    const cliUrl = pathToFileURL(path.join(REPO_ROOT, 'apps/client/scripts/sign_module_manifest.mjs')).href

    const result = runNodeEvalJson<{
      canonicalEqual: boolean
      signatureEqual: boolean
      verified: boolean
      keyId: string
      releaseSeq: number
      pemFormatsMatch: boolean
      monotonicNext: number
      requiredWithoutKeyThrows: boolean
    }>(`
      import crypto from 'node:crypto'
      import {
        computeNextReleaseSeq,
        derivePublicKeyB64Url,
        loadModuleSignerFromEnv,
        parseEd25519PrivateKey,
        signPublishedManifest
      } from ${JSON.stringify(signerUrl)}
      import { buildManifest } from ${JSON.stringify(cliUrl)}

      // 内存中生成一次性临时 Ed25519 密钥对，不落盘、不写入固定 seed
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519')
      const pubB64 = derivePublicKeyB64Url(privateKey)
      const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
      const escapedPem = pem.replace(/\\n/g, '\\\\n')
      const base64Pem = Buffer.from(pem, 'utf8').toString('base64')
      const pkcs8Der = privateKey.export({ format: 'der', type: 'pkcs8' })
      const rawSeedHex = pkcs8Der.subarray(pkcs8Der.length - 32).toString('hex')

      const pemFormatsMatch = [pem, escapedPem, base64Pem, rawSeedHex]
        .every((raw) => derivePublicKeyB64Url(parseEd25519PrivateKey(raw)) === pubB64)

      const sha = 'a'.repeat(64)
      const baseManifest = {
        schema_version: 1,
        module_id: 'more_panel',
        module_name: '湖工游乐场',
        version: '20261206040000-1ca548f',
        channel: 'main',
        entry_path: 'index.html',
        package_url: 'https://hbut.6661111.xyz/modules/main/more_panel/20261206040000-1ca548f/bundle.zip',
        package_sha256: sha,
        package_size: 40960,
        open_url: 'https://hbut.6661111.xyz/modules/main/more_panel/20261206040000-1ca548f/site/index.html',
        min_compatible_version: '1.4.0',
        published_at: '2026-12-06T04:00:00.000Z',
        published_channel: 'main',
        source_channel: 'main'
      }

      const signed = signPublishedManifest({
        manifest: baseManifest,
        signer: { keyId: 'prod-2026-01', privateKey, publicKey, publicKeyB64Url: pubB64 },
        prevReleaseSeq: 99,
        permissions: ['school.schedule', 'school.grades'],
        nowMs: 100 * 1000
      })

      const cliSigned = buildManifest({
        args: {
          'module-id': baseManifest.module_id,
          version: baseManifest.version,
          'release-seq': String(signed.manifest.release_seq),
          channel: baseManifest.channel,
          name: baseManifest.module_name,
          entry: baseManifest.entry_path,
          'min-host': baseManifest.min_compatible_version,
          'bridge-protocol': '1',
          permissions: 'school.schedule,school.grades',
          'key-id': 'prod-2026-01',
          'package-url': baseManifest.package_url,
          'package-size': String(baseManifest.package_size),
          'open-url': baseManifest.open_url,
          'schema-version': String(baseManifest.schema_version)
        },
        bundleSha256: sha,
        privateKey,
        publicKeyB64: pubB64
      })

      const verified = crypto.verify(
        null,
        Buffer.from(signed.canonical, 'utf8'),
        publicKey,
        Buffer.from(signed.manifest.signature.value, 'base64url')
      )

      let requiredWithoutKeyThrows = false
      try {
        loadModuleSignerFromEnv({ MODULE_SIGNING_REQUIRED: '1', MODULE_SIGNING_KEY_ID: 'prod-2026-01' })
      } catch {
        requiredWithoutKeyThrows = true
      }

      console.log(JSON.stringify({
        canonicalEqual: signed.canonical === cliSigned.canonical,
        signatureEqual: signed.manifest.signature.value === cliSigned.manifest.signature.value,
        verified,
        keyId: signed.manifest.signature.key_id,
        releaseSeq: signed.manifest.release_seq,
        pemFormatsMatch,
        monotonicNext: computeNextReleaseSeq(2000000000, 1700000000 * 1000),
        requiredWithoutKeyThrows
      }))
    `)

    expect(result.canonicalEqual).toBe(true)
    expect(result.signatureEqual).toBe(true)
    expect(result.verified).toBe(true)
    expect(result.keyId).toBe('prod-2026-01')
    expect(result.releaseSeq).toBe(100)
    expect(result.pemFormatsMatch).toBe(true)
    expect(result.monotonicNext).toBe(2000000001)
    expect(result.requiredWithoutKeyThrows).toBe(true)
  })

  it('Rust 信任根已注册非 debug_only 的生产公钥且四流工作流均同步注入签名配置', () => {
    const rustSource = readRepoFile('apps/client/src-tauri/crates/mini-hbut-core/src/modules/module_manifest.rs')
    expect(rustSource).toMatch(/key_id:\s*"prod-2026-01"[\s\S]*?debug_only:\s*false/)

    const workflows = [
      '.github/workflows/website-modules.yml',
      '.github/workflows/sync-website.yml',
      '.github/workflows/release.yml',
      '.github/workflows/dev-build.yml'
    ]
    for (const wf of workflows) {
      const content = readRepoFile(wf)
      expect(content, `${wf} 必须注入 MODULE_SIGNING_PRIVATE_KEY`).toContain(
        'MODULE_SIGNING_PRIVATE_KEY: ${{ secrets.MODULE_SIGNING_PRIVATE_KEY }}'
      )
      expect(content, `${wf} 必须注入 MODULE_SIGNING_KEY_ID`).toContain('MODULE_SIGNING_KEY_ID: prod-2026-01')
      expect(content, `${wf} 必须启用 MODULE_SIGNING_REQUIRED`).toContain('MODULE_SIGNING_REQUIRED: "1"')
    }
  })
})

