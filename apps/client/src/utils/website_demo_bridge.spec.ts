import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import {
  DEMO_MSG_NAVIGATE,
  DEMO_MSG_READY,
  DEMO_MSG_THEME,
  DEMO_MSG_VIEW_CHANGED,
  installWebsiteDemoBridge,
  isTrustedDemoHostOrigin,
  prefetchDemoView
} from './website_demo_bridge'

const nightModeMock = vi.hoisted(() => ({
  setNightModePreference: vi.fn(() => true)
}))

vi.mock('./night_mode', () => ({
  setNightModePreference: nightModeMock.setNightModePreference
}))

const flushMicrotasks = async () => {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve()
  }
  await nextTick()
}

type MessageListener = (event: MessageEvent) => void

const createMockWindowAndDoc = (options?: {
  origin?: string
  referrer?: string
  hasInitialContent?: boolean
  isDark?: boolean
}) => {
  const listeners = new Set<MessageListener>()
  const posted: Array<{ data: unknown; targetOrigin: string }> = []
  const parentWin = {
    postMessage: vi.fn((data: unknown, targetOrigin: string) => {
      posted.push({ data, targetOrigin })
    })
  } as unknown as Window

  const win = {
    location: { origin: options?.origin ?? 'https://hbut.6661111.xyz' },
    parent: parentWin,
    addEventListener: vi.fn((type: string, fn: MessageListener) => {
      if (type === 'message') listeners.add(fn)
    }),
    removeEventListener: vi.fn((type: string, fn: MessageListener) => {
      if (type === 'message') listeners.delete(fn)
    }),
    requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
      cb(0)
      return 1
    }),
    cancelAnimationFrame: vi.fn()
  } as unknown as Window

  const transitionRoot = {
    children: options?.hasInitialContent === false ? [] : [{}]
  }

  const doc = {
    referrer: options?.referrer ?? '',
    documentElement: {
      classList: {
        contains: (name: string) => name === 'dark' && Boolean(options?.isDark)
      },
      getAttribute: () => null
    },
    querySelector: (selector: string) => (selector === '.view-transition-root' ? transitionRoot : null),
    getElementById: () => null,
    body: null
  } as unknown as Document

  const dispatchMessage = (payload: {
    data: unknown
    origin: string
    source: unknown
  }) => {
    const evt = {
      data: payload.data,
      origin: payload.origin,
      source: payload.source
    } as unknown as MessageEvent
    for (const fn of [...listeners]) {
      fn(evt)
    }
  }

  return { win, doc, parentWin, posted, listeners, dispatchMessage, transitionRoot }
}

const createMockRuntime = (initialView = 'home') => {
  const currentView = ref(initialView)
  const gradeData = ref<unknown[]>([])
  const goToView = vi.fn((view: string) => {
    currentView.value = view
    return true
  })
  const loadGradesForCurrentView = vi.fn(async () => true)

  return {
    state: { currentView, gradeData } as never,
    navigation: { goToView } as never,
    grade: { loadGradesForCurrentView } as never,
    spies: { goToView, loadGradesForCurrentView, currentView, gradeData }
  }
}

