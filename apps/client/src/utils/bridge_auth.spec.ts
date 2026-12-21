import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const invokeNativeMock = vi.fn()
const isTauriRuntimeMock = vi.fn()

vi.mock('../platform/native', () => ({
  invokeNative: (...args: unknown[]) => invokeNativeMock(...args),
  isTauriRuntime: () => isTauriRuntimeMock(),
  isNativeHostRuntime: () => isTauriRuntimeMock()
}))

const loadModule = async () => {
  vi.resetModules()
  return import('./bridge_auth')
}

describe('bridge_auth（#1163 T02 令牌注入）', () => {
  beforeEach(() => {
    invokeNativeMock.mockReset()
    isTauriRuntimeMock.mockReset()
  })

  it('非 Tauri 运行时不取令牌、不加头、不调用原生命令', async () => {
    isTauriRuntimeMock.mockReturnValue(false)
    const { getBridgeSessionToken, withBridgeAuthHeaders } = await loadModule()

    expect(await getBridgeSessionToken()).toBeNull()
    expect(await withBridgeAuthHeaders({ 'Content-Type': 'application/json' })).toEqual({
      'Content-Type': 'application/json'
    })
    expect(invokeNativeMock).not.toHaveBeenCalled()
  })

  it('取到令牌后加到 Authorization，且只取一次（进程内缓存）', async () => {
    isTauriRuntimeMock.mockReturnValue(true)
    invokeNativeMock.mockResolvedValue('token-abc')
    const { getBridgeSessionToken, withBridgeAuthHeaders } = await loadModule()

    expect(await getBridgeSessionToken()).toBe('token-abc')
    expect(await withBridgeAuthHeaders({ 'X-A': '1' })).toEqual({
      'X-A': '1',
      Authorization: 'Bearer token-abc'
    })
    expect(invokeNativeMock).toHaveBeenCalledTimes(1)
    expect(invokeNativeMock).toHaveBeenCalledWith('bridge_session_token')
  })

  it('并发调用只触发一次原生命令', async () => {
    isTauriRuntimeMock.mockReturnValue(true)
    let resolveInvoke: (value: string | null) => void = () => {}
    invokeNativeMock.mockImplementation(
      () => new Promise<string | null>((resolve) => {
        resolveInvoke = resolve
      })
    )
    const { getBridgeSessionToken } = await loadModule()

    const first = getBridgeSessionToken()
    const second = getBridgeSessionToken()
    resolveInvoke('token-concurrent')

    expect(await first).toBe('token-concurrent')
    expect(await second).toBe('token-concurrent')
    expect(invokeNativeMock).toHaveBeenCalledTimes(1)
  })

  it('命令失败或返回空值时不抛错、不加头', async () => {
    isTauriRuntimeMock.mockReturnValue(true)
    invokeNativeMock.mockRejectedValue(new Error('仅主窗口'))
    const failed = await loadModule()
    expect(await failed.getBridgeSessionToken()).toBeNull()
    expect(await failed.withBridgeAuthHeaders(undefined)).toEqual({})

    invokeNativeMock.mockReset()
    invokeNativeMock.mockResolvedValue('   ')
    const blank = await loadModule()
    expect(await blank.getBridgeSessionToken()).toBeNull()
  })

  it('bridgeFetch 遇到 401 会清缓存，下次重新取令牌', async () => {
    isTauriRuntimeMock.mockReturnValue(true)
    invokeNativeMock.mockResolvedValueOnce('token-1').mockResolvedValueOnce('token-2')
    const { bridgeFetch, getBridgeSessionToken } = await loadModule()

    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)

    await bridgeFetch('http://127.0.0.1:4399/sync_grades', { method: 'GET' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [, init] = fetchMock.mock.calls[0]
    expect(init.headers.Authorization).toBe('Bearer token-1')

    // 401 已清缓存：下一次调用会重新执行原生命令
    expect(await getBridgeSessionToken()).toBe('token-2')
    vi.unstubAllGlobals()
  })

  it('令牌只驻留内存：不写 storage、不进 URL', async () => {
    isTauriRuntimeMock.mockReturnValue(true)
    invokeNativeMock.mockResolvedValue('token-memory-only')
    const { bridgeFetch } = await loadModule()

    const setItem = vi.fn()
    vi.stubGlobal('localStorage', { setItem, getItem: vi.fn(), removeItem: vi.fn() })
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await bridgeFetch('http://127.0.0.1:4399/health')

    expect(setItem).not.toHaveBeenCalled()
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).not.toContain('token-memory-only')
    expect(JSON.stringify(init.url ?? '')).not.toContain('token-memory-only')
    vi.unstubAllGlobals()
  })
})


