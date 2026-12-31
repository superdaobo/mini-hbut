import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { bundle, runClient } from './client.mjs'
import { exams, fixture, timetable } from './fixture.mjs'

const schedule = 'hbut_get_schedule'
const next = 'hbut_get_next_class'
const exam = 'hbut_get_exams'

test('演示模式无须服务，三个工具均只读，连堂及地点按配置处理', async t => {
  const f = await fixture(t)
  await runClient({ tokenFile: f.tokenFile, port: f.port }, async ({ tools, ok }) => {
    assert.deepEqual(tools.map(t => t.name).sort(), [exam, next, schedule].sort())
    for (const tool of tools) {
      assert.equal(tool.annotations.readOnlyHint, true)
      assert.equal(tool.annotations.destructiveHint, false)
      assert.equal(tool.annotations.openWorldHint, false)
      assert.equal(tool.inputSchema.additionalProperties, false)
      assert.ok(tool.outputSchema)
      assert.match(tool.description, /模拟/)
    }
    const today = await ok(schedule)
    assert.equal(today.days.length, 1)
    assert.equal(today.days[0].classes.length, 2)
    assert.equal(today.days[0].classes[0].end, '09:55')
    assert.equal((await ok(schedule, { days: 2 })).days[1].classes.length, 1)
    const all = [today, await ok(next), await ok(exam)]
    for (const value of all) {
      assert.equal(value.source, 'demo')
      assert.equal(value.timezone, 'Asia/Shanghai')
      assert.equal(value.syncedAt, null)
      assert.match(value.warnings.join(''), /模拟/)
      assert.doesNotMatch(JSON.stringify(value), /示例楼|"location"/)
    }
    assert.equal(all[2].exams.length, 2)
  })
  assert.equal(f.calls.length, 0)
})

test('参数限制在进入本机服务前生效，初始化与工具发现均不读数据', async t => {
  const f = await fixture(t)
  await f.run(async ({ call }) => {
    for (const [name, args] of [
      [schedule, { days: 0 }], [schedule, { days: 8 }], [schedule, { days: 1.2 }],
      [schedule, { date: '2026-02-29' }], [schedule, { date: '2026-10-03T12:00' }],
      [exam, { days: 121 }], [exam, { days: '10' }], [exam, { student_id: 'other' }],
      [exam, { url: 'http://example.invalid' }], [next, { token: 'other' }],
      [next, { locations: true }], [schedule, { path: '/local/profile' }],
    ]) {
      const bad = await call(name, args).catch(error => ({ code: error.code }))
      assert.ok(bad.isError || bad.code === -32602, name + ' 应拒绝无效参数')
    }
  })
  assert.equal(f.calls.length, 0)
})

test('只读取指定端点，跨周计算不用缓存旧周次，响应中没有账号或可识别的额外字段', async t => {
  const f = await fixture(t)
  await f.run(async ({ ok }) => {
    const lessons = await ok(schedule, { date: '2026-09-06', days: 2 })
    const assessment = await ok(exam, { date: '2026-09-07', days: 1 })
    assert.equal(lessons.source, 'local_cache')
    assert.equal(lessons.semester, '2026-2027-1')
    assert.equal(lessons.syncedAt, timetable.sync_time)
    assert.equal(lessons.through, '2026-09-07')
    assert.match(lessons.warnings.join(''), /超过七天/)
    assert.deepEqual(lessons.days.map(d => [d.weekday, d.week, d.classes.map(c => c.name)]), [
      [7, 1, ['数学']], [1, 2, ['物理']],
    ])
    assert.equal(assessment.semester, null)
    assert.deepEqual(assessment.exams.map(e => [e.name, e.time]), [
      ['已有排考', '08:30–10:30'], ['仅有开始', '14:00'], ['仅有日期', null],
    ])
    assert.match(assessment.warnings.join(''), /缺少有效日期/)
    const raw = JSON.stringify([lessons, assessment])
    assert.doesNotMatch(raw, /student_id|hidden-|seat_number|class_name|teacher|A101|B201|C306|LocalAgenda/)
    assert.ok(!raw.includes(f.key))
  }, [], { TZ: 'America/Los_Angeles' })
  assert.deepEqual(f.calls.map(c => c.path), ['/local/timetable', '/local/exams'])
})