describe('website_demo_bridge (#1423)', () => {
  describe('isTrustedDemoHostOrigin', () => {
    it('允许同源生产域名与本地开发回环地址', () => {
      expect(isTrustedDemoHostOrigin('https://hbut.6661111.xyz', 'https://hbut.6661111.xyz')).toBe(true)
      expect(isTrustedDemoHostOrigin('https://superdaobo.github.io', 'https://superdaobo.github.io')).toBe(true)
      expect(isTrustedDemoHostOrigin('http://localhost:3001', 'http://localhost:1421')).toBe(true)
      expect(isTrustedDemoHostOrigin('http://127.0.0.1:3001', 'http://localhost:1421')).toBe(true)
      expect(isTrustedDemoHostOrigin('https://localhost:443', 'https://hbut.6661111.xyz')).toBe(true)
    })

    it('拒绝空 origin、null 及任何不受信任第三方域', () => {
      expect(isTrustedDemoHostOrigin('', 'https://hbut.6661111.xyz')).toBe(false)
      expect(isTrustedDemoHostOrigin('null', 'https://hbut.6661111.xyz')).toBe(false)
      expect(isTrustedDemoHostOrigin('https://evil.example.com', 'https://hbut.6661111.xyz')).toBe(false)
      expect(isTrustedDemoHostOrigin('https://localhost.evil.com', 'https://hbut.6661111.xyz')).toBe(false)
    })
  })

  it('非演示构建下不挂载任何监听器也不发送消息', async () => {
    const runtime = createMockRuntime('home')
    const { win, doc, posted } = createMockWindowAndDoc()

    const cleanup = installWebsiteDemoBridge(runtime, {
      isDemoBuild: () => false,
      win,
      doc
    })
    await nextTick()

    expect(win.addEventListener).not.toHaveBeenCalled()
    expect(posted).toHaveLength(0)
    cleanup()
  })

  it('首屏渲染出业务内容后立刻向父窗口发送一次 ready 握手', async () => {
    const runtime = createMockRuntime('home')
    const { win, doc, posted } = createMockWindowAndDoc({
      origin: 'https://hbut.6661111.xyz',
      hasInitialContent: true,
      isDark: true
    })

    const cleanup = installWebsiteDemoBridge(runtime, {
      isDemoBuild: () => true,
      win,
      doc,
      enableIdlePrefetch: false
    })
    await nextTick()

    expect(posted).toEqual([
      {
        data: { type: DEMO_MSG_READY, view: 'home', theme: 'dark' },
        targetOrigin: 'https://hbut.6661111.xyz'
      }
    ])
    cleanup()
  })

  it('严格校验 event.source 与 event.origin，拦截伪造或跨源消息', async () => {
    const runtime = createMockRuntime('home')
    const { win, doc, parentWin, dispatchMessage } = createMockWindowAndDoc({
      origin: 'https://hbut.6661111.xyz'
    })

    const cleanup = installWebsiteDemoBridge(runtime, {
      isDemoBuild: () => true,
      win,
      doc,
      prefetchers: { schedule: vi.fn(async () => ({})) },
      enableIdlePrefetch: false
    })
    await nextTick()

    // 1. 来源窗口不是 window.parent
    dispatchMessage({
      data: { type: DEMO_MSG_NAVIGATE, view: 'schedule' },
      origin: 'https://hbut.6661111.xyz',
      source: {}
    })
    // 2. 来源 origin 不受信任
    dispatchMessage({
      data: { type: DEMO_MSG_NAVIGATE, view: 'schedule' },
      origin: 'https://evil.example.com',
      source: parentWin
    })
    await nextTick()

    expect(runtime.spies.goToView).not.toHaveBeenCalled()
    cleanup()
  })

  it('收到 navigate 后先预加载 chunk 再无刷新切换并回传 view-changed，避免清空旧画面', async () => {
    const runtime = createMockRuntime('home')
    const { win, doc, parentWin, posted, dispatchMessage } = createMockWindowAndDoc({
      origin: 'https://hbut.6661111.xyz'
    })

    let resolveScheduleChunk!: () => void
    const scheduleLoader = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveScheduleChunk = resolve
        })
    )

    const cleanup = installWebsiteDemoBridge(runtime, {
      isDemoBuild: () => true,
      win,
      doc,
      prefetchers: { schedule: scheduleLoader },
      enableIdlePrefetch: false
    })
    await nextTick()

    dispatchMessage({
      data: { type: DEMO_MSG_NAVIGATE, view: 'schedule' },
      origin: 'https://hbut.6661111.xyz',
      source: parentWin
    })
    await Promise.resolve()

    // 预加载未完成前，必须维持旧画面 home，不提前切页
    expect(scheduleLoader).toHaveBeenCalledTimes(1)
    expect(runtime.spies.goToView).not.toHaveBeenCalled()

    resolveScheduleChunk()
    await flushMicrotasks()

    expect(runtime.spies.goToView).toHaveBeenCalledWith('schedule', {
      push: false,
      restoreScroll: false,
      scrollToTop: true,
      direction: 'none'
    })
    expect(posted.some((item) => {
      const msg = item.data as Record<string, unknown>
      return msg.type === DEMO_MSG_VIEW_CHANGED && msg.view === 'schedule'
    })).toBe(true)

    cleanup()
  })

  it('切换到 grades 且本地成绩为空时按需触发 loadGradesForCurrentView', async () => {
    const runtime = createMockRuntime('home')
    const { win, doc, parentWin, dispatchMessage } = createMockWindowAndDoc({
      origin: 'https://hbut.6661111.xyz'
    })

    const cleanup = installWebsiteDemoBridge(runtime, {
      isDemoBuild: () => true,
      win,
      doc,
      prefetchers: { grades: vi.fn(async () => ({})) },
      enableIdlePrefetch: false
    })
    await nextTick()

    dispatchMessage({
      data: { type: DEMO_MSG_NAVIGATE, view: 'grades' },
      origin: 'https://hbut.6661111.xyz',
      source: parentWin
    })
    await flushMicrotasks()

    expect(runtime.spies.goToView).toHaveBeenCalledWith('grades', {
      push: false,
      restoreScroll: false,
      scrollToTop: true,
      direction: 'none'
    })
    expect(runtime.spies.loadGradesForCurrentView).toHaveBeenCalledTimes(1)
    cleanup()
  })

  it('快速连续切换模块时按最后一次意图生效（防竞态回退）', async () => {
    const runtime = createMockRuntime('home')
    const { win, doc, parentWin, dispatchMessage } = createMockWindowAndDoc({
      origin: 'https://hbut.6661111.xyz'
    })

    let resolveSchedule!: () => void
    let resolveExams!: () => void
    const cleanup = installWebsiteDemoBridge(runtime, {
      isDemoBuild: () => true,
      win,
      doc,
      prefetchers: {
        schedule: () => new Promise<void>((r) => { resolveSchedule = r }),
        exams: () => new Promise<void>((r) => { resolveExams = r })
      },
      enableIdlePrefetch: false
    })
    await nextTick()

    dispatchMessage({
      data: { type: DEMO_MSG_NAVIGATE, view: 'schedule' },
      origin: 'https://hbut.6661111.xyz',
      source: parentWin
    })
    dispatchMessage({
      data: { type: DEMO_MSG_NAVIGATE, view: 'exams' },
      origin: 'https://hbut.6661111.xyz',
      source: parentWin
    })

    resolveExams()
    await flushMicrotasks()
    resolveSchedule()
    await flushMicrotasks()

    expect(runtime.spies.goToView).toHaveBeenCalledTimes(1)
    expect(runtime.spies.goToView).toHaveBeenCalledWith('exams', expect.any(Object))
    expect(runtime.spies.currentView.value).toBe('exams')
    cleanup()
  })

  it('收到 theme 指令后同步深浅色偏好，卸载后停止响应消息', async () => {
    nightModeMock.setNightModePreference.mockClear()
    const runtime = createMockRuntime('home')
    const { win, doc, parentWin, dispatchMessage } = createMockWindowAndDoc({
      origin: 'http://localhost:1421'
    })

    const cleanup = installWebsiteDemoBridge(runtime, {
      isDemoBuild: () => true,
      win,
      doc,
      enableIdlePrefetch: false
    })
    await nextTick()

    dispatchMessage({
      data: { type: DEMO_MSG_THEME, theme: 'dark' },
      origin: 'http://localhost:3001',
      source: parentWin
    })
    expect(nightModeMock.setNightModePreference).toHaveBeenCalledWith('dark')

    cleanup()
    dispatchMessage({
      data: { type: DEMO_MSG_THEME, theme: 'light' },
      origin: 'http://localhost:3001',
      source: parentWin
    })
    expect(nightModeMock.setNightModePreference).toHaveBeenCalledTimes(1)
  })

  it('prefetchDemoView 超时后正常 resolve 而不抛错', async () => {
    const neverResolving = vi.fn(() => new Promise<void>(() => {}))
    await expect(
      prefetchDemoView('schedule', 20, { schedule: neverResolving })
    ).resolves.toBeUndefined()
    expect(neverResolving).toHaveBeenCalledTimes(1)
  })
})
