// 仅由 Rust 集成测试启动，绝不从默认的 App 目录获取凭据。
import assert from 'node:assert/strict'
import { basename } from 'node:path'
import { runClient } from './client.mjs'

const tokenFile = process.env.HBUT_LOCAL_AGENT_TOKEN_PATH
const port = Number(process.env.HBUT_HTTP_BRIDGE_PORT)
assert.ok(tokenFile && basename(tokenFile) === 'fixture-token' && port > 0 && port !== 4399)
await runClient({ args: ['--local'], tokenFile, port }, async ({ ok, tools }) => {
  assert.equal(tools.length, 3)
  const [lessons, exams, next] = await Promise.all([
    ok('hbut_get_schedule', { date: '2026-09-07' }),
    ok('hbut_get_exams', { date: '2026-09-07', days: 7 }),
    ok('hbut_get_next_class'),
  ])
  assert.deepEqual(lessons.days[0].classes, [
    { name: '离线模拟课', start: '08:20', end: '09:55', startPeriod: 1, endPeriod: 2 },
  ])
  assert.deepEqual(exams.exams, [{ name: '离线模拟考', date: '2026-09-10', time: '08:30–10:30' }])
  for (const result of [lessons, exams, next]) {
    assert.equal(result.source, 'local_cache')
    assert.doesNotMatch(JSON.stringify(result), /private|fixture|student_id|seat_number|teacher|class_name/)
  }
})
