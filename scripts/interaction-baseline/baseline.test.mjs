import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, realpath } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { cases, classify, delays, fixture, origin } from './fixtures.mjs'
import { isolate, localFile, totals } from './network.mjs'
import { parseRows, percentile, project, summary } from './metrics.mjs'

test('只允许单一虚拟源，敏感查询与未知接口不成为输出标签', () => {
  for (const url of ['https://example.invalid/', 'http://127.0.0.1:4399/login',
    'http://localhost:39190/', origin + '@example.invalid/']) {
    assert.equal(classify(new URL(url)), 'blocked')
  }
  assert.equal(classify(new URL(origin + '/bridge/login?opaque=discard')), 'login')
  assert.equal(classify(new URL(origin + '/api/discard')), 'other')
  assert.equal(fixture('other').status, 404)
})

test('整页安装拦截器，拒绝跨源、WebSocket，断网轮询才记为再次尝试', async () => {
  let handler, socket
  const net = await isolate({
    route(mask, callback) { assert.equal(mask, '**/*'); handler = callback },
    routeWebSocket(mask, callback) { assert.equal(mask, '**/*'); socket = callback }
  }, 'entry', 'offline')
  const visit = url => handler({ request: () => ({ url: () => url }), abort: code => code })
  assert.equal(await visit('https://example.invalid/test'), 'blockedbyclient')
  assert.equal(await socket({ close: () => true }), true)
  assert.equal(net.read().blocked, 2)
  net.begin()
  const address = origin + '/auth/session'
  await Promise.all([visit(address), visit(address)])
  assert.equal(net.read().retries, 0)
  assert.equal(await visit(address), 'internetdisconnected')
  const result = net.read()
  assert.deepEqual([result.retries, result.failed, result.bytes, result.blocked], [1, 3, 0, 0])
})

test('拒绝目录、跨根及编码穿越', async () => {
  const root = await realpath(fileURLToPath(new URL('.', import.meta.url)))
  assert.ok((await localFile(root, '/probe.mjs')).size > 0)
  for (const path of ['/', '/../check_all.mjs', '/%2e%2e/check_all.mjs', '/..\\check_all.mjs', '//C:/file']) {
    assert.equal(await localFile(root, path), undefined)
  }
})

test('单变量延时与拒绝、断网分支相互独立', () => {
  assert.deepEqual(delays('cold', 'login'), { network: 40, service: 20, school: 80 })
  assert.deepEqual(delays('school', 'login'), { network: 40, service: 20, school: 360 })
  assert.deepEqual(delays('service', 'wallet'), { network: 40, service: 300, school: 0 })
  assert.deepEqual(delays('weak', 'session'), { network: 320, service: 20, school: 0 })
  assert.equal(fixture('session', 'first', false).json.authenticated, false)
  assert.equal(fixture('session', 'first', true).json.authenticated, true)
  assert.equal(fixture('session', 'denied', true).json.authenticated, false)
  assert.equal(fixture('authorize', 'denied', true).status, 503)
  assert.equal(fixture('session', 'offline').status, 0)
})

const trace = { key: 'session', start: 12, duration: 62, status: 200, bytes: 8 }
const timing = { feedback: 10, content: 90, ready: 121, error: null, confirm: null, longest: 0 }

test('静态资源、阻断、失败、在途及重试分别记录', () => {
  const result = totals([trace, trace, { ...trace, status: 0, bytes: 0 },
    { ...trace, retry: true }, { key: 'blocked' }, { key: 'asset', bytes: 140 },
    { key: 'wallet', start: 110, bytes: 0 }])
  assert.deepEqual([result.api, result.bytes, result.failed, result.retries, result.pending,
    result.blocked, result.assets, result.assetBytes], [5, 24, 1, 1, 1, 1, 1, 140])
  assert.deepEqual(result.calls.at(-1), ['wallet', 110, null, null])
})

