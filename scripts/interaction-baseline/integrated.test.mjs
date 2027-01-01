import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { cases } from './fixtures.mjs'
import { parseRows, project, summary } from './metrics.mjs'

const read = async name => parseRows(await readFile(new URL(
  '../../docs/validation/interaction-' + name + '.jsonl', import.meta.url
), 'utf8'))
const baseline = await read('4fd3c025b')
const interim = await read('integrated')
const candidate = await read('final')
const rowsFor = (rows, scenario) => rows.filter(r => r.scenario === scenario)
const calls = (row, key) => row.calls.filter(([name]) => name === key).length

test('前后各 23 组，时间与接口计数可以逐行复算', () => {
  for (const data of [baseline, interim, candidate]) {
    assert.deepEqual(summary(data).map(group => [group.scenario, group.n]), cases.map(name => [name, 5]))
    for (const row of data) {
      assert.equal(row.api, row.calls.length)
      assert.equal(row.failed, row.calls.filter(call => call[3] !== null && call[3] !== 200).length)
      assert.equal(row.pending, row.calls.filter(call => call[3] === null).length)
      if (row.ready !== null) assert.ok(row.ready >= row.content && row.content >= row.feedback)
    }
  }
})

test('已有会话只加载一轮首屏，拒绝、失败和断网不重启登录', () => {
  for (const key of ['wallet', 'tasks', 'catalog']) {
    for (const row of rowsFor(baseline, 'entry-return')) assert.equal(calls(row, key), 2)
    for (const scene of ['entry-return', 'entry-first', 'entry-service', 'entry-weak']) {
      for (const row of rowsFor(candidate, scene)) assert.equal(calls(row, key), 1)
    }
  }
  for (const scene of ['entry-denied', 'entry-fail', 'entry-offline', 'entry-return', 'entry-first']) {
    for (const row of rowsFor(candidate, scene)) {
      assert.equal(calls(row, 'authorize'), ['entry-denied', 'entry-fail', 'entry-first'].includes(scene) ? 1 : 0)
      assert.equal(row.retries, 0)
    }
  }
})

test('两版各 30 次回访完整且对照结果可复算', async () => {
  const report = await readFile(new URL('../../docs/validation/interaction-candidate.md', import.meta.url), 'utf8')
  const results = []
  for (const [main, extra, count] of [[baseline, 'extra-original', 2], [candidate, 'extra-candidate', 1]]) {
    const batch = [...rowsFor(main, 'entry-return'), ...await read(extra)]
    assert.equal(batch.length, 30)
    for (const sample of batch) {
      assert.equal(sample.scenario, 'entry-return')
      assert.equal(calls(sample, 'authorize'), 0)
      for (const key of ['catalog', 'wallet', 'tasks']) assert.equal(calls(sample, key), count)
    }
    results.push(summary(batch)[0])
  }
  for (const key of ['feedback', 'content', 'ready', 'longest', 'api', 'bytes']) {
    const cells = results.map(group => group[key].join(' / '))
    assert.ok(report.includes('| ' + cells.join(' | ') + ' |'), key)
  }
})

test('联合复测报告的每组 P50 与 P95 和原始记录一致', async () => {
  const text = await readFile(new URL('../../docs/validation/interaction-candidate.md', import.meta.url), 'utf8')
  for (const row of summary(candidate)) {
    const columns = ['feedback', 'content', 'ready', 'confirm', 'error', 'api', 'bytes', 'retries']
    const values = columns.map(field => {
      const [p50, p95] = row[field]
      if (p50 === null) return '—'
      if (p50 === p95 && ['api', 'bytes', 'retries'].includes(field)) return String(p50)
      return p50 + '/' + p95
    })
    assert.ok(text.includes('| ' + [row.scenario, ...values].join(' | ') + ' |'), row.scenario)
  }
})

test('面板可见口径单独统计，不混入点击计时', async () => {
  const report = await readFile(new URL('../../docs/validation/interaction-candidate.md', import.meta.url), 'utf8')
  for (const name of ['panel-original', 'panel-candidate']) {
    const rows = await read(name)
    assert.equal(rows.length, 5)
    assert.ok(rows.every(row => row.scenario === 'entry-return' && row.ready >= row.content))
    const [p50, p95] = summary(rows)[0].ready
    assert.ok(report.includes('interaction-' + name + '.jsonl) | 5 | ' + p50 + ' | ' + p95 + ' |'))
  }
})

test('正常拒绝必须有可见提示、确认等待和未登录复核，不能用成功或空页充数', () => {
  const [row] = rowsFor(candidate, 'entry-denied')
  assert.ok(row.error > 0 && row.confirm > 0)
  assert.equal(row.failed, 0)
  assert.deepEqual(row.calls.map(call => call[0]), ['session', 'authorize', 'session'])
  assert.throws(() => project(row.scenario, { ...row, error: null }, row))
  assert.throws(() => project(row.scenario, { ...row, ready: 1 }, row))
  assert.throws(() => project(row.scenario, row, { ...row, calls: row.calls.slice(0, 2), api: 2 }))
})

test('社团网页在确认登录后仍需用户主动提交报名', async () => {
  const source = await readFile(new URL('../../website/open-platform/examples/club/public/app.js', import.meta.url), 'utf8')
  const nodes = Object.fromEntries(['login', 'signup', 'logout', 'note'].map(key => [key, {}]))
  const actions = []
  const client = { getSession: async () => ({ authenticated: true }) }
  // 只替换示例的浏览器模块导入与传输，按钮和回调均执行仓内实际脚本。
  const body = source.replace(/^import .* from ['"]\/campus\.js['"]\s*/m, '')
  assert.notEqual(source, body)
  runInNewContext(body, {
    createMiniHbutClient: () => client,
    document: { getElementById: id => nodes[id] },
    fetch: async (path, options) => {
      actions.push([path, options.method])
      return { ok: true, json: async () => ({ receipt: 'synthetic' }) }
    }
  }, { timeout: 1000 })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(nodes.signup.hidden, false)
  assert.deepEqual(actions, [])
  await nodes.signup.onclick()
  assert.deepEqual(actions, [['/signup', 'POST']])
  assert.match(nodes.note.textContent, /报名回执/)
})
