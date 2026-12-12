import assert from 'node:assert/strict'
import test from 'node:test'
import { matchesGeneratedFile } from './sync_tauri_command_grants.mjs'

test('Windows 换行不影响授权校验，内容变动仍必须失败', () => {
  const expected = 'allow-read\nallow-list\n'
  assert.ok(matchesGeneratedFile(expected, expected))
  assert.ok(matchesGeneratedFile('allow-read\r\nallow-list\r\n', expected))
  assert.equal(matchesGeneratedFile('allow-read\r\nallow-write\r\n', expected), false)
  assert.equal(matchesGeneratedFile('allow-list\nallow-read\n', expected), false)
  assert.equal(matchesGeneratedFile('allow-read\n', expected), false)
})