test('失败路径不补零，空壳、缺少确认、逆序和冷测意外命中缓存均拒收', () => {
  const net = totals([trace])
  assert.throws(() => project('entry-first', timing, net))
  assert.throws(() => project('entry-fallback', timing, net))
  assert.throws(() => project('entry-return', timing, { ...net, missing: 1 }))
  assert.throws(() => project('entry-return', timing, totals([{ ...trace, key: 'other' }])))
  assert.throws(() => project('grades-cold', timing, net))
  for (const invalid of [{ content: null }, { ready: 10 }, { feedback: -1 }, { feedback: NaN }]) {
    assert.throws(() => project('entry-return', { ...timing, ...invalid }, net))
  }
  const failure = project('entry-offline', { ...timing, content: null, ready: null, error: 45 },
    totals([{ ...trace, status: 0, bytes: 0 }]))
  const [row] = summary([failure])
  assert.deepEqual(row.ready, [null, null])
  assert.deepEqual(row.error, [45, 45])
})

test('输出采用白名单，禁止夹带 URL、额外字段或未经声明的调用', () => {
  const row = project('entry-return', { ...timing, extra: 'discard' },
    totals([{ ...trace, request: 'discard' }]))
  const text = JSON.stringify(row)
  assert.ok(!text.includes('discard'))
  assert.deepEqual(parseRows(text), [row])
  assert.throws(() => parseRows(JSON.stringify({ ...row, url: 'discard' })))
  assert.throws(() => parseRows(text.replace('"session"', '"discard"')))
  assert.throws(() => parseRows('discard'), /^Error: invalid sample at line 1$/)
})

test('最近秩 P50/P95 保留合法零值，少量样本不插值', () => {
  assert.equal(percentile([0, 1, null], 50), 0)
  assert.equal(percentile([7, 1, 2, 5, 9], 95), 9)
  assert.equal(percentile(Array.from({ length: 20 }, (_, i) => 20 - i), 95), 19)
})

test('冻结基线各组齐全，接口计数、响应字节与合成夹具一致', async () => {
  const file = new URL('../../docs/validation/interaction-4fd3c025b.jsonl', import.meta.url)
  const rows = parseRows(await readFile(file, 'utf8'))
  assert.deepEqual(summary(rows).map(row => [row.scenario, row.n]), cases.map(name => [name, 5]))
  for (const row of rows) {
    const mode = row.scenario.split('-')[1]
    assert.equal(row.missing, mode === 'fallback' ? 1 : 0)
    assert.equal(row.failed, row.calls.filter(call => call[3] !== null && call[3] !== 200).length)
    assert.equal(row.pending, row.calls.filter(call => call[3] === null).length)
    // 同一请求的不同合法会话状态字节数可以不同。
    let possible = new Set([0])
    for (const [name, , , status] of row.calls) {
      if (!status) continue
      const sizes = [false, true].map(confirmed => fixture(name, mode, confirmed))
        .filter(reply => reply.status === status)
        .map(reply => Buffer.byteLength(JSON.stringify(reply.json)))
      possible = new Set([...possible].flatMap(sum => sizes.map(size => sum + size)))
    }
    assert.ok(possible.has(row.bytes), row.scenario)
  }
})

test('交接表每行均能从脱敏原始数据重算', async () => {
  const dir = new URL('../../docs/validation/', import.meta.url)
  const doc = await readFile(new URL('interaction-baseline.md', dir), 'utf8')
  const rows = parseRows(await readFile(new URL('interaction-4fd3c025b.jsonl', dir), 'utf8'))
  const columns = ['feedback', 'content', 'ready', 'confirm', 'error', 'api', 'bytes', 'retries']
  for (const group of summary(rows)) {
    const cells = columns.map(key => {
      const [p50, p95] = group[key]
      if (p50 === null) return '—'
      if (['api', 'bytes', 'retries'].includes(key) && p50 === p95) return String(p50)
      return p50 + '/' + p95
    })
    assert.ok(doc.includes('| ' + [group.scenario, ...cells].join(' | ') + ' |'), group.scenario)
  }
})
