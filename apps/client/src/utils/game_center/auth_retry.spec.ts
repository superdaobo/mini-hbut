/**
 * #1443 受保护游戏平台接口：静默建号等待 + 401 单飞刷新重试 + 切号隔离回归单测。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearIdentityAccessToken,
  getIdentityAccessToken,
  setIdentityAccessTokenProvider
} from '../identity_access_token'
import {
  resetSilentIdentityBootstrapState,
  triggerSilentIdentityBootstrap
} from '../identity_silent_session'
import {
  fetchGameLaunchTicket,
  fetchGamePlayerProfile,
  fetchGamePlayerWallet,
  fetchGlobalXpLeaderboard,
  fetchPointsDailyTasks,
  fetchPointsWallet
} from './api'

const HTTPS_BASE = 'https://game-platform.spec.invalid/api/game-platform/v1'

const jsonResponse = (payload: unknown, status = 200): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload
  }) as unknown as Response

const unauthorizedResponse = (): Response =>
  jsonResponse(
    {
      ok: false,
      error: { code: 'AUTH_REQUIRED', message: '令牌已过期', retryable: false, request_id: 'req-401' }
    },
    401
  )

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  clearIdentityAccessToken()
  setIdentityAccessTokenProvider(null)
  resetSilentIdentityBootstrapState()
})

afterEach(() => {
  clearIdentityAccessToken()
  setIdentityAccessTokenProvider(null)
  resetSilentIdentityBootstrapState()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('#1443 受保护接口静默建号等待与 401 单飞刷新重试', () => {
  it('初始无 AT 但后台静默建号在途：自动等待建号完成后拿到新令牌并发起请求', async () => {
    let issuedToken: string | null = null
    let resolveBootstrap!: (value: unknown) => void
    const bootstrapPromise = new Promise<unknown>((resolve) => {
      resolveBootstrap = resolve
    })

    setIdentityAccessTokenProvider({
      getAccessToken: vi.fn(async () => issuedToken),
      refreshAccessToken: vi.fn(async () => issuedToken)
    })

    // 启动后台静默建号任务（尚未完成）
    const bootstrapTask = triggerSilentIdentityBootstrap('2024001234', 'login', {
      isTauri: () => true,
      isTestAccount: () => false,
      invoke: async () => bootstrapPromise,
      warmAccessToken: async () => issuedToken,
      dispatchEvent: () => {}
    })

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ ok: true, xp_total: 150, level: 3, coin_balance: 66 })
    )

    // 静默建号未完成瞬间发起钱包读取：应当等待建号而不是立即抛 LOCAL_AUTH_MISSING
    const walletPromise = fetchPointsWallet({ apiBase: HTTPS_BASE })

    // 模拟后台静默建号完成并签发新 AT
    issuedToken = 'fresh-bootstrapped-at'
    resolveBootstrap({ ok: true, status: 'issued', student_id: '2024001234' })
    await bootstrapTask

    const wallet = await walletPromise
    expect(wallet.level).toBe(3)
    expect(wallet.coinBalance).toBe(66)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const headers = (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer fresh-bootstrapped-at')
  })

  it('points（钱包/任务）与 api（ticket/profile/wallet）并发 401 只触发 1 次单飞强制刷新并自动重试成功', async () => {
    let currentToken = 'expired-at-1'
    let refreshCalls = 0
    const refreshAccessToken = vi.fn(async () => {
      refreshCalls += 1
      await new Promise((resolve) => setTimeout(resolve, 15))
      currentToken = 'refreshed-at-2'
      return currentToken
    })

    setIdentityAccessTokenProvider({
      getAccessToken: vi.fn(async () => currentToken),
      refreshAccessToken
    })

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const headers = (init?.headers || {}) as Record<string, string>
      if (headers.Authorization === 'Bearer expired-at-1') {
        return unauthorizedResponse()
      }
      if (url.endsWith('/tickets')) {
        return jsonResponse({ ok: true, ticket: 'tk-retry-ok', expires_at: '2026-12-31T00:00:00Z' })
      }
      if (url.endsWith('/me/profile')) {
        return jsonResponse({ ok: true, display_name: '湖工玩家' })
      }
      if (url.endsWith('/me/daily-tasks')) {
        return jsonResponse({ ok: true, date: '2026-12-05', tasks: [] })
      }
      if (url.includes('/leaderboards')) {
        return jsonResponse({ ok: true, board: 'global_xp', items: [], me: { rank: 5, player_ref: 'me', display_name: '我', xp_total: 100, level: 2 } })
      }
      return jsonResponse({ ok: true, xp_total: 200, level: 4, coin_balance: 88 })
    })

    const [wallet, tasks, ticketRes, profile, rawWallet, globalRank] = await Promise.all([
      fetchPointsWallet({ apiBase: HTTPS_BASE }),
      fetchPointsDailyTasks({ apiBase: HTTPS_BASE }),
      fetchGameLaunchTicket({ gameId: 'hbut_2048', apiBase: HTTPS_BASE, idempotencyKey: 'idem-same-key-0001' }),
      fetchGamePlayerProfile(HTTPS_BASE),
      fetchGamePlayerWallet(HTTPS_BASE),
      fetchGlobalXpLeaderboard({ apiBase: HTTPS_BASE })
    ])

    // 6 个并发受保护请求同时遭遇 401，单飞机制保证 provider.refreshAccessToken 只触发 1 次！
    expect(refreshCalls).toBe(1)
    expect(refreshAccessToken).toHaveBeenCalledTimes(1)
    expect(wallet.coinBalance).toBe(88)
    expect(tasks.date).toBe('2026-12-05')
    expect(ticketRes.ticket).toBe('tk-retry-ok')
    expect(profile.display_name).toBe('湖工玩家')
    expect(rawWallet.coin_balance).toBe(88)
    expect(globalRank.me?.rank).toBe(5)

    // 验证 /tickets 两次调用复用了同一个 Idempotency-Key
    const ticketCalls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/tickets'))
    expect(ticketCalls).toHaveLength(2)
    expect(((ticketCalls[0][1] as RequestInit).headers as Record<string, string>)['Idempotency-Key']).toBe('idem-same-key-0001')
    expect(((ticketCalls[1][1] as RequestInit).headers as Record<string, string>)['Idempotency-Key']).toBe('idem-same-key-0001')
  })

  it('401 刷新重试后依然 401：不再无限重试，直接抛出 401 错误', async () => {
    const refreshAccessToken = vi.fn(async () => 'still-rejected-at')
    setIdentityAccessTokenProvider({
      getAccessToken: vi.fn(async () => 'expired-at'),
      refreshAccessToken
    })

    fetchMock.mockResolvedValue(unauthorizedResponse())

    await expect(fetchPointsWallet({ apiBase: HTTPS_BASE })).rejects.toMatchObject({
      code: 'AUTH_REQUIRED',
      httpStatus: 401
    })
    expect(refreshAccessToken).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    // Launch Ticket 同样只重试一次并返回错误对象
    fetchMock.mockClear()
    refreshAccessToken.mockClear()
    const ticket = await fetchGameLaunchTicket({ gameId: 'hbut_2048', apiBase: HTTPS_BASE })
    expect(ticket.ticket).toBe('')
    expect(ticket.error?.httpStatus).toBe(401)
    expect(refreshAccessToken).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('401 时刷新返回 null：不发起第二次请求，且总榜绝不静默降级为匿名', async () => {
    const refreshAccessToken = vi.fn(async () => null)
    setIdentityAccessTokenProvider({
      getAccessToken: vi.fn(async () => 'expired-at'),
      refreshAccessToken
    })

    fetchMock.mockResolvedValue(unauthorizedResponse())

    await expect(fetchGlobalXpLeaderboard({ apiBase: HTTPS_BASE })).rejects.toMatchObject({
      code: 'AUTH_REQUIRED',
      httpStatus: 401
    })
    expect(refreshAccessToken).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('切号清理内存令牌后：旧的在途 401 刷新结果不会写回新会话', async () => {
    let resolveOldRefresh!: (value: string | null) => void
    const oldRefreshPromise = new Promise<string | null>((resolve) => {
      resolveOldRefresh = resolve
    })
    setIdentityAccessTokenProvider({
      getAccessToken: vi.fn(async () => 'old-account-at'),
      refreshAccessToken: vi.fn(() => oldRefreshPromise)
    })

    // 触发旧账号的强制刷新
    const refreshing = getIdentityAccessToken(true)
    // 刷新在途期间切号并清掉令牌，换上新账号 provider
    clearIdentityAccessToken()
    setIdentityAccessTokenProvider({
      getAccessToken: vi.fn(async () => 'new-account-at'),
      refreshAccessToken: vi.fn(async () => 'new-account-at')
    })

    // 旧刷新迟到落地
    resolveOldRefresh('stale-refreshed-old-at')
    await refreshing

    // 新会话读到的必须是新账号的 AT，绝不被旧刷新覆盖
    expect(await getIdentityAccessToken()).toBe('new-account-at')
  })
})
