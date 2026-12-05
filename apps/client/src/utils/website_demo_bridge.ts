/**
 * 官网嵌入式离线演示（/app-demo）与宿主页面（website-next LivePhoneViewport）之间的
 * 双向 postMessage 桥接模块。
 *
 * 职责（仅在 VITE_WEBSITE_DEMO=1 生效）：
 * 1. 首屏真就绪握手：等待 .view-transition-root 渲染出真实业务内容后，向父窗口发送
 *    `mini-hbut-demo:ready`，替代盲目定时揭罩。
 * 2. 无刷新双向路由：接收父窗口 `mini-hbut-demo:navigate` 指令，先预加载目标视图 chunk
 *    （期间保留旧画面零白屏），再经 NavigationCoordinator.goToView 无刷新切换并回传
 *    `mini-hbut-demo:view-changed`，根治移动端 `?_nav=N` 整页重载。
 * 3. 空闲预取全部首屏演示模块，消除后续切页 1.8s–4.2s 白屏。
 * 4. 主题同步：接收 `mini-hbut-demo:theme` 同步深浅色偏好。
 */
import { nextTick, watch } from 'vue'
import type { AppRuntime } from '../app/contracts/runtime'
import { VIEW_PREFETCHERS } from '../app/viewRegistry'
import { normalizeViewName } from '../navigation/app_navigation'
import { setNightModePreference, type NightModePreference } from './night_mode'
import { isWebsiteDemoBuild } from './website_demo_boot.js'

export const DEMO_MSG_READY = 'mini-hbut-demo:ready'
export const DEMO_MSG_NAVIGATE = 'mini-hbut-demo:navigate'
export const DEMO_MSG_VIEW_CHANGED = 'mini-hbut-demo:view-changed'
export const DEMO_MSG_THEME = 'mini-hbut-demo:theme'

/** 官网首屏及详情章节覆盖的核心演示视图（空闲阶段自动分批预取） */
export const DEMO_PREFETCH_VIEWS = [
  'home',
  'schedule',
  'grades',
  'exams',
  'electricity',
  'classroom',
  'campus_code',
  'ranking',
  'notifications'
] as const

const LOCAL_DEV_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i
const DEFAULT_PREFETCH_TIMEOUT_MS = 2500
const DEFAULT_READY_FALLBACK_MS = 3500

type ViewPrefetchMap = Record<string, () => Promise<unknown>>

export interface WebsiteDemoBridgeOptions {
  isDemoBuild?: () => boolean
  win?: Window
  doc?: Document
  prefetchers?: ViewPrefetchMap
  prefetchTimeoutMs?: number
  readyFallbackMs?: number
  enableIdlePrefetch?: boolean
}

/**
 * 严格校验宿主消息 origin：
 * - 允许与当前演示页同源（生产自有域名 / GitHub Pages / 预发环境）；
 * - 允许本地开发回环地址 localhost / 127.0.0.1（支持 dev:live 跨端口 HMR）；
 * - 拒绝 'null' 及任何第三方外部 origin。
 */
export const isTrustedDemoHostOrigin = (origin: string, currentOrigin?: string): boolean => {
  const normalized = String(origin || '').trim()
  if (!normalized || normalized === 'null') return false
  if (currentOrigin && currentOrigin !== 'null' && normalized === currentOrigin) return true
  return LOCAL_DEV_ORIGIN_RE.test(normalized)
}

const readCurrentDemoTheme = (doc: Document): 'dark' | 'light' => {
  try {
    const root = doc.documentElement
    if (root?.classList?.contains('dark') || root?.getAttribute('data-theme') === 'dark') {
      return 'dark'
    }
  } catch {
    // ignore DOM read failures
  }
  return 'light'
}

const hasRenderedFirstViewContent = (doc: Document): boolean => {
  try {
    const transitionRoot = doc.querySelector('.view-transition-root')
    if (transitionRoot && transitionRoot.children.length > 0) {
      return true
    }
  } catch {
    // ignore DOM query failures
  }
  return false
}

/** 带超时保底的视图 chunk 预加载，确保切页期间保留旧视图且永不卡死 */
export const prefetchDemoView = (
  view: string,
  timeoutMs = DEFAULT_PREFETCH_TIMEOUT_MS,
  prefetchers: ViewPrefetchMap = VIEW_PREFETCHERS
): Promise<void> => {
  const normalized = normalizeViewName(view)
  if (!Object.prototype.hasOwnProperty.call(prefetchers, normalized)) {
    return Promise.resolve()
  }
  const loader = prefetchers[normalized]
  if (typeof loader !== 'function') return Promise.resolve()

  return new Promise<void>((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      if (timerId !== null) clearTimeout(timerId)
      resolve()
    }
    const timerId = timeoutMs > 0 ? setTimeout(finish, timeoutMs) : null
    try {
      Promise.resolve(loader()).then(finish, finish)
    } catch {
      finish()
    }
  })
}

