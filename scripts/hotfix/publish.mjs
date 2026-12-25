#!/usr/bin/env node
// 离线签发工具。脚本只写本地文件，不调用 GitHub、CDN 或任何发布 API。
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { baseline, createDelta, sha256 } from './delta.mjs'

const domain = Buffer.from('mini-hbut-shell-v1\n')
const platforms = new Set(['windows-x86_64', 'android-aarch64'])
const repo = fileURLToPath(new URL('../..', import.meta.url))

function inside(parent, file) {
  const rel = relative(realpathSync(parent), file)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

function publicId(key) {
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('只接受独立的 Ed25519 主界面签名密钥')
  return createPublicKey(key).export({ format: 'jwk' }).x
}

export function signRelease({ action, version, platform, seq, base, delta, key }) {
  if (!platforms.has(platform) || !/^[0-9][0-9A-Za-z.-]{0,47}$/.test(version)) throw new Error('平台或版本无效')
  if (!Number.isSafeInteger(seq) || seq <= 0) throw new Error('发布序号必须是正的安全整数')
  if (action !== (delta ? 'apply' : 'revoke')) throw new Error('签发指令无效')
  const manifest = {
    version, platform, base, seq, action,
    size: delta?.blob.length ?? 0,
    sha256: delta ? sha256(delta.blob) : '',
    output_sha256: delta?.output ?? ''
  }
  const payload = Buffer.from(JSON.stringify(manifest))
  const message = Buffer.concat([domain, payload])
  const signature = sign(null, message, key)
  if (!verify(null, message, createPublicKey(key), signature)) throw new Error('签发自检失败')
  const envelope = Buffer.from(JSON.stringify({
    payload: payload.toString('base64url'),
    signature: signature.toString('base64url')
  }))
  return { manifest, envelope }
}

export function publish(options) {
  const { action, platform, version, seq, key, out } = options
  if (!['apply', 'revoke'].includes(action) || (action === 'apply') !== Boolean(options.next)) {
    throw new Error('apply 需要 --next，revoke 不得带 --next')
  }
  const base = baseline(options.base)
  // 构建附件中的记录必须与这次签发的目标一致，撤回时也核对，避免向错误渠道发包。
  const record = join(dirname(resolve(options.base)), 'hotfix-base.json')
  if (!existsSync(record)) throw new Error('缺少安装包的 hotfix-base.json，请解压完整基准附件')
  const installed = JSON.parse(readFileSync(record, 'utf8'))
  if (installed.directory !== `v1/${platform}/${version}/${base.base}`) {
    throw new Error('安装平台、版本或基准资源不匹配')
  }
  if (installed.public_key !== publicId(key)) throw new Error('签发密钥与安装包公钥不匹配')
  const delta = options.next ? createDelta(base, options.next) : null
  const { manifest, envelope } = signRelease({ action, platform, version, seq, base: base.base, delta, key })
  const dir = join(out, 'v1', platform, version, base.base)
  mkdirSync(dir, { recursive: true })
  const latest = join(dir, 'latest.json')
  if (existsSync(latest)) {
    const old = JSON.parse(readFileSync(latest, 'utf8'))
    const bytes = Buffer.from(old.payload, 'base64url')
    if (!verify(null, Buffer.concat([domain, bytes]), createPublicKey(key), Buffer.from(old.signature, 'base64url'))) {
      throw new Error('输出目录中已有清单的签名不匹配')
    }
    if (JSON.parse(bytes).seq >= seq) throw new Error('发布序号不得重复或倒退')
  }
  if (delta) {
    const file = join(dir, manifest.sha256 + '.bin')
    if (!existsSync(file)) writeFileSync(file, delta.blob, { flag: 'wx' })
    if (sha256(readFileSync(file)) !== manifest.sha256) throw new Error('补丁落盘校验失败')
  }
  const temp = latest + '.' + randomUUID()
  writeFileSync(temp, envelope, { flag: 'wx' })
  renameSync(temp, latest)
  return {
    directory: dir, seq, action, files: delta?.count ?? 0, changedBytes: delta?.outputSize ?? 0,
    downloadBytes: manifest.size, manifestBytes: envelope.length
  }
}

function run(args) {
  const { positionals, values } = parseArgs({
    args, allowPositionals: true,
    options: Object.fromEntries(['key', 'base', 'next', 'out', 'platform', 'version', 'seq'].map(name => [name, { type: 'string' }]))
  })
  const [action] = positionals
  if (!values.key || positionals.length !== 1) throw new Error('用法见 docs/emergency-hotfix.md')
  const path = resolve(values.key)
  const real = existsSync(path) ? realpathSync(path) : join(realpathSync(dirname(path)), basename(path))
  if (inside(repo, real)) throw new Error('私钥必须位于仓库外')
  if (action === 'keygen') {
    if (Object.keys(values).length !== 1) throw new Error('keygen 只接受 --key')
    const { privateKey } = generateKeyPairSync('ed25519')
    writeFileSync(path, privateKey.export({ format: 'pem', type: 'pkcs8' }), { flag: 'wx', mode: 0o600 })
    console.log('MINI_HBUT_HOTFIX_PUBLIC_KEY=' + publicId(privateKey))
    return
  }
  for (const name of ['base', 'out', 'platform', 'version', 'seq']) {
    if (!values[name]) throw new Error('缺少 --' + name)
  }
  mkdirSync(values.out, { recursive: true })
  for (const dir of [values.out, values.base, values.next].filter(Boolean)) {
    if (inside(dir, real)) throw new Error('私钥不能放在构建或发布目录中')
  }
  const key = createPrivateKey(readFileSync(real))
  if (publicId(key) !== process.env.MINI_HBUT_HOTFIX_PUBLIC_KEY) {
    throw new Error('请核对签发密钥和直发版的 MINI_HBUT_HOTFIX_PUBLIC_KEY')
  }
  console.log(JSON.stringify(publish({ ...values, action, key, seq: Number(values.seq) })))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    run(process.argv.slice(2))
  } catch (error) {
    console.error('签发失败。' + error.message)
    process.exitCode = 1
  }
}
