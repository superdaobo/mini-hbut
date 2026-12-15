import { describe, expect, it, vi } from 'vitest'
import { compileTemplate, parse } from '@vue/compiler-sfc'
import {
  BaseTransition,
  KeepAlive,
  createRenderer,
  defineComponent,
  h,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref
} from 'vue'
import { readContractSource } from '../utils/contract_source_test'
import type { AppHandlers, AppRuntime } from './contracts/runtime'
import {
  KEEP_ALIVE_VIEW_NAMES,
  buildKeepAliveSessionKey,
  buildViewCacheKey,
  resolveActiveViewDescriptor,
  type AppViewState
} from './viewHostResolver'
import { CAMPUS_BUILDING_DETAIL, VIEW_COMPONENTS } from './viewRegistry'
import { applyHomeTarget } from './coordinators/homeNavigation'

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
    role: ref(overrides.isTeacher ? 'teacher' : 'student'),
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
    aiModelOptions: ref([]),
    initialTaskList: ref(null),
    initialBuildingId: ref(null),
    initialClassroomSlot: ref(null)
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
  it('评教列表绑定当前学生账号，切号后能丢弃上个账号的响应', () => {
    const ctx = createMockContext({ currentView: 'teaching_eval', studentId: 'first' })
    const first = resolveActiveViewDescriptor(ctx)
    expect(first?.props.studentId).toBe('first')
    expect(first?.cacheable).toBe(false)
    expect(first?.listeners.back).toBe(ctx.handlers.handleBackToDashboard)
    ctx.state.studentId.value = 'second'
    expect(resolveActiveViewDescriptor(ctx)?.props.studentId).toBe('second')
  })

  it('课表目标只保留合法日期和节次，普通跳转清理之前的定位', () => {
    const { state } = createMockContext({ currentView: 'schedule' })
    applyHomeTarget(state, 'schedule', { date: '2026-12-14', period: 5, name: 'ignored' })
    expect(state.widgetDeeplinkDate.value).toBe('2026-12-14')
    expect(state.widgetDeeplinkPeriod.value).toBe(5)
    applyHomeTarget(state, 'schedule', { date: '2026-02-29', period: 3 })
    expect(state.widgetDeeplinkDate.value).toBe('')
    expect(state.widgetDeeplinkPeriod.value).toBe(0)
    applyHomeTarget(state, 'schedule', { date: '2028-02-29', period: 3.5 })
    expect(state.widgetDeeplinkDate.value).toBe('2028-02-29')
    expect(state.widgetDeeplinkPeriod.value).toBe(0)
    applyHomeTarget(state, 'schedule', null)
    expect(state.widgetDeeplinkDate.value).toBe('')
  })

  it('拒绝向未登录和被重定向的页面写入楼栋信息', () => {
    const { state } = createMockContext({ currentView: 'home' })
    const payload = { buildingId: 'j1', extra: 'unrelated' }
    applyHomeTarget(state, 'campus_map', payload)
    expect(state.initialBuildingId.value).toBeNull()
    state.currentView.value = 'campus_map'
    state.isLoggedIn.value = false
    applyHomeTarget(state, 'campus_map', payload)
    expect(state.initialBuildingId.value).toBeNull()
    state.isLoggedIn.value = true
    applyHomeTarget(state, 'campus_map', payload)
    expect(state.initialBuildingId.value).toBe('j1')
    applyHomeTarget(state, 'campus_map', { buildingId: 'dorm-1' })
    expect(state.initialBuildingId.value).toBeNull()
  })

  it('校园地图仅接收用户手动选择的楼栋编号，普通打开不传目标', () => {
    const ctx = createMockContext({ currentView: 'campus_map', studentId: 'sample' })
    expect(resolveActiveViewDescriptor(ctx)?.props).toEqual({ studentId: 'sample' })
    expect(resolveActiveViewDescriptor(ctx)?.component).toBe(VIEW_COMPONENTS.campus_map)
    ctx.state.initialBuildingId.value = 'j1'
    const view = resolveActiveViewDescriptor(ctx)
    expect(view?.props).toEqual({ studentId: 'sample', initialBuildingId: 'j1' })
    expect(view?.component).toBe(CAMPUS_BUILDING_DETAIL)
    expect(view?.listeners.back).toBe(ctx.handlers.handleBackToDashboard)
  })
  it('首页课间进入空教室，只传当天节次且保留原有返回与退出处理', () => {
    const ctx = createMockContext({ currentView: 'classroom', studentId: 'sample' })
    ctx.state.initialClassroomSlot.value = { date: '2026-12-12', periods: [3, 4] }
    const view = resolveActiveViewDescriptor(ctx)
    expect(view?.props).toEqual({ studentId: 'sample', initialSlot: ctx.state.initialClassroomSlot.value })
    expect(view?.listeners.back).toBe(ctx.handlers.handleBackToDashboard)
    expect(view?.listeners.logout).toBe(ctx.handlers.handleLogout)
  })

  it('课程中心只接收清单类别，返回键仍走首页', () => {
    const ctx = createMockContext({ currentView: 'chaoxing_hub', studentId: 'sample' })
    expect(resolveActiveViewDescriptor(ctx)?.props).toEqual({ studentId: 'sample', initialTaskList: null })
    ctx.state.initialTaskList.value = 'exam'
    const view = resolveActiveViewDescriptor(ctx)
    expect(view?.props).toEqual({ studentId: 'sample', initialTaskList: 'exam' })
    expect(view?.listeners.back).toBe(ctx.handlers.handleBackToDashboard)
  })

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

  it('Codex review 回归守卫：KeepAlive 按账号会话 key 整树销毁、停用解绑全局监听、全屏布局 :deep 穿透、reduced-motion 与多根过渡包装', () => {
    // 1. P1：KeepAlive 自身绑定会话 key，切号/登出/nonce 变化必须触发整棵 KeepAlive 卸载
    expect(buildKeepAliveSessionKey('A', true, 0)).not.toBe(buildKeepAliveSessionKey('B', true, 0))
    expect(buildKeepAliveSessionKey('A', true, 0)).not.toBe(buildKeepAliveSessionKey('A', false, 0))
    expect(buildKeepAliveSessionKey('A', true, 0)).not.toBe(buildKeepAliveSessionKey('A', true, 1))

    const hostSource = readContractSource('src/app/AppViewHost.vue')
    expect(hostSource).toContain(':key="keepAliveSessionKey"')
    expect(hostSource).toContain('class="view-page-frame"')

    // 2. P1：ScheduleView / Dashboard / NotificationView 在 onDeactivated 彻底解绑全局监听
    const scheduleSource = readContractSource('src/components/ScheduleView.vue')
    expect(scheduleSource).toMatch(/onDeactivated\(\(\) => \{[\s\S]*?detachScheduleGlobalListeners\(\)/)
    expect(scheduleSource).toMatch(/detachScheduleGlobalListeners[\s\S]*?hbu-session-online/)
    expect(scheduleSource).toMatch(/detachScheduleGlobalListeners[\s\S]*?visibilitychange/)

    const dashboardSource = readContractSource('src/components/Dashboard.vue')
    expect(dashboardSource).toMatch(/onDeactivated\(\(\) => \{[\s\S]*?detachDashboardGlobalListeners\(\)/)

    const notifySource = readContractSource('src/components/NotificationView.vue')
    expect(notifySource).toMatch(/onDeactivated\(\(\) => \{[\s\S]*?removeEventListener\(NOTIFY_SNAPSHOT_EVENT/)

    // 3. P1：App.scoped.css 全屏页面规则必须通过 :deep(...) 穿透 AppViewHost 作用域
    const appCss = readContractSource('src/styles/views/App.scoped.css')
    expect(appCss).toContain('.app-shell.schedule-full > .view-transition-root :deep(> .schedule-view)')
    expect(appCss).toContain('.app-shell.ai-full > .view-transition-root :deep(.ai-view)')
    expect(appCss).toContain('.app-shell.module-host-full > .view-transition-root :deep(.more-module-host-view)')
    expect(appCss).toContain('.app-shell.map-full > .view-transition-root :deep(.towergo-view)')
    expect(appCss).toContain('.app-shell.map-full > .view-transition-root :deep(.campus-guide-shell)')

    // 4. P2：AppViewHost 自身作用域覆盖 prefers-reduced-motion: reduce（同时关闭 transition 与 transform）
    expect(hostSource).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?transition:\s*none/)
    expect(hostSource).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?transform:\s*none/)

    // 5. P1：KeepAlive 内部禁止放置 HTML 注释（Vite dev 模式会保留注释为 Comment VNode 导致 KeepAlive 报多子节点白屏）
    const keepAliveBlock = hostSource.match(/<KeepAlive[\s\S]*?<\/KeepAlive>/)?.[0] ?? ''
    expect(keepAliveBlock).toBeTruthy()
    expect(keepAliveBlock).not.toContain('<!--')
    const parsedHost = parse(hostSource)
    const devCompiled = compileTemplate({
      source: parsedHost.descriptor.template?.content || '',
      filename: 'AppViewHost.vue',
      id: 'app-view-host-dev-check',
      compilerOptions: { comments: true }
    })
    expect(devCompiled.errors).toEqual([])
    expect(devCompiled.code).not.toContain('_createCommentVNode(')

    // 6. 课表的 KeepAlive 和会话事件共用恢复逻辑，等待在途请求（含后台重验）完成后再决定是否补刷，并补读停用期云同步。
    expect(scheduleSource).toContain('data.revalidating.value')
    expect(scheduleSource).toMatch(/onActivated\(\(\) => \{[\s\S]*?sync\.syncPendingCloudDownloadIfNeeded\(\)/)
    expect(scheduleSource).toMatch(/onActivated\(\(\) => \{[\s\S]*?sessionRecovery\.activate\(\)/)
    expect(scheduleSource).toMatch(/onDeactivated\(\(\) => \{[\s\S]*?sessionRecovery\.deactivate\(\)/)
    expect(scheduleSource).toContain('sessionRecovery.notifyOnline()')

    // 7. PR #1450 Codex P2 回归：首页停用释放天气弹窗滚动锁、通知页区分停用与卸载并补全初始化
    expect(dashboardSource).toMatch(/onDeactivated\(\(\) => \{[\s\S]*?showWeatherDetail\.value = false[\s\S]*?releaseWeatherScrollLock\(\)/)
    expect(notifySource).toContain('notificationViewUnmounted')
    expect(notifySource).toMatch(/onActivated\(\(\) => \{[\s\S]*?ensureNotificationRuntimeInitialized\(\)/)
    expect(notifySource).toMatch(/onBeforeUnmount\(\(\) => \{[\s\S]*?notificationViewUnmounted = true/)
  })

  it('Vue 运行时实测：KeepAlive 绑定 keepAliveSessionKey 后，切号立即卸载旧账号全部缓存实例且切回不复用旧实例', async () => {
    const events: string[] = []
    let instanceSeq = 0
    const makeTab = (name: string) =>
      defineComponent({
        name,
        props: { sid: { type: String, required: true } },
        setup(props) {
          const id = `${name}@${props.sid}#${++instanceSeq}`
          onMounted(() => events.push(`mount:${id}`))
          onBeforeUnmount(() => events.push(`unmount:${id}`))
          onActivated(() => events.push(`act:${id}`))
          onDeactivated(() => events.push(`deact:${id}`))
          return () => h('div', id)
        }
      })

    const ScheduleView = makeTab('ScheduleView')
    const MeView = makeTab('MeView')
    const currentView = ref<'schedule' | 'me'>('schedule')
    const studentId = ref('A')

    const Host = defineComponent({
      setup() {
        return () =>
          h(
            BaseTransition,
            {},
            {
              default: () =>
                h(
                  KeepAlive,
                  {
                    key: buildKeepAliveSessionKey(studentId.value, true, 0),
                    include: ['ScheduleView', 'MeView'],
                    max: 4
                  },
                  {
                    default: () =>
                      currentView.value === 'schedule'
                        ? h(ScheduleView, { key: 'schedule', sid: studentId.value })
                        : h(MeView, { key: 'me', sid: studentId.value })
                  }
                )
            }
          )
      }
    })

    const noop = () => {}
    const { createApp } = createRenderer<
      { parent: unknown },
      { parent: unknown }
    >({
      patchProp: noop,
      insert: (el, parent) => {
        el.parent = parent
      },
      remove: (el) => {
        el.parent = null
      },
      createElement: () => ({ parent: null }),
      createText: () => ({ parent: null }),
      createComment: () => ({ parent: null }),
      setText: noop,
      setElementText: noop,
      parentNode: (el) => (el.parent as { parent: unknown } | null) ?? null,
      nextSibling: () => null
    })

    createApp(Host).mount({ parent: null })
    await nextTick()
    expect(events).toContain('mount:ScheduleView@A#1')

    // 同账号切换 Tab：ScheduleView@A#1 进入缓存（仅 deactivated，不卸载）
    currentView.value = 'me'
    await nextTick()
    expect(events).toContain('deact:ScheduleView@A#1')
    expect(events).not.toContain('unmount:ScheduleView@A#1')

    // 切号 A -> B：整棵 KeepAlive 卸载，旧账号 A 的 ScheduleView#1 与 MeView#2 均必须立即 unmount
    studentId.value = 'B'
    await nextTick()
    expect(events).toContain('unmount:ScheduleView@A#1')
    expect(events).toContain('unmount:MeView@A#2')

    // 再切回 A 并打开课表：必须是全新实例，绝不复用已卸载的 #1
    currentView.value = 'schedule'
    await nextTick()
    studentId.value = 'A'
    await nextTick()
    const freshScheduleMount = events.find((e) => e.startsWith('mount:ScheduleView@A#') && e !== 'mount:ScheduleView@A#1')
    expect(freshScheduleMount).toBeTruthy()
  })
})
