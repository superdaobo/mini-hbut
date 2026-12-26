import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const silent = vi.hoisted(() => vi.fn().mockResolvedValue(null))
vi.mock('../platform/raw_invoke', () => ({ invokeNativeSilent: silent }))

const loadLogger = async () => {
  vi.resetModules()
  return import('./debug_logger')
}

const stubFetch = (impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) => {
  const hostFetch = vi.fn(impl)
  vi.stubGlobal('window', { fetch: hostFetch, setInterval: vi.fn(), dispatchEvent: vi.fn(), location: { origin: 'https://tauri.localhost' } })
  vi.stubGlobal('localStorage', { removeItem: vi.fn() })
  vi.stubGlobal('location', { origin: 'https://tauri.localhost' })
  return hostFetch
}

describe('日志源头降噪与 trace 复用 (#1575)', () => {
  beforeEach(() => { silent.mockClear() })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('ipc:/tauri: 协议、ipc.localhost 主机及 Tauri 内部请求头直接透传且不产生 network.http 事件', async () => {
    const hostFetch = stubFetch(async () => new Response('ok', { status: 200 }))
    const { initDebugLogger, getDebugLogs } = await loadLogger()
    initDebugLogger()
    await window.fetch('ipc://localhost/fetch_ranking', { method: 'POST' })
    await window.fetch(new URL('tauri://localhost/cmd'))
    await window.fetch('http://ipc.localhost/cmd', { method: 'POST' })
    await window.fetch(new Request('https://api.example.test/cmd', { method: 'POST', headers: { 'Tauri-Invoke-Key': 'secret-key' } }))
    expect(hostFetch).toHaveBeenCalledTimes(4)
    expect(getDebugLogs().filter(r => r.module === 'network.http')).toEqual([])
  })

  it('普通 HTTP 404 保留可辨识的脱敏路径与 origin，敏感 query 不泄露，本地桥路径正常记录', async () => {
    const hostFetch = stubFetch(async (input) => String(input).includes('campus-probe') ? new Response('not found', { status: 404 }) : new Response('ok', { status: 200 }))
    const { initDebugLogger, getDebugLogs } = await loadLogger()
    initDebugLogger()
    await window.fetch('https://mini.hbut.site/api/identity/campus-probe?code=PRIVATE&ticket=T_SECRET')
    await window.fetch('http://127.0.0.1:4399/fetch_ranking?token=SECRET', { method: 'POST', body: '{"student_id":"2510999999"}' })
    await window.fetch(new URL('https://example.test/api/cloud-sync/upload?token=SECRET'), { method: 'POST', body: 'SYNTHETIC' })
    const http = getDebugLogs().filter(r => r.module === 'network.http')
    const probe = http.filter(r => r.message.includes('campus-probe'))
    expect(probe.map(r => r.phase)).toEqual(['start', 'failure'])
    expect(probe[1]).toMatchObject({ level: 'warn', status_code: 404, error_code: 'HTTP_STATUS' })
    expect(String(probe[1].data && (probe[1].data as { url?: string }).url)).toBe('https://mini.hbut.site/api/identity/campus-probe')
    const bridge = http.filter(r => r.message.includes('fetch_ranking'))
    expect(bridge).toHaveLength(2)
    expect(bridge.every(r => r.message.includes('http://127.0.0.1:4399/fetch_ranking') && r.message.includes('POST'))).toBe(true)
    const uploads = getDebugLogs().filter(r => r.action === 'upload')
    expect(uploads.length).toBeGreaterThanOrEqual(2)
    expect(uploads.every(r => r.data && !('url' in (r.data as object)))).toBe(true)
    expect(JSON.stringify(http)).not.toMatch(/\[url\]|PRIVATE|T_SECRET|SECRET|SYNTHETIC/)
    expect(hostFetch).toHaveBeenCalledTimes(3)
  })

  it('复用合法的 x-trace-id 请求头（字符串/URL/Request，Headers/数组/对象），非法或缺失时回退 newTrace', async () => {
    stubFetch(async () => new Response('ok', { status: 200 }))
    const { initDebugLogger, getDebugLogs } = await loadLogger()
    initDebugLogger()
    const t16 = 'ABCDEF12ABCDEF12', t32 = '0123456789abcdef0123456789ABCDEF'
    await window.fetch('https://mini.hbut.site/api/a', { headers: { 'X-Trace-Id': t16 } })
    await window.fetch('https://mini.hbut.site/api/b', { headers: [['x-trace-id', t32]] as [string, string][] })
    await window.fetch(new Request('https://mini.hbut.site/api/c', { headers: new Headers({ 'x-trace-id': 'invalid-trace' }) }))
    await window.fetch(new Request('https://mini.hbut.site/api/d', { headers: { 'x-trace-id': t32 } }), { headers: { 'x-trace-id': t16 } })
    const rows = getDebugLogs().filter(r => r.module === 'network.http')
    const traceFor = (p: string) => rows.filter(r => r.message.includes(p)).map(r => r.trace_id)
    expect(new Set(traceFor('/api/a'))).toEqual(new Set([t16.toLowerCase()]))
    expect(new Set(traceFor('/api/b'))).toEqual(new Set([t32.toLowerCase()]))
    expect(new Set(traceFor('/api/d'))).toEqual(new Set([t16.toLowerCase()]))
    const fresh = new Set(traceFor('/api/c'))
    expect(fresh.size).toBe(1)
    expect([...fresh][0]).toMatch(/^[0-9a-f]{32}$/)
  })

  it('连续重复 list_schedule_events_range 成功事件折叠为首对并累计 suppressed_count，保留 trace_id 配对', async () => {
    stubFetch(async () => new Response('ok'))
    const { initDebugLogger, getDebugLogs, recordDiagnostic, clearDebugLogs } = await loadLogger()
    initDebugLogger()
    clearDebugLogs()
    const { observeNativeCall } = await import('./diagnostics/commands')
    for (let i = 0; i < 10; i++) {
      await observeNativeCall('list_schedule_events_range', { startDate: '2026-12-26' }, async () => ({ success: true, data: [] }))
    }
    let rows = getDebugLogs().filter(r => r.action === 'list_schedule_events_range')
    expect(rows).toHaveLength(2)
    expect(rows.map(r => r.phase).sort()).toEqual(['start', 'success'])
    expect(rows[0].trace_id).toBe(rows[1].trace_id)
    const counts = rows.map(r => Number((r.data as Record<string, unknown> | undefined)?.suppressed_count || 0))
    expect(counts.some(c => c > 0)).toBe(true)
    expect(1 + Math.min(...counts)).toBe(10)

    clearDebugLogs()
    for (let i = 0; i < 10; i++) {
      recordDiagnostic({ module: 'academic.schedule', action: 'list_schedule_events_range', phase: 'success', message: '日程查询成功：0 条' })
    }
    rows = getDebugLogs().filter(r => r.action === 'list_schedule_events_range')
    const bare = rows.filter(r => r.message === '日程查询成功：0 条')
    expect(bare).toHaveLength(1)
    expect((bare[0].data as Record<string, unknown>).suppressed_count).toBe(9)

    clearDebugLogs()
    expect(getDebugLogs().filter(r => r.action === 'list_schedule_events_range')).toEqual([])
    recordDiagnostic({ module: 'academic.schedule', action: 'list_schedule_events_range', phase: 'success', message: '日程查询成功：0 条' })
    expect(getDebugLogs().filter(r => r.action === 'list_schedule_events_range')).toHaveLength(1)
  })

  it('失败（error / phase=failure）、warn、fallback 与结果变化绝不抑制，超出窗口或 clear 后重新记录', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-26T12:00:00Z'))
    stubFetch(async () => new Response('ok'))
    const { initDebugLogger, getDebugLogs, recordDiagnostic, clearDebugLogs } = await loadLogger()
    initDebugLogger()
    clearDebugLogs()
    for (let i = 0; i < 5; i++) {
      recordDiagnostic({ module: 'academic.schedule', action: 'list_schedule_events_range', phase: 'failure', level: 'error', message: '日程查询失败', error_code: 'NATIVE_FAILED' })
      recordDiagnostic({ module: 'academic.schedule', action: 'list_schedule_events_range', phase: 'failure', level: 'warn', message: '日程查询失败', error_code: 'NATIVE_FAILED' })
      recordDiagnostic({ module: 'academic.schedule', action: 'list_schedule_events_range', phase: 'fallback', level: 'warn', message: '日程查询离线回退至缓存' })
    }
    let rows = getDebugLogs().filter(r => r.action === 'list_schedule_events_range')
    expect(rows.filter(r => r.level === 'error')).toHaveLength(5)
    expect(rows.filter(r => r.level === 'warn' && r.phase === 'failure')).toHaveLength(5)
    expect(rows.filter(r => r.phase === 'fallback')).toHaveLength(5)

    for (let i = 0; i < 4; i++) {
      recordDiagnostic({ module: 'academic.schedule', action: 'list_schedule_events_range', phase: 'success', level: 'info', message: '日程查询成功：' + i + ' 条', data: { item_count: i } })
    }
    rows = getDebugLogs().filter(r => r.action === 'list_schedule_events_range' && r.phase === 'success' && !('suppressed_count' in (r.data as Record<string, unknown> || {})))
    expect(rows.filter(r => r.message !== '日程查询成功：0 条')).toHaveLength(3)

    clearDebugLogs()
    vi.useRealTimers()
    recordDiagnostic({ module: 'academic.schedule', action: 'list_schedule_events_range', phase: 'success', level: 'info', message: '窗口恢复后首条' })
    expect(getDebugLogs().filter(r => r.message === '窗口恢复后首条')).toHaveLength(1)
  })

  it('start 异步慢返回时仍保留同一 trace_id 配对，折叠窗口过后再次记录新周期', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-26T12:00:00Z'))
    stubFetch(async () => new Response('ok'))
    const { initDebugLogger, getDebugLogs, recordDiagnostic, clearDebugLogs } = await loadLogger()
    initDebugLogger()
    clearDebugLogs()
    recordDiagnostic({ module: 'academic.schedule', action: 'list_schedule_events_range', phase: 'start', level: 'debug', trace_id: 'a'.repeat(32), message: '日程查询开始' })
    recordDiagnostic({ module: 'academic.schedule', action: 'list_schedule_events_range', phase: 'start', level: 'debug', trace_id: 'b'.repeat(32), message: '日程查询开始' })
    recordDiagnostic({ module: 'academic.schedule', action: 'list_schedule_events_range', phase: 'success', level: 'info', trace_id: 'b'.repeat(32), message: '日程查询成功：0 条' })
    recordDiagnostic({ module: 'academic.schedule', action: 'list_schedule_events_range', phase: 'success', level: 'info', trace_id: 'a'.repeat(32), message: '日程查询成功：0 条' })
    let rows = getDebugLogs().filter(r => r.action === 'list_schedule_events_range')
    expect(rows.map(r => r.trace_id).sort()).toEqual(['a'.repeat(32), 'a'.repeat(32)].sort())

    vi.advanceTimersByTime(31_000)
    recordDiagnostic({ module: 'academic.schedule', action: 'list_schedule_events_range', phase: 'success', level: 'info', message: '日程查询成功：0 条' })
    rows = getDebugLogs().filter(r => r.action === 'list_schedule_events_range' && r.message === '日程查询成功：0 条')
    expect(rows.length).toBeGreaterThanOrEqual(2)
  })
})
