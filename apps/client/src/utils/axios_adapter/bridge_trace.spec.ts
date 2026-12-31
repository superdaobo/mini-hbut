import { afterEach, describe, expect, it, vi } from 'vitest'

describe('非 Tauri 学业 bridge 请求的 trace 贯通', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('bridgePost 在传入 traceId 时附带 X-Trace-Id 请求头，并保持 JSON body', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    }))
    vi.stubGlobal('window', globalThis)
    vi.stubGlobal('fetch', fetchMock)
    const { bridgePost } = await import('./bridge')
    await bridgePost('/sync_grades', { current_only: false }, 'abcdef12abcdef12abcdef12abcdef12')
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    const headers = init.headers as Record<string, string>
    expect(headers['X-Trace-Id']).toBe('abcdef12abcdef12abcdef12abcdef12')
    expect(headers['Content-Type']).toBe('application/json')
  })

  it('post.ts 的学业 bridge 分支把同一次操作的 trace_id 传到请求头并记录前端业务日志', async () => {
    const windowStub = new EventTarget() as EventTarget & { setInterval: typeof setInterval; clearInterval: typeof clearInterval }
    windowStub.setInterval = globalThis.setInterval.bind(globalThis)
    windowStub.clearInterval = globalThis.clearInterval.bind(globalThis)
    vi.stubGlobal('window', windowStub)
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      success: true,
      data: [{ id: 'c1', name: '高数' }]
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    const { post } = await import('./post')
    const res = await post('/v2/quick_fetch', {}) as { success: boolean }
    // post.ts 返回 Axios 风格响应；unwrapBridge 取出内层 data 数组后由 mockResponse 包在 .data 中。
    expect(Array.isArray((res as unknown as { data: unknown }).data)).toBe(true)
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    const trace = (init.headers as Record<string, string>)['X-Trace-Id']
    expect(trace).toMatch(/^[0-9a-f]{32}$/)
    const { getDebugLogs } = await import('../debug_logger')
    const rows = getDebugLogs(50).filter(r => r.trace_id === trace && r.module === 'academic.grades')
    expect(rows.map(r => r.phase)).toContain('start')
    expect(rows.map(r => r.phase)).toContain('success')
  })

  it('post.ts 的排名与学籍 bridge 分支透传 X-Trace-Id 并记录同一 trace 的业务 start/success', async () => {
    const windowStub = new EventTarget() as EventTarget & { setInterval: typeof setInterval; clearInterval: typeof clearInterval }
    windowStub.setInterval = globalThis.setInterval.bind(globalThis)
    windowStub.clearInterval = globalThis.clearInterval.bind(globalThis)
    vi.stubGlobal('window', windowStub)
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      success: true,
      data: { rank: 12 }
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    const { post } = await import('./post')
    const { getDebugLogs, clearDebugLogs } = await import('../debug_logger')
    clearDebugLogs()

    await post('/v2/ranking', { student_id: '2021001', semester: '2026-2027-1' })
    await post('/v2/student_info', {})

    const rankTrace = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>
    const rankTraceId = rankTrace['X-Trace-Id']
    expect(rankTraceId).toMatch(/^[0-9a-f]{32}$/)
    expect(getDebugLogs(50).filter(r => r.trace_id === rankTraceId && r.module === 'academic.ranking').map(r => r.phase)).toEqual(['start', 'success'])

    const infoHeaders = (fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].headers as Record<string, string>
    const infoTraceId = infoHeaders['X-Trace-Id']
    expect(infoTraceId).toMatch(/^[0-9a-f]{32}$/)
    expect(infoTraceId).not.toBe(rankTraceId)
    expect(getDebugLogs(50).filter(r => r.trace_id === infoTraceId).map(r => r.phase)).toEqual(['start', 'success'])
  })

  it('Tauri 路径下学业请求只由 invokeNative 记录一层观察事件并透传 traceId', async () => {
    const windowStub = new EventTarget() as EventTarget & {
      location: { protocol: string; host: string }
      __TAURI_INTERNALS__: { invoke: ReturnType<typeof vi.fn> }
      setInterval: typeof setInterval
      clearInterval: typeof clearInterval
    }
    windowStub.location = { protocol: 'tauri:', host: 'tauri.localhost' }
    windowStub.__TAURI_INTERNALS__ = { invoke: vi.fn(async () => ({ success: true, data: [{ id: 'c1' }] })) }
    windowStub.setInterval = globalThis.setInterval.bind(globalThis)
    windowStub.clearInterval = globalThis.clearInterval.bind(globalThis)
    vi.stubGlobal('window', windowStub)
    const { post } = await import('./post')
    const { getDebugLogs, clearDebugLogs } = await import('../debug_logger')
    clearDebugLogs()
    windowStub.__TAURI_INTERNALS__.invoke.mockClear()

    await post('/v2/ranking', { student_id: '2021001', semester: '2026-2027-1' })
    await post('/v2/quick_fetch', {})
    await post('/v2/exams', { semester: '2026-2027-1' })

    const logs = getDebugLogs(50).filter(l => l.module.startsWith('academic.'))
    expect(logs.map(l => [l.module, l.phase])).toEqual([
      ['academic.ranking', 'start'], ['academic.ranking', 'success'],
      ['academic.grades', 'start'], ['academic.grades', 'success'],
      ['academic.exams', 'start'], ['academic.exams', 'success']
    ])
    for (let i = 0; i < logs.length; i += 2) {
      expect(logs[i].trace_id).toBe(logs[i + 1].trace_id)
    }
    const calls = windowStub.__TAURI_INTERNALS__.invoke.mock.calls as unknown as [string, Record<string, unknown>][]
    const businessCalls = calls.filter(c => ['fetch_ranking', 'sync_grades', 'fetch_exams'].includes(c[0]))
    expect(businessCalls.map(c => c[0])).toEqual(['fetch_ranking', 'sync_grades', 'fetch_exams'])
    expect(businessCalls[0][1].traceId).toBe(logs[0].trace_id)
    expect(businessCalls[1][1].traceId).toBe(logs[2].trace_id)
    expect(businessCalls[2][1].traceId).toBe(logs[4].trace_id)
  })
})
