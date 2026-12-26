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
})
