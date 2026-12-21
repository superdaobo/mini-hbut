// src/app/coordinators/NotificationCoordinator.spec.ts
// #759：小组件跨天定时器单测
//
// 覆盖：
// 1. scheduleWidgetCrossDayTimer 按「下一个 00:01（Asia/Shanghai）」调度
// 2. 定时器触发时调用 tryWriteSnapshotFromCache（内部按当下重算 date/weekday/周次）
// 3. 触发后自动重排下一次（每 24h 持续触发）
// 4. stopWidgetCrossDayTimer 清理后不再触发
// 5. 未登录（studentId 为空）不调度

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.mock('../../utils/widget_bridge', () => ({
  tryWriteSnapshotFromCache: vi.fn(async () => {})
}))

vi.mock('../../utils/test_account.js', () => ({
  isTestAccountSession: vi.fn(() => false)
}))

vi.mock('../../platform', () => ({
  platformBridge: {
    addNotificationActionListener: vi.fn(async () => () => {})
  }
}))

const { mockListenNativeEvent } = vi.hoisted(() => ({
  mockListenNativeEvent: vi.fn(async () => () => {})
}))

vi.mock('../../platform/native', () => ({
  isTauriRuntime: vi.fn(() => false),
  listenNativeEvent: mockListenNativeEvent
}))

vi.mock('../../platform/deep_link', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../platform/deep_link')>()
  return {
    ...actual,
    installMiniHbutDeepLinkListeners: vi.fn()
  }
})

vi.mock('../../navigation/app_navigation', () => ({
  normalizeViewName: (view: unknown) => String(view || '')
}))

vi.mock('../../features/school_login/schoolLoginStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../features/school_login/schoolLoginStore')>()
  return {
    ...actual,
    openSchoolLogin: vi.fn(async () => {})
  }
})

vi.mock('../../features/school_login/overlayHost', () => ({
  ensureSchoolLoginOverlayMounted: vi.fn()
}))

import { createNotificationCoordinator, msUntilNextDayCrossover } from './NotificationCoordinator'
import { isTauriRuntime, listenNativeEvent } from '../../platform/native'
import { isTestAccountSession } from '../../utils/test_account.js'
import { tryWriteSnapshotFromCache } from '../../utils/widget_bridge'
import { installMiniHbutDeepLinkListeners } from '../../platform/deep_link'
import { APP_CENTER_SCHOOL_LOGIN_EVENT } from '../../features/appCenter/appCenterController'
import { openSchoolLogin } from '../../features/school_login/schoolLoginStore'
import { ensureSchoolLoginOverlayMounted } from '../../features/school_login/overlayHost'

const mockTryWrite = vi.mocked(tryWriteSnapshotFromCache)

const SID = '2510231106'

const makeRuntime = (studentId: string) => {
  const state = {
    studentId: ref(studentId),
    currentView: ref('home'),
    widgetDeeplinkDate: ref(''),
    widgetDeeplinkPeriod: ref(0),
    mutable: {
      appBootstrapped: true,
      widgetCrossDayTimer: null as number | null,
      removeNotificationActionListener: null as (() => void) | null
    }
  }
  const runtime = {
    state,
    navigation: { goToView: vi.fn() },
    identity: { submitIntent: vi.fn(), submitConfirmIntent: vi.fn() }
  } as unknown as Parameters<typeof createNotificationCoordinator>[0]
  const coordinator = createNotificationCoordinator(runtime)
  return { state, coordinator, runtime }
}

