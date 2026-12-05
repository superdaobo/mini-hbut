/**
 * #1443 GameCenterView & bindGameCenterIdentitySync：身份就绪补刷与切号/登出同步清空单测。
 */
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compileScript, parse } from 'vue/compiler-sfc'
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useAuthStore } from '../../stores/auth'
import { IDENTITY_SESSION_READY_EVENT } from '../identity_silent_session'
import { bindGameCenterIdentitySync } from './identity_sync'

const createMockWindow = () => {
  const listeners = new Map<string, Set<EventListener>>()
  return {
    addEventListener: vi.fn((type: string, cb: EventListener) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(cb)
    }),
    removeEventListener: vi.fn((type: string, cb: EventListener) => {
      listeners.get(type)?.delete(cb)
    }),
    dispatchEvent: vi.fn((event: Event) => {
      for (const cb of listeners.get(event.type) || []) cb(event)
      return true
    }),
    count: (type: string) => listeners.get(type)?.size ?? 0
  }
}

describe('#1443 bindGameCenterIdentitySync 单元测试', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('切号（A→B）、清空（B→空）、extraAccountSources 变化与 hbu-session-logout 均立即同步重置，且就绪事件严格校验学号', () => {
    const bus = createMockWindow()
    setActivePinia(createPinia())
    const authStore = useAuthStore()
    authStore.establishSession({ studentId: '2024001001' })
    authStore.onlineSessionState = 'online'

    const externalSid = ref('2024001001')
    const onAccountReset = vi.fn()
    const onIdentityReady = vi.fn()

    const dispose = bindGameCenterIdentitySync({
      extraAccountSources: [() => externalSid.value],
      onAccountReset,
      onIdentityReady,
      eventTarget: bus
    })

    // 异号就绪事件忽略
    bus.dispatchEvent(new CustomEvent(IDENTITY_SESSION_READY_EVENT, { detail: { studentId: '2024009999' } }))
    expect(onIdentityReady).not.toHaveBeenCalled()

    // 同学号就绪事件触发
    bus.dispatchEvent(new CustomEvent(IDENTITY_SESSION_READY_EVENT, { detail: { studentId: '2024001001' } }))
    expect(onIdentityReady).toHaveBeenCalledTimes(1)

    // 切号 A → B：同步立即触发重置（无需 await nextTick）
    authStore.establishSession({ studentId: '2024002002' })
    expect(onAccountReset).toHaveBeenCalledTimes(1)

    // 外部 props.studentId 同步变化：触发重置
    externalSid.value = '2024002002'
    expect(onAccountReset).toHaveBeenCalledTimes(2)

    // 登出清空（B → ''）与事件：立即同步重置
    authStore.clearSession()
    expect(onAccountReset).toHaveBeenCalledTimes(3)
    bus.dispatchEvent(new CustomEvent('hbu-session-logout', { detail: { manual: true } }))
    expect(onAccountReset).toHaveBeenCalledTimes(4)

    // 登出后任何就绪事件均不再触发刷新
    bus.dispatchEvent(new CustomEvent(IDENTITY_SESSION_READY_EVENT, { detail: { studentId: '2024002002' } }))
    expect(onIdentityReady).toHaveBeenCalledTimes(1)

    dispose()
    expect(bus.count(IDENTITY_SESSION_READY_EVENT)).toBe(0)
    expect(bus.count('hbu-session-logout')).toBe(0)
  })
})