describe('local bridge restart recovery', () => {
  const url = 'http://127.0.0.1:4399/health'
  const rejected = () => new Response('{}', { status: 401, headers: { 'x-hbut-bridge-session': 'rejected' } })
  beforeEach(() => {
    invokeNativeMock.mockReset()
    isTauriRuntimeMock.mockReturnValue(true)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('renews once only for a marked rejection and a different token', async () => {
    invokeNativeMock.mockResolvedValueOnce('old').mockResolvedValueOnce('new')
    const { bridgeFetch } = await loadModule()
    const http = vi.fn().mockResolvedValueOnce(rejected()).mockResolvedValueOnce(new Response('ok'))
    vi.stubGlobal('fetch', http)
    const res = await bridgeFetch(url, { headers: new Headers({ authorization: 'discard', other: 'keep' }) })
    expect(res.status).toBe(200)
    expect(http).toHaveBeenCalledTimes(2)
    expect(http.mock.calls[1][1].headers).toEqual({ Authorization: 'Bearer new', other: 'keep' })
  })

  it('never replays ordinary POST, aborted calls, or an unchanged token', async () => {
    invokeNativeMock.mockResolvedValue('same')
    const { bridgeFetch } = await loadModule()
    const http = vi.fn().mockImplementation(async () => rejected())
    vi.stubGlobal('fetch', http)
    await bridgeFetch(url, { method: 'POST', body: '{}' })
    const abort = new AbortController()
    abort.abort()
    await bridgeFetch(url, { signal: abort.signal })
    await bridgeFetch(url)
    expect(http).toHaveBeenCalledTimes(3)
  })

  it('never loops on the second rejection of a read-only query', async () => {
    invokeNativeMock.mockResolvedValueOnce('old').mockResolvedValueOnce('new')
    const { bridgeFetch } = await loadModule()
    const http = vi.fn().mockImplementation(async () => rejected())
    vi.stubGlobal('fetch', http)
    const result = await bridgeFetch(url, { method: 'POST', body: '{}', readOnly: true })
    expect(result.status).toBe(401)
    expect(http).toHaveBeenCalledTimes(2)
    expect(http.mock.calls[1][1]).not.toHaveProperty('readOnly')
  })

  it('releases all waiters when a suspended WebView loses one native reply', async () => {
    const api = await loadModule()
    vi.useFakeTimers()
    try {
      let finish!: (value: string) => void
      invokeNativeMock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
        .mockResolvedValueOnce('fresh')
      const reads = Promise.all([api.getBridgeSessionToken(), api.getBridgeSessionToken()])
      await vi.advanceTimersByTimeAsync(2500)
      expect(await reads).toEqual([null, null])
      expect(await api.getBridgeSessionToken()).toBe('fresh')
      finish('stale')
      expect(await api.getBridgeSessionToken()).toBe('fresh')
      expect(invokeNativeMock).toHaveBeenCalledTimes(2)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('an old credential read cannot refill the cache after reset', async () => {
    let finish!: (value: string) => void
    invokeNativeMock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve })).mockResolvedValueOnce('fresh')
    const api = await loadModule()
    const previous = api.getBridgeSessionToken()
    api.resetBridgeSessionToken()
    const latest = api.getBridgeSessionToken()
    finish('stale')
    expect(await previous).toBeNull()
    expect(await latest).toBe('fresh')
    expect(await api.getBridgeSessionToken()).toBe('fresh')
    expect(invokeNativeMock).toHaveBeenCalledTimes(2)
  })

  it('keeps session headers out of non-bridge destinations', async () => {
    invokeNativeMock.mockResolvedValue('internal')
    const { bridgeFetch } = await loadModule()
    const http = vi.fn().mockResolvedValue(new Response('ok'))
    vi.stubGlobal('fetch', http)
    for (const other of ['https://example.org', 'http://127.0.0.1:4398/a', '/bridge', 'http://localhost.example.org:4399/']) {
      await bridgeFetch(other)
    }
    expect(invokeNativeMock).not.toHaveBeenCalled()
    expect(http.mock.calls.map(([, init]) => init.headers)).toEqual([undefined, undefined, undefined, undefined])
  })
})