beforeEach(() => {
  mockTryWrite.mockClear()
  vi.useFakeTimers()
  // node 环境无 window：与 globalThis 共享（fake timers 替换的是 globalThis 上的定时器）
  vi.stubGlobal('window', globalThis)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('小组件课表定位', () => {
  it('仅在进入课表后应用日期，不把被拦截的导航带到下一次打开', () => {
    const { coordinator, state, runtime } = makeRuntime(SID)
    const target = { date: '2026-12-15', period: '3', source: 'widget' }
    coordinator.handleWidgetDeeplinkPayload({ ...target, date: '2026-02-30' })
    coordinator.handleWidgetDeeplinkPayload({ ...target, source: 'other' })
    expect(runtime.navigation.goToView).not.toHaveBeenCalled()
    coordinator.handleWidgetDeeplinkPayload(target)
    expect(runtime.navigation.goToView).toHaveBeenCalledWith('schedule', { push: true })
    expect(state.widgetDeeplinkDate.value).toBe('')
    state.currentView.value = 'schedule'
    coordinator.handleWidgetDeeplinkPayload(target)
    expect(state.widgetDeeplinkDate.value).toBe('2026-12-15')
    expect(state.widgetDeeplinkPeriod.value).toBe(3)
    coordinator.handleWidgetDeeplinkPayload({ ...target, period: -1 })
    expect(state.widgetDeeplinkPeriod.value).toBe(0)
  })

  it('放行系统代理提醒来源（source=reminder）的无 date 课表与电费深链，同时继续拦截未知来源', () => {
    const { coordinator, state, runtime } = makeRuntime(SID)
    vi.mocked(installMiniHbutDeepLinkListeners).mockClear()
    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      setInterval,
      clearInterval,
      setTimeout
    })

    coordinator.installWidgetDeeplinkListeners()
    const dispatch = vi.mocked(installMiniHbutDeepLinkListeners).mock.calls[0][0]

    // 代理提醒 minihbut://schedule?source=reminder（无 date）直达课表视图
    dispatch({ kind: 'widget-schedule', date: '', period: 0, source: 'reminder' }, 'warm')
    expect(runtime.navigation.goToView).toHaveBeenCalledWith('schedule', { push: true })
    expect(state.widgetDeeplinkDate.value).toBe('')

    // 低电提醒 minihbut://electricity?source=reminder 直达电费视图
    dispatch({ kind: 'navigate', view: 'electricity', source: 'reminder' }, 'warm')
    expect(runtime.navigation.goToView).toHaveBeenCalledWith('electricity', { push: true })

    // 未知来源继续拦截
    dispatch({ kind: 'widget-schedule', date: '', period: 0, source: 'evil' }, 'warm')
    dispatch({ kind: 'navigate', view: 'electricity', source: 'evil' }, 'warm')
    expect(runtime.navigation.goToView).toHaveBeenCalledTimes(2)
  })
})

describe('#759 小组件跨天定时器', () => {
  it('按「下一个 00:01（Asia/Shanghai）」的剩余毫秒数调度', () => {
    const { coordinator } = makeRuntime(SID)
    coordinator.scheduleWidgetCrossDayTimer()
    const crossover = msUntilNextDayCrossover()
    expect(crossover).toBeGreaterThan(60 * 1000)
    expect(crossover).toBeLessThanOrEqual((24 * 3600 + 60) * 1000)
    // 定时器在 crossover 前不应触发
    vi.advanceTimersByTime(crossover - 1000)
    expect(mockTryWrite).not.toHaveBeenCalled()
  })

  it('触发时调用 tryWriteSnapshotFromCache 并自动重排下一次', () => {
    const { coordinator } = makeRuntime(SID)
    coordinator.scheduleWidgetCrossDayTimer()

    const firstDelay = msUntilNextDayCrossover()
    vi.advanceTimersByTime(firstDelay)
    expect(mockTryWrite).toHaveBeenCalledTimes(1)
    expect(mockTryWrite).toHaveBeenCalledWith(SID)

    // 重排后的 delay = 到下一个 00:01（推进后恰好处于 00:01:00 → 24h）
    vi.advanceTimersByTime(24 * 3600 * 1000 - 1000)
    expect(mockTryWrite).toHaveBeenCalledTimes(1) // 未到点不触发
    vi.advanceTimersByTime(1000)
    expect(mockTryWrite).toHaveBeenCalledTimes(2)
  })

  it('stopWidgetCrossDayTimer 清理后不再触发', () => {
    const { coordinator } = makeRuntime(SID)
    coordinator.scheduleWidgetCrossDayTimer()
    coordinator.stopWidgetCrossDayTimer()

    vi.advanceTimersByTime((24 * 3600 + 60) * 1000)
    expect(mockTryWrite).not.toHaveBeenCalled()
  })

  it('studentId 为空时不调度', () => {
    const { coordinator } = makeRuntime('')
    coordinator.scheduleWidgetCrossDayTimer()
    vi.advanceTimersByTime((24 * 3600 + 60) * 1000)
    expect(mockTryWrite).not.toHaveBeenCalled()
  })
})

