// src/features/appCenter/appCenterNavigation.spec.ts
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AppRuntime } from '../../app/contracts/runtime'
import { createNavigationCoordinator } from '../../app/coordinators/NavigationCoordinator'
import { HIERARCHICAL_PARENT_VIEW_MAP } from '../../navigation/app_navigation'
import { consumeGameOpen, requestGameOpen } from '../../utils/game_center/pending_open'

const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), 'utf8')

const createTestNavigationRuntime = (initialView = 'home') => {
  const currentView = ref(initialView)
  const activeTab = ref(initialView === 'me' ? 'me' : 'home')
  const currentModule = ref('')
  const navDirection = ref<'forward' | 'back' | 'none'>('none')
  const studentId = ref('2025000001')
  const isLoggedIn = ref(true)
  const role = ref('student')
  const moduleHostSession = ref<Record<string, unknown>>({})

  const runtime = {
    state: {
      currentView,
      activeTab,
      currentModule,
      navDirection,
      studentId,
      isLoggedIn,
      role,
      gradeData: ref([]),
      moduleHostSession,
      appShellRef: ref(null),
      homeScrollSnapshot: ref(0),
      homeScrollRestoring: ref(false),
      pendingProtectedView: ref(null),
      dailyAccessInput: ref(''),
      dailyAccessError: ref(''),
      showDailyAccessDialog: ref(false),
      showExitDialog: ref(false),
      exitingApp: ref(false),
      viewRenderNonce: ref(0),
      mutable: {
        isClosingByUser: false,
        lastSoftRemountAt: 0
      }
    },
    lifecycle: {
      recoverViewportAfterTransition: vi.fn(),
      isCurrentViewDomHealthy: () => true,
      nudgeWebViewPaint: vi.fn()
    },
    auth: {
      handleRequireLogin: vi.fn()
    },
    grade: {
      loadGradesForCurrentView: vi.fn()
    }
  } as unknown as AppRuntime

  vi.stubGlobal('window', {
    scrollY: 0,
    scrollTo: vi.fn(),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
    location: { hash: '#/2025000001', search: '' },
    history: {
      length: 2,
      state: null,
      pushState: vi.fn(),
      replaceState: vi.fn(),
      back: vi.fn()
    }
  })

  vi.stubGlobal('document', {
    documentElement: { scrollTop: 0 },
    body: { scrollTop: 0 }
  })

  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0)
    return 1
  })

  const nav = createNavigationCoordinator(runtime)
  return { nav, currentView, activeTab, moduleHostSession }
}

beforeEach(() => {
  consumeGameOpen()
})

afterEach(() => {
  consumeGameOpen()
  vi.unstubAllGlobals()
})

describe('应用中心与湖工游乐场来源感知回退闭环（#1408）', () => {
  it('HIERARCHICAL_PARENT_VIEW_MAP 将 app_center 默认父级指向 me 而非 more', () => {
    expect(HIERARCHICAL_PARENT_VIEW_MAP.app_center).toBe('me')
  })

  it('从「首页 → 更多」进入应用中心后点击返回回到 home；从「我的 → 应用中心」进入后点击返回回到 me', () => {
    // 1) 首页进入应用中心 → 返回回到首页
    const fromHome = createTestNavigationRuntime('home')
    expect(fromHome.nav.goToView('app_center')).toBe(true)
    expect(fromHome.currentView.value).toBe('app_center')
    expect(fromHome.activeTab.value).toBe('home')

    fromHome.nav.handleBackFromAppCenter()
    expect(fromHome.currentView.value).toBe('home')

    // 2) 「我的」进入应用中心 → 返回回到「我的」，绝不跳入 more
    fromHome.nav.goToView('me')
    expect(fromHome.currentView.value).toBe('me')
    expect(fromHome.nav.goToView('app_center')).toBe(true)
    expect(fromHome.currentView.value).toBe('app_center')
    expect(fromHome.activeTab.value).toBe('me')

    fromHome.nav.handleBackFromAppCenter()
    expect(fromHome.currentView.value).toBe('me')
  })

  it('湖工游乐场回退链路：小游戏内点游戏/退回总面板保持 100% 兼容，从总面板退出时直接回到原来源页而不陷入 MoreView 循环', () => {
    const { nav, currentView, moduleHostSession } = createTestNavigationRuntime('home')

    // 用户路径：首页 → 应用中心 → 湖工游乐场（more → more_module_host[more_panel]）
    nav.goToView('app_center')
    nav.goToView('more')
    moduleHostSession.value = { module_id: 'more_panel' }
    nav.goToView('more_module_host')
    expect(currentView.value).toBe('more_module_host')

    // 场景 A：用户在面板内点击小游戏（登记了 pending_open）→ @back 必须回到 more 以消费开局意图
    requestGameOpen('hbut_2048')
    nav.handleBackToMoreCenter()
    expect(currentView.value).toBe('more')
    expect(consumeGameOpen()).toBe('hbut_2048')

    // 场景 B：用户在小游戏（hbut_2048）内点左上角返回 → @back 必须回到 more 以重新拉起游乐场面板
    moduleHostSession.value = { module_id: 'hbut_2048' }
    nav.goToView('more_module_host')
    nav.handleBackToMoreCenter()
    expect(currentView.value).toBe('more')

    // 场景 C：用户在游乐场总面板（more_panel）且无待消费游戏时点击返回 → 直接退回进入前的 app_center，绝不卡在 more 循环
    moduleHostSession.value = { module_id: 'more_panel' }
    nav.goToView('more_module_host')
    nav.handleBackToMoreCenter()
    expect(currentView.value).toBe('app_center')

    // 继续从应用中心返回 → 回到最初的首页 home
    nav.handleBackFromAppCenter()
    expect(currentView.value).toBe('home')
  })

  it('MoreView 已移除闪现的旧 .app-center-entry 卡片，首页与搜索点击推荐应用统一呼出 AppDetailModal', () => {
    const moreVue = read('src/components/MoreView.vue')
    expect(moreVue).not.toContain('app-center-entry')
    expect(moreVue).not.toContain('handleOpenAppCenter')
    // 游乐场核心转发与开局消费逻辑零回归保留
    expect(moreVue).toContain('launchPanel')
    expect(moreVue).toContain('requestedModuleId.value = consumeGameOpen() || PANEL_MODULE_ID')
    expect(moreVue).toContain('peekGameOpen')

    const dashboardHtml = read('src/templates/views/Dashboard.html')
    const dashboardVue = read('src/components/Dashboard.vue')
    expect(dashboardHtml).toContain('<AppDetailModal')
    expect(dashboardVue).toContain('activeRecommendedApp')
    expect(dashboardVue).not.toContain('launchRecommendedApp(')

    const resolver = read('src/app/viewHostResolver.ts')
    expect(resolver).toContain("case 'app_center':")
    expect(resolver).toContain('back: handlers.handleBackFromAppCenter')
    expect(resolver).toContain('navigate: handlers.handleNavigate')
  })
})
