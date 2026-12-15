import assert from 'node:assert/strict'
import test from 'node:test'
import { matchesGeneratedFile, syncBuildRs } from './sync_tauri_command_grants.mjs'

test('Windows 换行不影响授权校验，内容变动仍必须失败', () => {
  const expected = 'allow-read\nallow-list\n'
  assert.ok(matchesGeneratedFile(expected, expected))
  assert.ok(matchesGeneratedFile('allow-read\r\nallow-list\r\n', expected))
  assert.equal(matchesGeneratedFile('allow-read\r\nallow-write\r\n', expected), false)
  assert.equal(matchesGeneratedFile('allow-list\nallow-read\n', expected), false)
  assert.equal(matchesGeneratedFile('allow-read\n', expected), false)
})

const start = '    // BEGIN APP_COMMANDS'
const end = '    // END APP_COMMANDS'

for (const eol of ['\n', '\r\n']) {
  test(`同步授权保留平台编译步骤和换行 ${JSON.stringify(eol)}`, () => {
    const before = ['fn main() {', '    build_mobile_browser();', start]
    const after = [end, '    register_commands(app_commands);', '}', '']
    const source = [...before, '    outdated', ...after].join(eol)
    const synced = syncBuildRs(source, ['one', 'two'])
    assert.equal(synced, [
      ...before, '    let app_commands: &[&str] = &[', '        "one",', '        "two",', '    ];', ...after
    ].join(eol))
    assert.equal(syncBuildRs(synced, ['one', 'two']), synced)
    assert.ok(!syncBuildRs(synced, ['one']).includes('"two"'))
  })
}

test('授权清单缺失、逆序或重复标记时停止生成', () => {
  for (const lines of [[start], [end], [end, start], [start, start, end], [start, end, end]]) {
    assert.throws(() => syncBuildRs(lines.join('\n'), ['one']), /build\.rs/)
  }
})