describe('Android 后台通知冷、热启动', () => {
  beforeEach(() => {
    vi.mocked(installMiniHbutDeepLinkListeners).mockClear()
    vi.stubGlobal('window', { addEventListener: vi.fn(), setInterval, clearInterval, setTimeout })
  })
  afterEach(() => {
    vi.mocked(installMiniHbutDeepLinkListeners).mockClear()
    vi.mocked(isTestAccountSession).mockReturnValue(false)
  })
  it('冷启动等待用户恢复完成，热启动不重复入栈', () => {
    const { coordinator, state, runtime } = makeRuntime('')
    state.mutable.appBootstrapped = false
    coordinator.installWidgetDeeplinkListeners()
    const dispatch = vi.mocked(installMiniHbutDeepLinkListeners).mock.calls[0][0]
    dispatch({ kind: 'notification', view: 'exams' }, 'cold-start')
    vi.advanceTimersByTime(300)
    expect(runtime.navigation.goToView).not.toHaveBeenCalled()
    state.studentId.value = SID
    state.mutable.appBootstrapped = true
    vi.advanceTimersByTime(100)
    expect(runtime.navigation.goToView).toHaveBeenCalledWith('exams', { push: true })
    state.currentView.value = 'exams'
    dispatch({ kind: 'notification', view: 'exams' }, 'warm')
    expect(runtime.navigation.goToView).toHaveBeenCalledTimes(1)
  })
  it('退出后或演示会话忽略之前的系统通知', () => {
    const { coordinator, state, runtime } = makeRuntime('')
    coordinator.installWidgetDeeplinkListeners()
    const dispatch = vi.mocked(installMiniHbutDeepLinkListeners).mock.calls[0][0]
    dispatch({ kind: 'notification', view: 'school_inbox' }, 'warm')
    state.studentId.value = SID
    vi.mocked(isTestAccountSession).mockReturnValue(true)
    dispatch({ kind: 'notification', view: 'grades' }, 'warm')
    expect(runtime.navigation.goToView).not.toHaveBeenCalled()
  })
})

// ─── 【检查 5】G7：identity-confirm 深链不再被丢弃 ────────────────────────────

describe('【检查 5】G7 identity-confirm 深链分发', () => {
  beforeEach(() => {
    // node 环境无 window：installWidgetDeeplinkListeners 只用 addEventListener，给最小桩
    vi.stubGlobal('window', { addEventListener: vi.fn() })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('identity-confirm 不再被丢弃：交给 identity.submitConfirmIntent（identity 与 identity-callback 行为不变）', () => {
    const mockInstall = vi.mocked(installMiniHbutDeepLinkListeners)
    const { coordinator, runtime } = makeRuntime(SID)
    coordinator.installWidgetDeeplinkListeners()
    expect(mockInstall).toHaveBeenCalledTimes(1)
    const handler = mockInstall.mock.calls[0][0]

    // G7 修复目标：confirm 深链（auth /authorize 输出形态）被接收，不再静默丢弃
    const requestId = '0123456789abcdef0123456789abcdef'
    const nonce = 'Ab0-_.1234567890'
    handler({ kind: 'identity-confirm', requestId, nonce }, 'warm')
    expect(runtime.identity.submitConfirmIntent).toHaveBeenCalledTimes(1)
    expect(runtime.identity.submitConfirmIntent).toHaveBeenCalledWith(
      expect.objectContaining({ requestId, nonce }),
      'warm'
    )
    // 回归：#619 identity 深链仍走 submitIntent（三字段 + delivery 透传）
    handler({ kind: 'identity', requestId: 'ar_0123456789abcdef', handoff: 'A'.repeat(32) }, 'warm')
    expect(runtime.identity.submitIntent).toHaveBeenCalledTimes(1)
    // 回归：P2-4 identity-callback 仍不交给 submitIntent / submitConfirmIntent
    handler({ kind: 'identity-callback', code: 'a'.repeat(16), state: 'b'.repeat(16) }, 'warm')
    expect(runtime.identity.submitIntent).toHaveBeenCalledTimes(1)
    expect(runtime.identity.submitConfirmIntent).toHaveBeenCalledTimes(1)
  })
})


// ─── goal-20：school-login 深链交给独立的确认弹窗 ───────────────────────────────

describe('goal-20 school-login 深链分发', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), setInterval: vi.fn(), clearInterval: vi.fn(), setTimeout: vi.fn() })
    vi.mocked(installMiniHbutDeepLinkListeners).mockClear()
    vi.mocked(openSchoolLogin).mockClear()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('school-login 只交给 openSchoolLogin，不进入 identity 授权', () => {
    const { coordinator, runtime } = makeRuntime(SID)
    coordinator.installWidgetDeeplinkListeners()
    const handler = vi.mocked(installMiniHbutDeepLinkListeners).mock.calls[0][0]
    const requestId = 'slr_' + 'A'.repeat(22)
    const code = 'B'.repeat(22)
    handler({ kind: 'school-login', requestId, code }, 'cold-start')
    expect(openSchoolLogin).toHaveBeenCalledTimes(1)
    expect(openSchoolLogin).toHaveBeenCalledWith({ requestId, code })
    expect(ensureSchoolLoginOverlayMounted).toHaveBeenCalled() // 弹窗按需挂载（不改 App.vue）
    expect(runtime.identity.submitIntent).not.toHaveBeenCalled()
    expect(runtime.identity.submitConfirmIntent).not.toHaveBeenCalled()
  })
})