test('启用地点也不返回座位号和班级，缓存更新后立即生效', async t => {
  const f = await fixture(t)
  await f.run(async ({ ok }) => {
    const lessons = await ok(schedule, { date: '2026-09-06' })
    assert.equal(lessons.days[0].classes[0].location, 'A101')
    const query = { date: '2026-09-07', days: 1 }
    const result = await ok(exam, query)
    assert.equal(result.exams[0].location, 'C306')
    assert.doesNotMatch(JSON.stringify([lessons, result]), /hidden-|seat_number|teacher|class_name/)
    f.respond = (_, send) => send({ ...exams, data: [] })
    assert.deepEqual((await ok(exam, query)).exams, [])
  }, ['--with-locations'])
})

async function problem(call, expected, secret) {
  const result = await call(schedule)
  assert.equal(result.isError, true)
  assert.equal(JSON.parse(result.content[0].text).code, expected)
  assert.doesNotMatch(JSON.stringify(result), /hidden-|private|student_id|LocalAgenda|127\.0\.0\.1|fixture-token/)
  assert.ok(!JSON.stringify(result).includes(secret))
}

test('超出学期、损坏课表、无缓存和未登录都不会被解释为没课', async t => {
  const f = await fixture(t)
  await f.run(async ({ ok, call }) => {
    for (const date of ['2026-08-30', '2027-01-03']) {
      const day = await ok(schedule, { date })
      assert.equal(day.days[0].week, null)
      assert.match(day.warnings.join(''), /超出/)
    }
    f.respond = (_, send) => send({ ...timetable, data: [{ weekday: 1, period: 0, name: '损坏' }] })
    assert.match((await ok(schedule, { date: '2026-09-07' })).warnings.join(''), /遗漏/)
    f.respond = (_, send) => send({ ...timetable, meta: {} })
    await problem(call, 'MISSING_CALENDAR', f.key)
    f.respond = (_, send) => send({ ...timetable, data: 'hidden-bad' })
    await problem(call, 'INVALID_DATA', f.key)
    for (const [status, error, expected] of [
      [401, 'NOT_LOGGED_IN'], [401, 'LOCAL_TOKEN_INVALID'], [403, 'STUDENT_ONLY'],
      [404, 'NO_LOCAL_DATA'], [404, 'hidden-detail', 'APP_UPDATE_REQUIRED'], [500, 'DB_READ_FAILED', 'INVALID_DATA'],
    ]) {
      f.respond = res => res.writeHead(status).end(JSON.stringify({ error, message: 'hidden-raw' + f.key }))
      await problem(call, expected ?? error, f.key)
    }
  })
})

test('拒绝重定向、伪造结果、重复使用的签名和过大响应', async t => {
  const f = await fixture(t)
  await f.run(async ({ call, ok }) => {
    f.respond = res => res.writeHead(302, { location: '/local/profile' }).end('hidden-raw')
    await problem(call, 'INVALID_DATA', f.key)
    f.respond = res => res.end(JSON.stringify({ success: true, data: timetable }))
    await problem(call, 'LOCAL_TOKEN_INVALID', f.key)
    let proof
    f.respond = (res, send) => {
      const write = res.writeHead.bind(res)
      res.writeHead = (status, headers) => {
        proof = headers['x-hbut-agenda-proof']
        return write(status, headers)
      }
      send(timetable)
    }
    await ok(schedule)
    f.respond = res => res.writeHead(200, { 'x-hbut-agenda-proof': proof }).end(JSON.stringify({
      success: true, data: timetable, unrelated: 'hidden-value',
    }))
    await problem(call, 'LOCAL_TOKEN_INVALID', f.key)
    f.respond = res => res.end('a'.repeat(2 * 1024 * 1024 + 1))
    await problem(call, 'TOO_LARGE', f.key)
  })
  assert.equal(f.calls.length, 5)
})

