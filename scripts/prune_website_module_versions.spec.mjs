import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { DEFAULT_KEEP_VERSIONS, pruneModuleDir } from './prune_website_module_versions.mjs'

const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2))
}

const touchDir = (dirPath, mtimeMs) => {
  fs.mkdirSync(dirPath, { recursive: true })
  fs.writeFileSync(path.join(dirPath, 'marker.txt'), 'ok')
  const when = new Date(mtimeMs)
  fs.utimesSync(dirPath, when, when)
}

test('keeps five module versions by default for cached mobile manifests', () => {
  assert.equal(DEFAULT_KEEP_VERSIONS, 5)
})

test('keeps manifest-pointed version even when older name sorts lower', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modules-prune-'))
  const moduleDir = path.join(root, 'hbut_2048')
  // 模拟事故：manifest 指向 1.4.3-beta.308，另有 2026 时间戳目录
  const beta = path.join(moduleDir, '1.4.3-beta.308')
  const stamp = path.join(moduleDir, '20260715181525-bbf6f6e')
  touchDir(beta, Date.now())
  touchDir(stamp, Date.now() - 60_000)
  fs.writeFileSync(path.join(beta, 'bundle.zip'), 'zip-beta')
  fs.writeFileSync(path.join(stamp, 'bundle.zip'), 'zip-stamp')
  writeJson(path.join(moduleDir, 'manifest.json'), {
    version: '1.4.3-beta.308',
    package_url: 'https://example.com/1.4.3-beta.308/bundle.zip'
  })

  const removed = pruneModuleDir(moduleDir, { keepVersions: 1 })
  assert.equal(removed, 1)
  assert.ok(fs.existsSync(path.join(beta, 'bundle.zip')), 'must keep manifest version dir')
  assert.equal(fs.existsSync(stamp), false, 'older non-manifest version should be pruned')
})

test('without manifest keeps newest mtime version', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modules-prune-'))
  const moduleDir = path.join(root, 'demo')
  const older = path.join(moduleDir, 'a-old')
  const newer = path.join(moduleDir, 'b-new')
  touchDir(older, Date.now() - 120_000)
  touchDir(newer, Date.now())
  const removed = pruneModuleDir(moduleDir, { keepVersions: 1 })
  assert.equal(removed, 1)
  assert.ok(fs.existsSync(newer))
  assert.equal(fs.existsSync(older), false)
})

test('after a shallow checkout, keeps the selected build and four newest published versions', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modules-prune-git-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const stage = path.join(root, 'stage')
  const checkout = path.join(root, 'checkout')
  fs.mkdirSync(stage)
  const runGit = (cwd, args) => execFileSync('git', args, { cwd, stdio: 'pipe' })
  runGit(stage, ['init', '-q'])
  const versions = Array.from({ length: 12 }, (_, i) => `1.4.15-beta.${i + 1}`)
  const modulePath = path.join('main', 'test-module')
  for (const [i, version] of versions.entries()) {
    const dir = path.join(stage, modulePath, version)
    writeJson(path.join(dir, 'manifest.json'), { version, published_at: new Date(Date.UTC(2026, 10, i + 1)) })
    fs.writeFileSync(path.join(dir, 'bundle.zip'), version)
  }
  writeJson(path.join(stage, modulePath, 'manifest.json'), { version: versions[0] })
  runGit(stage, ['add', '.'])
  runGit(stage, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'publish fixture'])
  runGit(root, ['clone', '--depth', '1', '--quiet', pathToFileURL(stage).href, checkout])

  const moduleDir = path.join(checkout, modulePath)
  assert.equal(pruneModuleDir(moduleDir), 7)
  const kept = [versions[0], ...versions.slice(-4)]
  assert.deepEqual(fs.readdirSync(moduleDir).sort(), [...kept, 'manifest.json'].sort())
  for (const version of kept) {
    assert.equal(fs.readFileSync(path.join(moduleDir, version, 'bundle.zip'), 'utf8'), version)
  }
})
