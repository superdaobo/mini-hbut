/**
 * 生产/发布态模块清单 Ed25519 签名器（#1166 T05 + #1436）。
 *
 * 与 Rust `apps/client/src-tauri/src/modules/module_manifest.rs` 的
 * `canonical_manifest_bytes` 以及 `apps/client/scripts/sign_module_manifest.mjs`
 * 保持**逐字节一致**：
 * - 签名覆盖全部 15 个安全/分发字段的规范化 JSON（键字典序、无空白、UTF-8、不含 `signature`）；
 * - `release_seq` 单调递增（取 `Math.max(unixSeconds, prevReleaseSeq + 1)`），防 CDN 回放；
 * - 签名后立刻用推导出的公钥自验，杜绝损坏签名流入线上 `website-pages`。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'

export const DEFAULT_PROD_SIGNING_KEY_ID = 'prod-2026-01'
export const SUPPORTED_BRIDGE_PROTOCOL = 1

/** 与 Rust `serde_json`（BTreeMap + to_vec）一致的规范化 JSON。 */
export const canonicalJson = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

/** 32 字节 hex seed → Ed25519 PKCS8 private key。 */
const privateKeyFromSeedHex = (seedHex) => {
  const seed = Buffer.from(seedHex.trim(), 'hex')
  if (seed.length !== 32) {
    throw new Error('MODULE_SIGNING_PRIVATE_KEY seed 必须是 32 字节 hex（64 个十六进制字符）')
  }
  const pkcs8 = Buffer.concat([
    Buffer.from('302e020100300506032b657004220420', 'hex'),
    seed
  ])
  return crypto.createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' })
}

/**
 * 解析私钥材料：支持 PKCS8 PEM（含真实换行或字面 `\\n`）、Base64 编码 PEM 或 32 字节 hex seed。
 * 注意：出错信息绝不回显密钥原文。
 */
export const parseEd25519PrivateKey = (rawInput) => {
  const trimmed = String(rawInput || '').trim()
  if (!trimmed) {
    throw new Error('缺少 Ed25519 私钥材料')
  }
  const unescaped = trimmed.includes('\\n') ? trimmed.replace(/\\n/g, '\n') : trimmed
  if (unescaped.startsWith('-----BEGIN')) {
    return crypto.createPrivateKey({ key: unescaped, format: 'pem' })
  }
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return privateKeyFromSeedHex(trimmed)
  }
  // 兼容整份 PEM 被 Base64 编码后存入 Secret 的情况
  const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim()
  if (decoded.startsWith('-----BEGIN')) {
    return crypto.createPrivateKey({ key: decoded, format: 'pem' })
  }
  throw new Error('无法解析 Ed25519 私钥（需为 PKCS8 PEM、Base64-PEM 或 64 位 hex seed）')
}

export const derivePublicKeyB64Url = (privateKey) => {
  const spki = crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' })
  return spki.subarray(spki.length - 32).toString('base64url')
}

/** 从环境变量或私钥文件加载签名配置。 */
export const loadModuleSignerFromEnv = (env = process.env) => {
  const required = ['1', 'true', 'yes', 'on'].includes(
    String(env.MODULE_SIGNING_REQUIRED || '').trim().toLowerCase()
  )
  const keyId = String(env.MODULE_SIGNING_KEY_ID || DEFAULT_PROD_SIGNING_KEY_ID).trim() || DEFAULT_PROD_SIGNING_KEY_ID
  const inlineKey = String(env.MODULE_SIGNING_PRIVATE_KEY || '').trim()
  const keyFile = String(env.MODULE_SIGNING_KEY_FILE || '').trim()

  let rawMaterial = inlineKey
  if (!rawMaterial && keyFile) {
    rawMaterial = fs.readFileSync(keyFile, 'utf8').trim()
  }

  if (!rawMaterial) {
    if (required) {
      throw new Error(
        `[modules][signing] 已开启 MODULE_SIGNING_REQUIRED=1，但未提供 MODULE_SIGNING_PRIVATE_KEY（key_id=${keyId}）`
      )
    }
    return null
  }

  const privateKey = parseEd25519PrivateKey(rawMaterial)
  const publicKey = crypto.createPublicKey(privateKey)
  const publicKeyB64Url = derivePublicKeyB64Url(privateKey)
  return {
    keyId,
    privateKey,
    publicKey,
    publicKeyB64Url
  }
}

