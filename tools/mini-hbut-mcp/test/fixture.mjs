import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runClient } from './client.mjs'

export const timetable = {
  success: true,
  student_id: 'hidden-id',
  sync_time: '2020-01-02T10:12:13.151234+08:00',
  meta: { semester: '2026-2027-1', start_date: '2026-08-31', end_date: '2027-01-01', total_weeks: 20, current_week: 17 },
  data: [
    { name: '数学', weekday: 7, period: 1, djs: 2, weeks: [1], teacher: 'hidden-teacher', class_name: 'hidden-class', location: 'A101' },
    { name: '数学', weekday: 7, period: 2, djs: 2, weeks: [1], teacher: 'hidden-teacher', class_name: 'hidden-class', location: 'A101' },
    { name: '物理', weekday: 1, period: 5, djs: 2, weeks: [2], room: 'B201' },
    { name: '其他周', weekday: 1, period: 9, weeks: [1], room: 'B202' },
  ],
}

export const exams = {
  success: true, meta: { semester: null }, sync_time: '2026-08-20T12:31:27Z',
  data: [
    { course_name: '日期无效', date: '2026-02-29' },
    { course_name: '仅有日期', date: '2026-09-07' },
    { course_name: '仅有开始', date: '2026/9/7', start_time: '14:00' },
    { course_name: '已有排考', date: '2026-09-07', start_time: '8:30', end_time: '10:30', seat_number: 'hidden-seat', location: 'C306' },
    { course_name: '范围之外', date: '2026-09-08' },
  ],
}

export async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'hbut-mcp-'))
  const tokenFile = join(directory, 'fixture-token')
  const calls = []
  const key = randomBytes(32).toString('hex')
  await writeFile(tokenFile, key, { mode: 0o600 })
  const server = createServer((req, res) => {
    assert.equal(req.method, 'GET')
    assert.ok(['/local/timetable', '/local/exams'].includes(req.url))
    assert.ok(!JSON.stringify(req.headers).includes(key))
    assert.equal(req.headers.cookie, undefined)
    const auth = req.headers.authorization
    assert.match(auth, /^LocalAgenda \d+\.[a-f0-9]{32}\.[a-zA-Z0-9_-]{43}$/)
    const [stamp, nonce, signature] = auth.slice('LocalAgenda '.length).split('.')
    const message = ['mini-hbut-agenda-v1', 'GET', req.url, stamp, nonce].join('\n')
    assert.ok(Math.abs(Number(stamp) - Date.now() / 1000) < 10)
    assert.equal(signature, createHmac('sha256', key).update(message).digest('base64url'))
    assert.ok(!calls.some(call => call.nonce === nonce))
    calls.push({ path: req.url, nonce })
    const send = payload => {
      const raw = JSON.stringify({ success: true, data: payload, unrelated: 'hidden-value' })
      const proof = createHmac('sha256', key).update('response\n' + message + '\n' + raw).digest('base64url')
      res.writeHead(200, { 'Content-Type': 'application/json', 'x-hbut-agenda-proof': proof })
      res.end(raw)
    }
    if (state.respond) state.respond(res, send)
    else send(req.url === '/local/timetable' ? timetable : exams)
  })
  t.after(async () => {
    server.closeAllConnections()
    if (server.listening) await new Promise(resolve => server.close(resolve))
    await rm(directory, { recursive: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  const state = {
    tokenFile, port, key, calls, server, respond: null,
    run: (fn, flags = [], env = {}) => runClient({ args: ['--local', ...flags], tokenFile, port, env }, fn),
  }
  return state
}
