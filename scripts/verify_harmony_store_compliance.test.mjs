import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  auditSyncedWebAssets,
  auditSyncManifest,
  inspectElf64Aarch64Header
} from './verify_harmony_store_compliance.mjs'

function makeElfHeader({
  magic = [0x7f, 0x45, 0x4c, 0x46],
  eiClass = 2,
  eiData = 1,
  eType = 3,
  eMachine = 183
} = {}) {
  const buf = Buffer.alloc(64, 0)
  magic.forEach((b, i) => {
    buf[i] = b
  })
  buf[4] = eiClass
  buf[5] = eiData
  buf.writeUInt16LE(eType, 16)
  buf.writeUInt16LE(eMachine, 18)
  return buf
}

test('inspectElf64Aarch64Header: 识别合法 ELF64 AArch64 共享库并拒绝 x86_64/非共享库/损坏头', () => {
  const valid = inspectElf64Aarch64Header(makeElfHeader())
  assert.equal(valid.ok, true)
  assert.equal(valid.eMachine, 183)

  // x86_64 (e_machine = 62) 必须拒绝
  const x86 = inspectElf64Aarch64Header(makeElfHeader({ eMachine: 62 }))
  assert.equal(x86.ok, false)
  assert.match(x86.reason, /183/)

  // 可执行文件 (e_type = 2) 而非共享库 (e_type = 3) 必须拒绝
  const execBin = inspectElf64Aarch64Header(makeElfHeader({ eType: 2 }))
  assert.equal(execBin.ok, false)
  assert.match(execBin.reason, /ET_DYN/)

  // 非 ELF 魔数必须拒绝
  const badMagic = inspectElf64Aarch64Header(Buffer.from('not-an-elf-binary-'.repeat(5)))
  assert.equal(badMagic.ok, false)
})

test('auditSyncedWebAssets: 合规产物通过，且机械拦截高风险 chunk、调试面板、热更新与缺失声明', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'mh-harmony-audit-'))
  try {
    const okDir = path.join(tmp, 'ok-assets')
    mkdirSync(okDir, { recursive: true })
    writeFileSync(path.join(okDir, '_harmony-store-excluded-abc.js'), 'export default {}')
    writeFileSync(
      path.join(okDir, 'index-123.js'),
      'const mode="huawei_appgallery";const u="https://hbut.6661111.xyz/privacy";const d="Mini-HBUT 是独立开发、社区维护的开源学生工具";'
    )
    const okRes = auditSyncedWebAssets(okDir)
    assert.equal(okRes.ok, true, okRes.issues.join('; '))

    // 注入高风险视图 chunk + 调试面板 + sourceMap + GitHub 安装包直链
    const badDir = path.join(tmp, 'bad-assets')
    mkdirSync(badDir, { recursive: true })
    writeFileSync(path.join(badDir, 'AiChatView-deadbeef.js'), 'export const x = 1;')
    writeFileSync(path.join(badDir, 'GameCenterView-1234.js'), 'export const g = 1;')
    writeFileSync(
      path.join(badDir, 'index-bad.js'),
      'new VConsole(); const dl="https://github.com/superdaobo/mini-hbut/releases/download/v1.5.0/app.apk"; //# sourceMappingURL=index.js.map'
    )
    const badRes = auditSyncedWebAssets(badDir)
    assert.equal(badRes.ok, false)
    assert.ok(badRes.issues.some((s) => s.includes('AiChatView-deadbeef.js')))
    assert.ok(badRes.issues.some((s) => s.includes('debug-vconsole')))
    assert.ok(badRes.issues.some((s) => s.includes('sourcemap-leak')))
    assert.ok(badRes.issues.some((s) => s.includes('github-release-dl')))
    assert.ok(badRes.issues.some((s) => s.includes('_harmony-store-excluded')))
    assert.ok(badRes.issues.some((s) => s.includes('huawei-update-mode')))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('auditSyncManifest: 拒绝非鸿蒙合规构建 (harmonyStoreBuild=false) 与被篡改的 index.html', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'mh-harmony-manifest-'))
  try {
    const html = '<!doctype html><html><body>Mini-HBUT</body></html>'
    const sha = createHash('sha256').update(html).digest('hex')
    writeFileSync(path.join(tmp, 'index.html'), html)

    writeFileSync(
      path.join(tmp, 'sync-manifest.json'),
      JSON.stringify({ schemaVersion: 1, harmonyStoreBuild: true, web: { indexSha256: sha } })
    )
    assert.equal(auditSyncManifest(tmp).ok, true)

    // 非合规构建标记必须失败
    writeFileSync(
      path.join(tmp, 'sync-manifest.json'),
      JSON.stringify({ schemaVersion: 1, harmonyStoreBuild: false, web: { indexSha256: sha } })
    )
    assert.equal(auditSyncManifest(tmp).ok, false)

    // index.html 被篡改导致 SHA256 不匹配必须失败
    writeFileSync(
      path.join(tmp, 'sync-manifest.json'),
      JSON.stringify({ schemaVersion: 1, harmonyStoreBuild: true, web: { indexSha256: '0'.repeat(64) } })
    )
    assert.equal(auditSyncManifest(tmp).ok, false)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
