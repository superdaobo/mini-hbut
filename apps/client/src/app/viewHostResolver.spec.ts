import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { AppHandlers, AppRuntime } from './contracts/runtime'
import {
  KEEP_ALIVE_VIEW_NAMES,
  buildViewCacheKey,
  resolveActiveViewDescriptor,
  type AppViewState
} from './viewHostResolver'
import { VIEW_COMPONENTS } from './viewRegistry'

const createMockContext = (overrides: {
  currentView?: string
  studentId?: string
  isLoggedIn?: boolean
  isTeacher?: boolean
  isConfigAdmin?: boolean
  viewRenderNonce?: number
} = {}) => {
  const state = {
    currentView: ref(overrides.currentView ?? 'home'),
    studentId: ref(overrides.studentId ?? '20240001'),
    userUuid: ref('uuid-1'),
    isLoggedIn: ref(overrides.isLoggedIn ?? true),
    isTeacher: ref(overrides.isTeacher ?? false),
    isConfigAdmin: ref(overrides.isConfigAdmin ?? false),
    viewRenderNonce: ref(overrides.viewRenderNonce ?? 0),
    jwxtMaintenanceMode: ref(false),
    jwxtMaintenanceHint: ref(''),
    jwxtMaintenanceDetail: ref(''),
    jwxtRecoveryPhase: ref('idle'),
    jwxtLastCheckTime: ref(''),
    announcementData: ref({ ticker: [], pinned: [], confirm: [], list: [] }),
    widgetDeeplinkDate: ref('2026-12-04'),
    widgetDeeplinkPeriod: ref(3),
    loginMode: ref('student'),
    configAdminIds: ref(['20240001']),
    moduleHostSession: ref({ module_id: 'demo' }),
    gradeData: ref([]),
    gradesOffline: ref(false),
    gradesSyncTime: ref(''),
    isLoading: ref(false),
    aiModelOptions: ref([])
  } as unknown as AppViewState

  const handlers = {
    handleNavigate: vi.fn(),
    handleLogout: vi.fn(),
    handleRequireLogin: vi.fn(),
    handleRetrySessionRecovery: vi.fn(),
    handleLoginSuccess: vi.fn(),
    handleSwitchLoginMode: vi.fn(),
    handleAccountSwitch: vi.fn(),
    handleCheckUpdate: vi.fn(),
    handleOpenOfficial: vi.fn(),
    handleOpenFeedback: vi.fn(),
    handleOpenConfig: vi.fn(),
    handleOpenSettings: vi.fn(),
    handleBackToDashboard: vi.fn(),
    handleBackToMe: vi.fn(),
    handleBackToMoreCenter: vi.fn(),
    handleBackFromAppCenter: vi.fn(),
    handleBackFromPlayground: vi.fn(),
    handleRefreshGrades: vi.fn(),
    openWorkspaceLayoutEditor: vi.fn()
  } as unknown as AppHandlers

  const runtime = { identity: { kind: 'mock-identity' } } as unknown as AppRuntime
  const onDashboardAnnouncementOpen = vi.fn()

  return { state, handlers, runtime, onDashboardAnnouncementOpen }
}

describe('viewHostResolver (#1445)', () => {
  it('高频主 Tab（home/schedule/notifications/me）标记可 KeepAlive 且 key 绑定账号与 nonce', () => {
    expect(KEEP_ALIVE_VIEW_NAMES).toEqual(['Dashboard', 'ScheduleView', 'NotificationView', 'MeView'])

    const home = resolveActiveViewDescriptor(createMockContext({ currentView: 'home', studentId: '1001', viewRenderNonce: 2 }))
    expect(home?.component).toBe(VIEW_COMPONENTS.home)
    expect(home?.cacheable).toBe(true)
    expect(home?.key).toBe('home:1001:1:2')

    const switchedKey = buildViewCacheKey('home', '1002', true, 2, true)
    const loggedOutKey = buildViewCacheKey('home', '', false, 2, true)
    expect(switchedKey).not.toBe(home?.key)
    expect(loggedOutKey).not.toBe(home?.key)
  })

  it('教师身份进入 notifications 路由到 teachernotifications 且不进入学生通知缓存', () => {
    const teacher = resolveActiveViewDescriptor(
      createMockContext({ currentView: 'notifications', isTeacher: true })
    )
    expect(teacher?.component).toBe(VIEW_COMPONENTS.teachernotifications)
    expect(teacher?.cacheable).toBe(false)

    const student = resolveActiveViewDescriptor(
      createMockContext({ currentView: 'notifications', isTeacher: false })
    )
    expect(student?.component).toBe(VIEW_COMPONENTS.notifications)
    expect(student?.cacheable).toBe(true)
  })

  it('登录门禁与管理员门禁保持 fail-closed 语义', () => {
    expect(resolveActiveViewDescriptor(createMockContext({ currentView: 'config', isConfigAdmin: false }))).toBeNull()
    expect(resolveActiveViewDescriptor(createMockContext({ currentView: 'config', isConfigAdmin: true }))?.component).toBe(VIEW_COMPONENTS.config)

    for (const guarded of ['school_website', 'quick_links', 'campus_network']) {
      expect(resolveActiveViewDescriptor(createMockContext({ currentView: guarded, isLoggedIn: false }))).toBeNull()
      expect(resolveActiveViewDescriptor(createMockContext({ currentView: guarded, isLoggedIn: true }))?.component).toBe(VIEW_COMPONENTS[guarded])
    }
  })

  it('特殊事件接线（schedule / app_center / library_reserve / more / settings）与原 App.vue 保持一致', () => {
    const scheduleCtx = createMockContext({ currentView: 'schedule' })
    const schedule = resolveActiveViewDescriptor(scheduleCtx)
    schedule?.listeners['open-exams']()
    expect(scheduleCtx.handlers.handleNavigate).toHaveBeenCalledWith('exams')
    schedule?.listeners['open-grade-distribution']({ course: '高数' })
    expect(scheduleCtx.handlers.handleNavigate).toHaveBeenCalledWith({
      view: 'grade_distribution',
      payload: { course: '高数' }
    })
    schedule?.listeners['widget-deeplink-consumed']()
    expect(scheduleCtx.state.widgetDeeplinkDate.value).toBe('')
    expect(scheduleCtx.state.widgetDeeplinkPeriod.value).toBe(0)

    const appCenterCtx = createMockContext({ currentView: 'app_center' })
    const appCenter = resolveActiveViewDescriptor(appCenterCtx)
    expect(appCenter?.listeners.back).toBe(appCenterCtx.handlers.handleBackFromAppCenter)
    expect(appCenter?.listeners.navigate).toBe(appCenterCtx.handlers.handleNavigate)

    const reserveCtx = createMockContext({ currentView: 'library_reserve' })
    const reserve = resolveActiveViewDescriptor(reserveCtx)
    reserve?.listeners['open-official']()
    expect(reserveCtx.handlers.handleNavigate).toHaveBeenCalledWith('chaoxing_reserve')

    const settingsCtx = createMockContext({ currentView: 'settings' })
    const settings = resolveActiveViewDescriptor(settingsCtx)
    expect(settings?.props.identity).toBe(settingsCtx.runtime.identity)
    expect(settings?.listeners.openWorkspaceLayout).toBe(settingsCtx.handlers.openWorkspaceLayoutEditor)
  })

  it('未知视图回退 null 以展示 coming-soon 占位', () => {
    expect(resolveActiveViewDescriptor(createMockContext({ currentView: 'unknown_future_view' }))).toBeNull()
  })
})