const resolveReferrerOrigin = (doc: Document, currentOrigin?: string): string | null => {
  try {
    const ref = String(doc.referrer || '').trim()
    if (!ref) return null
    const parsed = new URL(ref).origin
    return isTrustedDemoHostOrigin(parsed, currentOrigin) ? parsed : null
  } catch {
    return null
  }
}

export const installWebsiteDemoBridge = (
  runtime: Pick<AppRuntime, 'state' | 'navigation' | 'grade'>,
  options: WebsiteDemoBridgeOptions = {}
): (() => void) => {
  const checkDemoBuild = options.isDemoBuild ?? isWebsiteDemoBuild
  if (!checkDemoBuild()) return () => {}

  const win = options.win ?? (typeof window !== 'undefined' ? window : undefined)
  const doc = options.doc ?? (typeof document !== 'undefined' ? document : undefined)
  if (!win || !doc) return () => {}

  const prefetchers = options.prefetchers ?? VIEW_PREFETCHERS
  const prefetchTimeoutMs = options.prefetchTimeoutMs ?? DEFAULT_PREFETCH_TIMEOUT_MS
  const readyFallbackMs = options.readyFallbackMs ?? DEFAULT_READY_FALLBACK_MS
  const enableIdlePrefetch = options.enableIdlePrefetch !== false
  const currentOrigin = win.location?.origin || ''

  let disposed = false
  let readySent = false
  let navSeq = 0
  let trustedHostOrigin = resolveReferrerOrigin(doc, currentOrigin)
  let readyObserver: MutationObserver | null = null
  let readyFallbackTimer: ReturnType<typeof setTimeout> | null = null
  let readyRafId: number | null = null
  let idleHandle: number | null = null
  let idleUsingRic = false
  let idleTimer: ReturnType<typeof setTimeout> | null = null

  const getParentTargetOrigin = (): string => {
    if (trustedHostOrigin) return trustedHostOrigin
    if (currentOrigin && currentOrigin !== 'null' && !LOCAL_DEV_ORIGIN_RE.test(currentOrigin)) {
      return currentOrigin
    }
    // 本地 HMR 跨端口（如 :3001 嵌入 :1421）且 referrer 为空时，仅用于非敏感就绪握手
    return '*'
  }

  const postToParent = (payload: Record<string, unknown>) => {
    if (disposed) return
    const parentWin = win.parent
    if (!parentWin || parentWin === win || typeof parentWin.postMessage !== 'function') return
    try {
      parentWin.postMessage(payload, getParentTargetOrigin())
    } catch {
      // 跨源边界限制时静默降级
    }
  }

  const cancelIdlePrefetch = () => {
    if (idleHandle !== null) {
      if (idleUsingRic && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleHandle)
      }
      idleHandle = null
      idleUsingRic = false
    }
    if (idleTimer !== null) {
      clearTimeout(idleTimer)
      idleTimer = null
    }
  }

  const startIdlePrefetchQueue = () => {
    if (!enableIdlePrefetch || disposed) return
    const currentView = normalizeViewName(runtime.state.currentView.value)
    const queue = DEMO_PREFETCH_VIEWS.filter((id) => id !== currentView)
    let cursor = 0

    const scheduleNextBatch = () => {
      if (disposed || cursor >= queue.length) return
      const runBatch = () => {
        idleHandle = null
        idleTimer = null
        if (disposed) return
        const batch = queue.slice(cursor, cursor + 2)
        cursor += batch.length
        if (batch.length === 0) return
        void Promise.all(
          batch.map((viewId) => prefetchDemoView(viewId, prefetchTimeoutMs, prefetchers))
        ).finally(() => {
          if (!disposed && cursor < queue.length) {
            idleTimer = setTimeout(scheduleNextBatch, 80)
          }
        })
      }

      if (typeof win.requestIdleCallback === 'function') {
        idleUsingRic = true
        idleHandle = win.requestIdleCallback(() => runBatch(), { timeout: 1500 })
      } else {
        idleUsingRic = false
        idleTimer = setTimeout(runBatch, 140)
      }
    }

    scheduleNextBatch()
  }

  const stopReadyWatcher = () => {
    if (readyObserver) {
      readyObserver.disconnect()
      readyObserver = null
    }
    if (readyFallbackTimer !== null) {
      clearTimeout(readyFallbackTimer)
      readyFallbackTimer = null
    }
    if (readyRafId !== null && typeof win.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(readyRafId)
      readyRafId = null
    }
  }

  const emitReadyOnce = () => {
    if (disposed || readySent) return
    readySent = true
    stopReadyWatcher()
    postToParent({
      type: DEMO_MSG_READY,
      view: normalizeViewName(runtime.state.currentView.value),
      theme: readCurrentDemoTheme(doc)
    })
    startIdlePrefetchQueue()
  }

  const scheduleReadyAfterPaint = () => {
    if (disposed || readySent) return
    if (typeof win.requestAnimationFrame === 'function') {
      readyRafId = win.requestAnimationFrame(() => {
        readyRafId = null
        emitReadyOnce()
      })
    } else {
      emitReadyOnce()
    }
  }

  const waitForFirstViewReady = () => {
    void nextTick().then(() => {
      if (disposed || readySent) return
      if (hasRenderedFirstViewContent(doc)) {
        scheduleReadyAfterPaint()
        return
      }

      if (typeof MutationObserver !== 'undefined') {
        const observeTarget = doc.querySelector('.view-transition-root') || doc.getElementById('app') || doc.body
        if (observeTarget) {
          readyObserver = new MutationObserver(() => {
            if (hasRenderedFirstViewContent(doc)) {
              stopReadyWatcher()
              scheduleReadyAfterPaint()
            }
          })
          readyObserver.observe(observeTarget, { childList: true, subtree: true })
        }
      }

      readyFallbackTimer = setTimeout(() => {
        emitReadyOnce()
      }, readyFallbackMs)
    })
  }

  const handleNavigateCommand = async (rawView: unknown) => {
    if (typeof rawView !== 'string' || !rawView.trim()) return
    const targetView = normalizeViewName(rawView)
    if (!targetView) return

    const seq = ++navSeq
    // 预加载目标视图 chunk（带超时保底），期间维持旧画面避免切换白屏
    await prefetchDemoView(targetView, prefetchTimeoutMs, prefetchers)
    if (disposed || seq !== navSeq) return

    const navigated = runtime.navigation.goToView(targetView, {
      push: false,
      restoreScroll: false,
      scrollToTop: true,
      direction: 'none'
    })
    if (!navigated) return

    if (targetView === 'grades' && runtime.state.gradeData.value.length === 0) {
      void runtime.grade.loadGradesForCurrentView()
    }

    await nextTick()
    if (disposed || seq !== navSeq) return
    postToParent({
      type: DEMO_MSG_VIEW_CHANGED,
      view: normalizeViewName(runtime.state.currentView.value)
    })
  }

  const handleThemeCommand = (rawTheme: unknown) => {
    const theme = String(rawTheme || '').trim()
    if (theme === 'dark' || theme === 'light' || theme === 'system') {
      setNightModePreference(theme as NightModePreference)
    }
  }

  const onMessage = (event: MessageEvent) => {
    if (disposed || !checkDemoBuild()) return
    const parentWin = win.parent
    if (!parentWin || parentWin === win) return
    if (event.source !== parentWin) return
    if (!isTrustedDemoHostOrigin(event.origin, currentOrigin)) return

    const data = event.data as Record<string, unknown> | null
    if (!data || typeof data !== 'object') return

    trustedHostOrigin = event.origin

    if (data.type === DEMO_MSG_NAVIGATE) {
      void handleNavigateCommand(data.view)
      return
    }
    if (data.type === DEMO_MSG_THEME) {
      handleThemeCommand(data.theme)
    }
  }

  // 用户在 iframe 内部手动点选模块时也通过 postMessage 同步回宿主，兼容同源与跨源 HMR
  const stopViewWatch = watch(runtime.state.currentView, (nextView, prevView) => {
    if (disposed || !readySent) return
    const nextNormalized = normalizeViewName(nextView)
    const prevNormalized = normalizeViewName(prevView)
    if (nextNormalized && nextNormalized !== prevNormalized) {
      postToParent({
        type: DEMO_MSG_VIEW_CHANGED,
        view: nextNormalized
      })
    }
  })

  win.addEventListener('message', onMessage)
  waitForFirstViewReady()

  return () => {
    disposed = true
    stopReadyWatcher()
    cancelIdlePrefetch()
    stopViewWatch()
    win.removeEventListener('message', onMessage)
  }
}