test('每次重新读取本机令牌，令牌撤销或配置异常时不回退到模拟结果', async t => {
  const f = await fixture(t)
  await f.run(async ({ ok, call }) => {
    await ok(schedule)
    await writeFile(f.tokenFile, 'hidden-bad')
    await problem(call, 'LOCAL_TOKEN_INVALID', f.key)
    await writeFile(f.tokenFile, f.key + '\n')
    await ok(next)
  })
  await f.run(async ({ call }) => problem(call, 'BAD_CONFIGURATION', f.key), [], { HBUT_HTTP_BRIDGE_PORT: '443/path' })
  assert.equal(f.calls.length, 2)
})

test('服务未启动和本机请求挂起分别返回可区分的错误', async t => {
  const f = await fixture(t)
  await f.run(async ({ call }) => {
    f.respond = () => {}
    await problem(call, 'TIMEOUT', f.key)
    f.server.closeAllConnections()
    await new Promise(resolve => f.server.close(resolve))
    await problem(call, 'APP_UNAVAILABLE', f.key)
  })
})

test('未选择模式或选择相互冲突的模式时拒绝启动', () => {
  for (const args of [[], ['--demo', '--local'], ['--local', '--host=example.invalid'], ['--demo', '--print-config', 'other']]) {
    const result = spawnSync(process.execPath, [bundle, ...args], { timeout: 4000, encoding: 'utf8', windowsHide: true })
    assert.equal(result.status, 2)
    assert.equal(result.stdout, '')
    assert.doesNotMatch(result.stderr, /example.invalid/)
  }
})

test('根据当前路径生成宿主配置，不读取令牌或把凭据写到配置中', () => {
  for (const client of ['codex', 'claude', 'cursor']) {
    const r = spawnSync(process.execPath, [bundle, '--local', '--print-config', client], {
      env: { ...process.env, HBUT_LOCAL_AGENT_TOKEN_PATH: 'hidden-test-path', HBUT_HTTP_BRIDGE_PORT: '0' },
      timeout: 4000, encoding: 'utf8', windowsHide: true,
    })
    assert.equal(r.status, 0)
    assert.equal(r.stderr, '')
    assert.doesNotMatch(r.stdout, /hidden-|LocalToken|--with-locations|--print-config/)
    const expected = { command: process.execPath.replaceAll('\\', '/'), args: [bundle.replaceAll('\\', '/'), '--local'] }
    if (client === 'codex') {
      assert.ok(r.stdout.startsWith('[mcp_servers.mini-hbut]'))
      assert.ok(r.stdout.includes('command = ' + JSON.stringify(expected.command)))
      assert.ok(r.stdout.includes('args = ' + JSON.stringify(expected.args)))
      assert.match(r.stdout, /default_tools_approval_mode = "prompt"/)
    } else {
      assert.deepEqual(JSON.parse(r.stdout).mcpServers['mini-hbut'], expected)
    }
  }
})

test('旧版 MCP 初始化可发现并调用工具，标准输出只含协议消息', async t => {
  const child = spawn(process.execPath, [bundle, '--demo'], { windowsHide: true, stdio: 'pipe' })
  t.after(() => child.kill())
  const lines = createInterface({ input: child.stdout })
  const send = request => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...request }) + '\n')
  const rpc = async (id, method, params) => {
    const nextLine = once(lines, 'line', { signal: AbortSignal.timeout(4000) })
    send({ id, method, params })
    const response = JSON.parse((await nextLine)[0])
    assert.equal(response.id, id)
    assert.ok(!response.error, JSON.stringify(response.error))
    return response.result
  }
  const protocolVersion = '2025-11-25'
  const init = await rpc(1, 'initialize', { protocolVersion, clientInfo: { name: 'legacy-client', version: '1' }, capabilities: {} })
  assert.equal(init.protocolVersion, protocolVersion)
  send({ method: 'notifications/initialized' })
  assert.equal((await rpc(2, 'tools/list', {})).tools.length, 3)
  const result = await rpc(3, 'tools/call', { name: exam, arguments: {} })
  assert.equal(result.structuredContent.source, 'demo')
  child.stdin.end()
})
