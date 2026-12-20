import { readFile } from 'node:fs/promises'

// 直接读当前客户端核心源码（#1482 已下沉至 crates/mini-hbut-core），避免在发布工具里另维护一份调试密钥、协议版本和能力表。
const readRust = (name) => readFile(new URL('../src-tauri/crates/mini-hbut-core/src/modules/' + name + '.rs', import.meta.url), 'utf8')

function rustTable(source, name) {
  const declaration = 'pub const ' + name + ':'
  const start = source.indexOf(declaration)
  const end = source.indexOf('\n];', start)
  if (start < 0 || end < 0) throw new Error('找不到宿主声明 ' + name)
  return source.slice(start, end)
}

export async function readModuleHostContract() {
  const [manifest, session, bundle] = await Promise.all([
    readRust('module_manifest'), readRust('module_session_fetch'), readRust('module_bundle')
  ])
  const keys = []
  const trustedKeys = rustTable(manifest, 'TRUSTED_KEYS')
  for (const [, block] of trustedKeys.matchAll(/TrustedKey\s*\{([^{}]+)\}/g)) {
    const keyId = block.match(/\bkey_id:\s*"([^"]+)"/)?.[1]
    const publicKeyB64 = block.match(/\bpublic_key_b64:\s*"([a-zA-Z0-9_-]+)"/)?.[1]
    const debug = block.match(/\bdebug_only:\s*(true|false)\b/)?.[1]
    if (!keyId || !publicKeyB64 || !debug) throw new Error('无法解析宿主发布密钥')
    keys.push({ keyId, publicKeyB64, debugOnly: debug === 'true' })
  }
  const registry = rustTable(session, 'CAPABILITIES')
  const permissions = new Set(Array.from(registry.matchAll(/\bid:\s*"([a-z][a-z0-9._]+)"/g), match => match[1]))
  const protocol = Number(manifest.match(/SUPPORTED_BRIDGE_PROTOCOL:\s*u32\s*=\s*(\d+);/)?.[1])
  const cdn = bundle.match(/REMOTE_MODULE_CDN_HOST:\s*&str\s*=\s*"([^"]+)";/)?.[1]
  if (!keys.length || !permissions.size || !protocol || !cdn) throw new Error('无法读取模块宿主契约')
  return { keys, permissions, protocol, cdn }
}

function isPublicUrl(value, host) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash &&
      (!host || (url.hostname === host && !url.port))
  } catch {
    return false
  }
}

export function checkModuleContract(manifest, contract, { release, expected, size }) {
  const failures = []
  for (const key of ['module_id', 'version']) {
    if (typeof manifest[key] !== 'string' || !/^[a-z0-9_-][a-z0-9._-]*$/i.test(manifest[key])) {
      failures.push(key + ' 不能作为模块目录名')
    }
  }
  if (!['main', 'dev', 'latest'].includes(manifest.channel)) failures.push('channel 无效')
  if (manifest.schema_version !== 1) failures.push('不支持的 schema_version')
  const protocol = manifest.compat?.bridge_protocol ?? 0
  if (protocol !== contract.protocol && (protocol !== 0 || release)) failures.push('不支持的 bridge_protocol')
  if (!Number.isSafeInteger(manifest.release_seq) || manifest.release_seq <= 0) failures.push('release_seq 必须是正整数')
  if ((release || manifest.package_size !== 0) && manifest.package_size !== size) failures.push('package_size 与包体不符')
  if (release) {
    if (!isPublicUrl(manifest.package_url)) failures.push('正式包需要 HTTPS 下载地址')
    if (manifest.open_url && !isPublicUrl(manifest.open_url, contract.cdn)) failures.push('open_url 不在宿主支持的来源内')
  }

  if (!Array.isArray(manifest.permissions)) return [...failures, 'permissions 必须是数组']
  const declared = new Set(manifest.permissions)
  if (declared.size !== manifest.permissions.length) failures.push('permissions 包含重复能力')
  for (const capability of declared) {
    if (!contract.permissions.has(capability)) failures.push('宿主未登记能力 ' + capability)
  }
  for (const capability of expected) {
    if (!declared.has(capability)) failures.push('清单未声明能力 ' + capability)
  }
  return failures
}