/** 计算严格单调递增的正整数 release_seq（兼顾防回放与无状态 CI 幂等）。 */
export const computeNextReleaseSeq = (prevReleaseSeq, nowMs = Date.now()) => {
  const prev = Number.isInteger(Number(prevReleaseSeq)) && Number(prevReleaseSeq) > 0
    ? Number(prevReleaseSeq)
    : 0
  const epochSeconds = Math.max(1, Math.floor(Number(nowMs || Date.now()) / 1000))
  return Math.max(epochSeconds, prev + 1)
}

/** 构造与 Rust `ModuleManifest` 结构体逐字段对齐的 15 字段签名对象。 */
export const buildCanonicalManifestPayload = ({
  manifest,
  keyId,
  releaseSeq,
  permissions = [],
  bridgeProtocol = SUPPORTED_BRIDGE_PROTOCOL
}) => {
  const normalizedPermissions = Array.from(
    new Set(
      (Array.isArray(permissions) ? permissions : [])
        .map((item) => String(item || '').trim())
        .filter(Boolean)
    )
  ).sort()

  const minCompatibleVersion = String(manifest.min_compatible_version || '').trim()
  const compatHostMin = String(manifest.compat?.host_min ?? minCompatibleVersion).trim()
  const compatProtocol = Number(manifest.compat?.bridge_protocol || bridgeProtocol || SUPPORTED_BRIDGE_PROTOCOL)

  return {
    module_id: String(manifest.module_id || '').trim(),
    version: String(manifest.version || '').trim(),
    release_seq: Number(releaseSeq),
    channel: String(manifest.channel || '').trim(),
    module_name: String(manifest.module_name || '').trim(),
    entry_path: String(manifest.entry_path || 'index.html').trim() || 'index.html',
    package_sha256: String(manifest.package_sha256 || '').trim(),
    min_compatible_version: minCompatibleVersion,
    compat: {
      host_min: compatHostMin,
      bridge_protocol: compatProtocol
    },
    permissions: normalizedPermissions,
    publisher_key_id: String(keyId || DEFAULT_PROD_SIGNING_KEY_ID).trim(),
    package_url: String(manifest.package_url || '').trim(),
    package_size: Number(manifest.package_size || 0),
    open_url: String(manifest.open_url || '').trim(),
    schema_version: Number(manifest.schema_version || 1)
  }
}

/**
 * 为发布清单附加 Ed25519 签名、release_seq、compat、permissions 与 publisher_key_id，
 * 并用对应公钥立即做一次本地自验。
 */
export const signPublishedManifest = ({
  manifest,
  signer,
  prevReleaseSeq = 0,
  permissions = [],
  nowMs = Date.now()
}) => {
  if (!signer?.privateKey || !signer?.publicKey || !signer?.keyId) {
    throw new Error('[modules][signing] signer 对象不完整')
  }
  const releaseSeq = computeNextReleaseSeq(prevReleaseSeq, nowMs)
  const canonicalPayload = buildCanonicalManifestPayload({
    manifest,
    keyId: signer.keyId,
    releaseSeq,
    permissions
  })
  const canonicalBytes = Buffer.from(canonicalJson(canonicalPayload), 'utf8')
  const rawSig = crypto.sign(null, canonicalBytes, signer.privateKey)
  if (!crypto.verify(null, canonicalBytes, signer.publicKey, rawSig)) {
    throw new Error(`[modules][signing] 自验失败: ${canonicalPayload.module_id}`)
  }

  return {
    manifest: {
      ...manifest,
      ...canonicalPayload,
      signature: {
        alg: 'ed25519',
        key_id: canonicalPayload.publisher_key_id,
        value: rawSig.toString('base64url')
      }
    },
    canonical: canonicalBytes.toString('utf8')
  }
}
