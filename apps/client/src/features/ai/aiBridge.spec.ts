import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetBridgeSessionToken } from '../../utils/bridge_auth'
import { createAiBridge, UnconfirmedAiDelivery } from './aiBridge'
import { AI_BRIDGE_PATHS as paths } from './chat-model.js'

const { invoke, demo } = vi.hoisted(() => ({ invoke: vi.fn(), demo: vi.fn() }))
vi.mock('../../platform/native', () => ({
  invokeNative: invoke,
  isTauriRuntime: () => true,
  isNativeHostRuntime: () => true
}))
vi.mock('../../utils/test_account.js', () => ({ isTestAccountSession: demo }))
vi.mock('../../utils/markdown.js', () => ({ renderMarkdown: String }))
vi.mock('../../utils/app_i18n', () => ({ t: String, tf: String }))

const fetchMock = vi.fn<typeof fetch>()
const healthy = () => new Response(null, { status: 200 })
const success = () => Response.json({ success: true, data: {} })
const stale = () => new Response(null, { status: 401, headers: { 'x-hbut-bridge-session': 'rejected' } })
const calls = () => fetchMock.mock.calls.map(([url, options]) => [url, options?.method])
const base = 'http://127.0.0.1:4399'
const authAt = (idx: number) => new Headers(fetchMock.mock.calls[idx][1]?.headers).get('Authorization')

beforeEach(() => {
  vi.stubGlobal('window', { setTimeout, clearTimeout, fetch: vi.fn() })
  vi.stubGlobal('document', { removeEventListener: vi.fn() })
  vi.stubGlobal('fetch', fetchMock)
  resetBridgeSessionToken()
  invoke.mockReset().mockResolvedValue('fixture')
  demo.mockReset().mockReturnValue(false)
  fetchMock.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('account-owned assistant bridge', () => {
  it('shares a bounded HEAD probe and expires the result', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation(async (_, options) => options?.method === 'HEAD' ? healthy() : success())
    const bridge = createAiBridge()
    await Promise.all([bridge.postJson(paths.init, {}), bridge.postJson(paths.sessionHistory, {})])
    await bridge.postJson(paths.sessionMessages, {})
    expect(calls()).toEqual([
      [base + paths.health, 'HEAD'], [base + paths.init, 'POST'],
      [base + paths.sessionHistory, 'POST'], [base + paths.sessionMessages, 'POST']
    ])
    await vi.advanceTimersByTimeAsync(8100)
    await bridge.postJson(paths.sessionHistory, {})
    expect(calls().slice(-2)).toEqual([[base + paths.health, 'HEAD'], [base + paths.sessionHistory, 'POST']])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('uses the alternate loopback only when the first probe failed', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(healthy()).mockResolvedValueOnce(success())
    await createAiBridge().postJson(paths.sessionNew, {})
    expect(calls()).toEqual([
      [base + paths.health, 'HEAD'], ['http://localhost:4399/health', 'HEAD'],
      ['http://localhost:4399' + paths.sessionNew, 'POST']
    ])
  })

  it('rotates a rejected bridge token once for read-only histories', async () => {
    invoke.mockResolvedValueOnce('old').mockResolvedValueOnce('fresh')
    fetchMock.mockResolvedValueOnce(healthy()).mockResolvedValueOnce(stale()).mockResolvedValueOnce(success())
    await createAiBridge().postJson(paths.sessionMessages, {})
    expect(authAt(1)).toBe('Bearer old')
    expect(authAt(2)).toBe('Bearer fresh')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it.each([paths.sessionNew, paths.sessionDelete, paths.chat, paths.upload])(
    'does not replay an interrupted write to %s', async path => {
      fetchMock.mockResolvedValueOnce(healthy()).mockRejectedValueOnce(new TypeError('failed to fetch'))
      await expect(createAiBridge().postJson(path, {})).rejects.toBeInstanceOf(UnconfirmedAiDelivery)
      expect(fetchMock).toHaveBeenCalledTimes(2)
    }
  )

  it.each([200, 503])('does not replay a write with an unreadable response (%i)', async status => {
    fetchMock.mockResolvedValueOnce(healthy()).mockResolvedValueOnce(new Response('not JSON', { status }))
    await expect(createAiBridge().postJson(paths.upload, {})).rejects.toBeInstanceOf(UnconfirmedAiDelivery)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('uses authenticated transport for SSE and disables automatic reconnection', async () => {
    const onmessage = vi.fn()
    const body = new Response('data: done\n\n', { headers: { 'content-type': 'text/event-stream' } })
    fetchMock.mockResolvedValueOnce(healthy()).mockResolvedValueOnce(body).mockRejectedValueOnce(new TypeError('network'))
    const bridge = createAiBridge()
    await bridge.requestStreamOnce({}, { onmessage })
    expect(onmessage).toHaveBeenCalledWith(expect.objectContaining({ data: 'done' }))
    expect(authAt(1)).toBe('Bearer fixture')
    expect(window.fetch).not.toHaveBeenCalled()
    await expect(bridge.requestStreamOnce({}, {})).rejects.toBeInstanceOf(UnconfirmedAiDelivery)
    expect(calls()).toEqual([
      [base + paths.health, 'HEAD'], [base + paths.stream, 'POST'], [base + paths.stream, 'POST']
    ])
  })

  it('aborts work on disposal and never sends a pending payload after the probe', async () => {
    fetchMock.mockImplementation((_, init) => new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')))
    }))
    const bridge = createAiBridge()
    const pending = bridge.postJson(paths.chat, {})
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    bridge.dispose()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls()).toEqual([[base + paths.health, 'HEAD']])
  })

  it('never starts a connection for demo accounts or arbitrary endpoints', async () => {
    const bridge = createAiBridge()
    await expect(bridge.postJson('https://example.org', {})).rejects.toThrow()
    demo.mockReturnValue(true)
    await expect(bridge.postJson(paths.init, {})).rejects.toThrow('ai.error.demoDisabled')
    await expect(bridge.requestStreamOnce({}, {})).rejects.toThrow('ai.error.demoDisabled')
    expect(invoke).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