describe('#1443 GameCenterView 切号/登出同步清空与就绪补刷（行为级）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('切号/登出时同步清空 wallet、verifiedBoard、classicBoard、profile，收到匹配就绪事件后自动刷新', async () => {
    const mockWindow = createMockWindow()
    vi.stubGlobal('window', mockWindow)

    const authStore = useAuthStore()
    authStore.establishSession({ studentId: '2024001001' })
    authStore.onlineSessionState = 'online'

    const fetchWalletMock = vi.fn(async () => ({ level: 6, xp_total: 420, coin_balance: 180 }))
    const fetchClassicMock = vi.fn(async () => ({ items: [{ rank: 1, player_name: '张三', score: 100 }] }))
    const fetchVerifiedMock = vi.fn(async () => ({ items: [{ rank: 1, display_name: '张三', score: 100 }] }))
    const fetchMetaMock = vi.fn(async () => ({
      capabilities: {
        leaderboards: true,
        wallet: true,
        daily_tasks: true,
        gomoku_match: false,
        drift_bottle: false,
        verified_reward: false
      }
    }))

    const source = readFileSync(new URL('../../components/GameCenterView.vue', import.meta.url), 'utf8')
    const { descriptor, errors } = parse(source, { filename: 'GameCenterView.vue' })
    expect(errors).toEqual([])
    const compiled = compileScript(descriptor, { id: 'gc-view-1443' })
    const startMarker = '__expose();'
    const endMarker = 'Object.defineProperty(__returned__'
    const body = compiled.content.slice(
      compiled.content.indexOf(startMarker) + startMarker.length,
      compiled.content.indexOf(endMarker)
    )

    const mountedHooks: Array<() => void> = []
    const unmountedHooks: Array<() => void> = []
    const injects: Record<string, unknown> = {
      ref,
      computed,
      reactive,
      watch,
      onMounted: (fn: () => void) => mountedHooks.push(fn),
      onBeforeUnmount: (fn: () => void) => unmountedHooks.push(fn),
      __emit: () => {},
      defineEmits: () => () => {},
      useI18n: () => ({ t: (k: string) => k }),
      useAuthStore: () => authStore,
      bindGameCenterIdentitySync,
      fetchRemoteConfig: vi.fn(async () => ({
        game_platform: {
          enabled: true,
          flags: {
            game_center_enabled: true,
            game_verified_session_enabled: true,
            game_economy_enabled: true,
            game_daily_tasks_enabled: true
          }
        }
      })),
      buildModuleCenterCards: () => [],
      normalizeModuleCenterChannel: (v: string) => v || 'main',
      getLocalModuleState: () => null,
      resolveModuleChannel: async () => 'main',
      DEFAULT_GAME_CENTER_FLAGS: {
        game_center_enabled: false,
        game_verified_session_enabled: false,
        game_economy_enabled: false,
        drift_bottle_enabled: false,
        classic_game_entries_visible: true,
        game_daily_tasks_enabled: false,
        gomoku_competitive_enabled: false,
        verified_reward_enabled: false
      },
      resolveEffectiveGameCenterFlags: () => ({
        game_center_enabled: true,
        game_verified_session_enabled: true,
        game_economy_enabled: true,
        drift_bottle_enabled: false,
        classic_game_entries_visible: true,
        game_daily_tasks_enabled: true,
        gomoku_competitive_enabled: false,
        verified_reward_enabled: false,
        api_base: 'https://game-platform.spec.invalid/api/game-platform/v1',
        allowed_game_origins: []
      }),
      GAME_CENTER_GAME_IDS: ['hbut_2048'],
      requestGameOpen: () => true,
      readCachedPlayerProfile: (sid: string, _ids: unknown, verified: boolean) =>
        verified && sid ? { name: `玩家-${sid}`, className: '软件2401', schoolName: '湖北工业大学' } : { name: '', className: '', schoolName: '' },
      EMPTY_GAME_PLATFORM_CAPABILITIES: {
        leaderboards: false,
        wallet: false,
        daily_tasks: false,
        gomoku_match: false,
        drift_bottle: false,
        verified_reward: false
      },
      fetchClassicLeaderboard: fetchClassicMock,
      fetchGameLeaderboards: fetchVerifiedMock,
      fetchGamePlatformMeta: fetchMetaMock,
      fetchGamePlayerWallet: fetchWalletMock,
      normalizeGamePlatformLeaderboard: (p: unknown) => p,
      normalizeLegacyLeaderboard: (p: unknown) => p,
      consumeGameCenterTab: () => '',
      TPageHeader: {},
      GameCenterHomeTab: {},
      GameCenterGamesTab: {},
      GameCenterRankTab: {},
      GameCenterGlobalRankTab: {},
      GameCenterPointsTab: {},
      GameCenterDriftTab: {},
      GameCenterMeTab: {},
      GameCenterNotice: {}
    }

    const factory = new Function(
      ...Object.keys(injects),
      `return (function(__props){ ${body}\nreturn __returned__ })`
    )
    const props = reactive({ studentId: '2024001001' })
    const state = (factory(...Object.values(injects)) as (p: unknown) => Record<string, { value: unknown }>)(props)

    for (const hook of mountedHooks) hook()
    await nextTick()
    await nextTick()
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 10))

    // 切到 rank / me 写入数据
    ;(state.activeTab as { value: string }).value = 'me'
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(state.wallet.value).toMatchObject({ level: 6, coins: 180 })
    expect(state.classicBoard.value).not.toBeNull()
    expect(state.verifiedBoard.value).not.toBeNull()
    expect(state.profile.value).toMatchObject({ name: '玩家-2024001001' })

    // 登出事件 → 立即同步清空全部跨账号数据与错误态
    mockWindow.dispatchEvent(new CustomEvent('hbu-session-logout', { detail: { manual: true } }))
    expect(state.wallet.value).toBeNull()
    expect(state.classicBoard.value).toBeNull()
    expect(state.verifiedBoard.value).toBeNull()
    expect(state.boardError.value).toBe('')
    expect(state.verifiedError.value).toBe('')
    expect(state.profile.value).toEqual({ name: '', className: '', schoolName: '' })

    // 切号到 B 且身份就绪 → 自动刷新钱包与榜单
    authStore.establishSession({ studentId: '2024002002' })
    authStore.onlineSessionState = 'online'
    props.studentId = '2024002002'
    fetchWalletMock.mockClear()
    fetchWalletMock.mockResolvedValueOnce({ level: 10, xp_total: 900, coin_balance: 500 })
    mockWindow.dispatchEvent(
      new CustomEvent(IDENTITY_SESSION_READY_EVENT, { detail: { studentId: '2024002002' } })
    )
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(fetchWalletMock).toHaveBeenCalledTimes(1)
    expect(state.wallet.value).toMatchObject({ level: 10, coins: 500 })
    expect(state.profile.value).toMatchObject({ name: '玩家-2024002002' })

    for (const hook of unmountedHooks) hook()
    expect(mockWindow.count(IDENTITY_SESSION_READY_EVENT)).toBe(0)
    expect(mockWindow.count('hbu-session-logout')).toBe(0)
  })
})
