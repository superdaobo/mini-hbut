import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { baseline, createDelta, parts, sha256 } from './delta.mjs'
import { publish } from './publish.mjs'

function fixture(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'hbut-ui-test-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  function make(name, hash, text) {
    const dir = join(tmp, name)
    mkdirSync(join(dir, 'assets'), { recursive: true })
    writeFileSync(join(dir, 'index.html'), '<script src="/assets/index-' + hash +
      '.js"></script><link href="/assets/page-' + hash + '.css">')
    writeFileSync(join(dir, 'assets', 'index-' + hash + '.js'), 'const title = "' + text + '";\n' + 'x'.repeat(8096))
    writeFileSync(join(dir, 'assets', 'page-' + hash + '.css'), '/* ' + text + ' */')
    writeFileSync(join(dir, 'assets', 'same-6543_abC.js'), 'unchanged')
    writeFileSync(join(dir, 'assets', 'index-zzzzzzzz.js'), 'small unrelated module')
    return dir
  }
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const options = {
    action: 'apply', version: '1.5.0', seq: 2, key: privateKey,
    platform: 'windows-x86_64', out: join(tmp, 'release'),
    base: make('base', 'aaaaa_11', '修复前'), next: make('next', 'bbbb-b12', '修复后 👋')
  }
  return { options, publicKey }
}

function apply(source, ops) {
  return Buffer.concat(ops.map(part => typeof part === 'string'
    ? Buffer.from(part, 'base64url') : source.subarray(part[0], part[0] + part[1])))
}

test('差量可还原中文、多字节边界、插入、删除和内容重复的文件', () => {
  const src = Buffer.from('😀课程查询;'.repeat(400))
  for (const bytes of [Buffer.from(''), Buffer.from('短'), src.subarray(7), Buffer.concat([
    src.subarray(0, 221), Buffer.from('新内容'), src.subarray(400)
  ])]) {
    assert.deepEqual(apply(src, parts(src, bytes)), bytes)
  }
})

for (const platform of ['windows-x86_64', 'android-aarch64']) {
  test(platform + ' 可独立签发、重建和撤回，只下载改动的字节', t => {
    const { options, publicKey } = fixture(t)
    const result = publish({ ...options, platform })
    const envelope = JSON.parse(readFileSync(join(result.directory, 'latest.json')))
    const raw = Buffer.from(envelope.payload, 'base64url')
    const signature = Buffer.from(envelope.signature, 'base64url')
    assert.ok(verify(null, Buffer.concat([Buffer.from('mini-hbut-shell-v1\n'), raw]), publicKey, signature))
    const manifest = JSON.parse(raw)
    assert.equal(manifest.platform, platform)
    const blob = readFileSync(join(result.directory, manifest.sha256 + '.bin'))
    assert.equal(blob.length, manifest.size)
    assert.equal(sha256(blob), manifest.sha256)
    assert.equal(result.files, 2)
    assert.ok(result.downloadBytes + result.manifestBytes < result.changedBytes)
    const recipe = JSON.parse(gunzipSync(blob))
    assert.equal(recipe.changes.find(change => change.to.endsWith('.js')).from, '/assets/index-aaaaa_11.js')
    const files = recipe.changes.map(change => {
      const newBytes = apply(readFileSync(join(options.base, change.from)), change.parts)
      assert.deepEqual(newBytes, readFileSync(join(options.next, change.to)))
      return [change.to, newBytes.toString()]
    })
    assert.equal(sha256(JSON.stringify({ links: recipe.links, files })), manifest.output_sha256)
    assert.throws(() => publish({ ...options, platform }), /不得重复/)
    const revoked = publish({ ...options, platform, action: 'revoke', next: undefined, seq: 3 })
    assert.equal(revoked.downloadBytes, 0)
    assert.throws(() => publish({ ...options, platform }), /倒退/)
    if (process.env.HBUT_HOTFIX_VERIFY) {
      for (const next of [options.next, '-']) {
        if (next !== '-') publish({ ...options, platform, seq: 4 })
        else publish({ ...options, platform, seq: 5, action: 'revoke', next: undefined })
        const p = spawnSync(process.env.HBUT_HOTFIX_VERIFY, [platform, options.version, options.base, options.out, next], {
          env: { ...process.env, MINI_HBUT_HOTFIX_PUBLIC_KEY: publicKey.export({ format: 'jwk' }).x },
          timeout: 8000, encoding: 'utf8', windowsHide: true
        })
        assert.equal(p.status, 0, p.stderr || p.error?.message)
      }
    }
  })
}

test('HTML、原生包、非散列资源、版本和密钥不匹配时拒绝发布', t => {
  const { options } = fixture(t)
  assert.throws(() => publish({ ...options, platform: 'ios' }), /平台/)
  assert.throws(() => publish({ ...options, version: '../other' }), /版本/)
  assert.throws(() => publish({ ...options, seq: 0 }), /序号/)
  publish(options)
  assert.throws(() => publish({ ...options, seq: 4, key: generateKeyPairSync('ed25519').privateKey }), /签名不匹配/)
  const base = baseline(options.base)
  const html = join(options.next, 'index.html')
  writeFileSync(html, '<script>bad()</script>' + readFileSync(html))
  assert.throws(() => createDelta(base, options.next), /HTML/)
  const other = join(options.next, 'app.apk')
  writeFileSync(other, 'not a UI asset')
  assert.throws(() => createDelta(base, options.next), /整包/)
})

test('签发只允许前进到同一安装包的更高序号', t => {
  const { options } = fixture(t)
  assert.throws(() => publish({ ...options, next: options.base }), /入口变更/)
  assert.throws(() => publish({ ...options, action: 'revoke' }), /不得带/)
  const file = join(options.next, 'assets', 'same-6543_abC.js')
  writeFileSync(file, 'silently changed')
  assert.throws(() => publish(options), /非散列/)
})