// ─── #1410：全局常驻监听应用中心独立窗口 school-login 请求，切离页面不丢单 ────────

describe('#1410 全局监听 app-center://school-login-request', () => {
  const REQUEST_ID = 'slr_' + 'A'.repeat(22)
  const CODE = 'B'.repeat(22)
  const LOGIN_URL = `minihbut://school-login?request_id=${REQUEST_ID}&code=${CODE}`

  beforeEach(() => {
    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      setInterval: vi.fn(),
      clearInterval: vi.fn(),
      setTimeout: vi.fn()
    })
    vi.mocked(isTauriRuntime).mockReturnValue(true)
    vi.mocked(listenNativeEvent).mockReset()
    vi.mocked(openSchoolLogin).mockClear()
    vi.mocked(ensureSchoolLoginOverlayMounted).mockClear()
  })

  afterEach(() => {
    vi.mocked(isTauriRuntime).mockReturnValue(false)
    vi.unstubAllGlobals()
  })

  it('主窗口停留在 home 或 schedule 等非应用中心视图时仍稳定接收授权事件，且重复安装保持幂等', async () => {
    let capturedListener: ((event: { payload: unknown }) => void) | null = null
    vi.mocked(listenNativeEvent).mockImplementation((async (eventName, cb) => {
      if (eventName === APP_CENTER_SCHOOL_LOGIN_EVENT) {
        capturedListener = cb as (event: { payload: unknown }) => void
      }
      return () => {}
    }) as typeof listenNativeEvent)

    const { coordinator, state } = makeRuntime(SID)
    state.currentView.value = 'home'

    coordinator.installWidgetDeeplinkListeners()
    coordinator.installWidgetDeeplinkListeners() // 幂等守卫：只注册一次
    await vi.dynamicImportSettled()

    expect(listenNativeEvent).toHaveBeenCalledTimes(1)
    expect(listenNativeEvent).toHaveBeenCalledWith(
      APP_CENTER_SCHOOL_LOGIN_EVENT,
      expect.any(Function)
    )
    expect(capturedListener).not.toBeNull()

    // 在 home 视图收到事件
    capturedListener!({ payload: { appId: 'forum', url: LOGIN_URL } })
    expect(ensureSchoolLoginOverlayMounted).toHaveBeenCalledTimes(1)
    expect(openSchoolLogin).toHaveBeenCalledTimes(1)
    expect(openSchoolLogin).toHaveBeenLastCalledWith(
      { requestId: REQUEST_ID, code: CODE },
      { source: 'app-center', appId: 'forum', studentId: SID }
    )

    // 切换到 schedule 视图且账号更新后再次收到事件：实时读取最新 studentId，零丢单
    state.currentView.value = 'schedule'
    state.studentId.value = '2025999999'
    const nextReqId = 'slr_' + 'C'.repeat(22)
    capturedListener!({
      payload: {
        appId: 'wiki',
        url: `minihbut://school-login?request_id=${nextReqId}&code=${CODE}`
      }
    })
    expect(openSchoolLogin).toHaveBeenCalledTimes(2)
    expect(openSchoolLogin).toHaveBeenLastCalledWith(
      { requestId: nextReqId, code: CODE },
      { source: 'app-center', appId: 'wiki', studentId: '2025999999' }
    )

    // 畸形事件静默忽略
    capturedListener!({ payload: { appId: 'forum', url: 'https://evil.example/phish' } })
    expect(openSchoolLogin).toHaveBeenCalledTimes(2)
  })
})
