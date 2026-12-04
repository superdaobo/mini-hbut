// src/features/appCenter/useAppCenterCatalog.ts
//
// Issue #1407：推荐应用共享动态目录层（SWR 零闪烁缓存 + 定时/切前台自动刷新 + 合规与角色门禁）。
// - 统一内置首屏应用「湖工游乐场」（builtin-hbut-playground）与远端 NAS 已审核上架应用模型；
// - 本地快照持久化于 `hbu_app_center_catalog_cache_v1`，读取时逐项过 normalizeAppCenterEntry + canLaunchApp，
//   杜绝被篡改的存储注入危险协议或越界域名；
// - 冷启动同步水合缓存实现首帧零空白闪烁，随后后台静默同步最新目录（error 态保留现有缓存）；
// - 存在活跃订阅者时每 5 分钟定时静默刷新，并在 visibilitychange(visible) / window focus 时按 15 秒冷却节流刷新，
//   订阅数归零自动卸载全部定时器与事件监听。

import {
  computed,
  getCurrentScope,
  onScopeDispose,
  ref,
  type ComputedRef,
  type Ref
} from 'vue'

import { isModuleAllowed, isViewAllowed } from '../../config/app_store_policy'
import { isTeacherRole, isViewAllowedForRole } from '../../config/role_capabilities'
import { invokeNative, isTauriDesktopRuntime } from '../../platform/native'
import { APP_LOCALE_CHANGED_EVENT, t as translate } from '../../utils/app_i18n'
import { openExternal } from '../../utils/external_link'
import { showToast } from '../../utils/toast'
import { openSchoolLogin } from '../school_login/schoolLoginStore'
import {
  canLaunchApp,
  loadAppCenterCatalog,
  normalizeAppCenterEntry,
  type AppCenterCatalogResult,
  type AppCenterCatalogStatus,
  type AppCenterEntry,
  type AppCenterUrlOptions,
  type RecommendedAppEntry
} from './appCatalog'
import { subscribeAppCenterSchoolLogin } from './windowBridge'

export type { RecommendedAppEntry } from './appCatalog'

/** 首屏内置测试应用：湖工游乐场 */
export const BUILTIN_PLAYGROUND_APP_ID = 'builtin-hbut-playground'

/** 远端已审核目录 SWR 快照持久化键 */
export const APP_CENTER_CATALOG_CACHE_KEY = 'hbu_app_center_catalog_cache_v1'

/** 活跃挂载期间后台定时静默刷新间隔：5 分钟 */
export const APP_CENTER_REFRESH_INTERVAL_MS = 300_000

/** 切回前台 / 窗口聚焦静默刷新的最小节流冷却：15 秒 */
export const APP_CENTER_FOREGROUND_COOLDOWN_MS = 15_000

export interface AppCenterCatalogStorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

export interface AppCenterSessionHint {
  isLoggedIn?: boolean
  isDemoSession?: boolean
}

export type MaybeGetter<T> = T | Ref<T> | ComputedRef<T> | (() => T)

export interface UseAppCenterCatalogOptions {
  /** 当前身份角色（student / teacher），支持 ref、computed 或 getter */
  role?: MaybeGetter<string | undefined>
  /** 可选 App Store 展示态会话提示（未传时直接按 app_store_policy 全局会话解析） */
  session?: MaybeGetter<AppCenterSessionHint | undefined>
  /** 自定义翻译函数（默认使用全局响应式 t） */
  t?: (key: string) => string
  /** 注入自定义目录拉取函数（用于单测） */
  loadCatalog?: () => Promise<AppCenterCatalogResult>
  /** 注入自定义存储（默认 localStorage） */
  storage?: AppCenterCatalogStorageLike | null
  /** 注入时钟函数（用于单测节流校验） */
  now?: () => number
  /** URL 校验选项（默认生产安全策略） */
  urlOptions?: AppCenterUrlOptions
  /** 是否在调用时立即订阅自动刷新生命周期（默认 true） */
  autoSubscribe?: boolean
}

export interface UseAppCenterCatalogReturn {
  remoteApps: Ref<AppCenterEntry[]>
  visibleApps: ComputedRef<RecommendedAppEntry[]>
  builtinPlayground: ComputedRef<RecommendedAppEntry | null>
  status: Ref<'idle' | AppCenterCatalogStatus>
  loading: Ref<boolean>
  updatedAtMs: Ref<number>
  refresh: (options?: { force?: boolean }) => Promise<AppCenterCatalogResult | null>
  stop: () => void
}

export type RecommendedAppLaunchOutcome =
  | 'builtin'
  | 'window'
  | 'external'
  | 'invalid'
  | 'failed'

export interface LaunchRecommendedAppDeps {
  navigate?: (view: string) => void
  studentId?: string
  t?: (key: string) => string
  isDesktopTauri?: () => boolean
  openWindow?: (payload: {
    appId: string
    title: string
    launchUrl: string
    allowedOrigins: string[]
  }) => Promise<unknown>
  openExternalUrl?: (url: string) => Promise<boolean>
  notify?: (message: string, type?: 'info' | 'success' | 'warning' | 'error') => void
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const readMaybeGetter = <T>(source: MaybeGetter<T> | undefined): T | undefined => {
  if (typeof source === 'function') {
    return (source as () => T)()
  }
  if (source && typeof source === 'object' && 'value' in source) {
    return (source as Ref<T>).value
  }
  return source
}

const resolveDefaultStorage = (): AppCenterCatalogStorageLike | null => {
  try {
    if (typeof localStorage !== 'undefined' && localStorage !== null) {
      return localStorage
    }
  } catch {
    // 受限隐私环境或 Node 单测无 localStorage 时静默降级
  }
  return null
}

/** 判定远端应用是否依赖校园统一身份（Casdoor OIDC） */
export const isCasdoorCatalogApp = (
  entry: Pick<AppCenterEntry, 'source' | 'loginMode'>
): boolean => entry.source === 'casdoor' || entry.loginMode === 'casdoor_oidc'

/** 构造首屏内置「湖工游乐场」推荐应用条目 */
export const buildBuiltinPlaygroundEntry = (
  tFn: (key: string) => string = translate
): RecommendedAppEntry => ({
  appId: BUILTIN_PLAYGROUND_APP_ID,
  name: tFn('more.panel.title'),
  description: tFn('home.recommendedApps.playgroundDesc'),
  iconUrl: '',
  launchUrl: '',
  allowedOrigins: [],
  loginMode: 'builtin',
  source: 'builtin',
  casdoorClientId: '',
  updatedAt: 0,
  isBuiltin: true,
  builtinTargetView: 'more',
  iconKey: 'more'
})

/**
 * 将缓存中的条目（兼容 camelCase AppCenterEntry 与后端 snake_case）还原为原始字段，
 * 交由 normalizeAppCenterEntry + canLaunchApp 双重把关，确保篡改缓存绝不放行危险 URL 或注入字段。
 */
const sanitizeCachedEntry = (
  item: unknown,
  urlOptions?: AppCenterUrlOptions
): AppCenterEntry | null => {
  if (!isPlainObject(item)) return null
  const normalized = normalizeAppCenterEntry(
    {
      app_id: item.appId ?? item.app_id,
      name: item.name,
      description: item.description,
      icon_url: item.iconUrl ?? item.icon_url,
      launch_url: item.launchUrl ?? item.launch_url,
      allowed_origins: item.allowedOrigins ?? item.allowed_origins,
      login_mode: item.loginMode ?? item.login_mode,
      source: item.source,
      casdoor_client_id: item.casdoorClientId ?? item.casdoor_client_id,
      updated_at: item.updatedAt ?? item.updated_at
    },
    urlOptions
  )
  if (!normalized || normalized.appId === BUILTIN_PLAYGROUND_APP_ID) return null
  if (!canLaunchApp(normalized, urlOptions)) return null
  return normalized
}

/** 读取并安全清洗本地 SWR 缓存快照 */
export const readCachedAppCenterCatalog = (
  storage: AppCenterCatalogStorageLike | null = resolveDefaultStorage(),
  urlOptions?: AppCenterUrlOptions
): { updatedAtMs: number; apps: AppCenterEntry[] } | null => {
  if (!storage) return null
  try {
    const raw = storage.getItem(APP_CENTER_CATALOG_CACHE_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!isPlainObject(parsed) || !Array.isArray(parsed.apps)) return null

    const rawTs = Number(parsed.updatedAtMs)
    const updatedAtMs = Number.isFinite(rawTs) && rawTs >= 0 ? Math.floor(rawTs) : 0
    const apps: AppCenterEntry[] = []
    const seenIds = new Set<string>()
    for (const candidate of parsed.apps) {
      const entry = sanitizeCachedEntry(candidate, urlOptions)
      if (!entry || seenIds.has(entry.appId)) continue
      seenIds.add(entry.appId)
      apps.push(entry)
    }
    return { updatedAtMs, apps }
  } catch {
    return null
  }
}

const writeCachedAppCenterCatalog = (
  storage: AppCenterCatalogStorageLike | null,
  apps: AppCenterEntry[],
  updatedAtMs: number
): void => {
  if (!storage) return
  try {
    storage.setItem(
      APP_CENTER_CATALOG_CACHE_KEY,
      JSON.stringify({
        updatedAtMs,
        apps
      })
    )
  } catch {
    // 配额满或隐私模式写失败不阻断前端展示
  }
}

/**
 * 纯函数过滤：按 App Store 合规策略与身份角色计算当前可见的推荐应用列表。
 */
export const filterVisibleRecommendedApps = (params: {
  remoteApps: readonly AppCenterEntry[]
  role?: string
  session?: AppCenterSessionHint
  t?: (key: string) => string
}): RecommendedAppEntry[] => {
  const role = String(params.role ?? '').trim()
  const session = params.session
  const tFn = params.t ?? translate
  const result: RecommendedAppEntry[] = []

  // 1) 内置「湖工游乐场」门禁：App Store 合规策略（more view + module）与角色路由能力同时放行
  const moreAllowedByPolicy =
    session !== undefined
      ? isViewAllowed('more', session) && isModuleAllowed('more', session)
      : isViewAllowed('more') && isModuleAllowed('more')
  const moreAllowedByRole = isViewAllowedForRole('more', role)
  if (moreAllowedByPolicy && moreAllowedByRole) {
    result.push(buildBuiltinPlaygroundEntry(tFn))
  }

  // 2) 远端已审核目录门禁：app_center 视图合规策略放行 + 教师模式过滤 Casdoor OIDC 应用
  const appCenterAllowedByPolicy =
    session !== undefined ? isViewAllowed('app_center', session) : isViewAllowed('app_center')
  const appCenterAllowedByRole = isViewAllowedForRole('app_center', role)
  if (!appCenterAllowedByPolicy || !appCenterAllowedByRole) {
    return result
  }

  const teacherMode = isTeacherRole(role)
  const seenIds = new Set<string>(result.map((item) => item.appId))
  for (const app of params.remoteApps) {
    if (!app || seenIds.has(app.appId)) continue
    if (teacherMode && isCasdoorCatalogApp(app)) continue
    seenIds.add(app.appId)
    result.push(app)
  }

  return result
}

// ─── 模块级共享响应式单例状态（跨组件零闪烁复用 + 生命周期引用计数） ───

const sharedRemoteApps = ref<AppCenterEntry[]>([])
const sharedStatus = ref<'idle' | AppCenterCatalogStatus>('idle')
const sharedLoading = ref(false)
const sharedUpdatedAtMs = ref(0)
const sharedLocaleTick = ref(0)

let cacheHydrated = false
let lastRefreshAttemptAtMs = 0
let inFlightRefresh: Promise<AppCenterCatalogResult | null> | null = null
let activeSubscriberCount = 0
let periodicTimer: ReturnType<typeof setInterval> | null = null
let removeRuntimeListeners: (() => void) | null = null

let activeLoader: () => Promise<AppCenterCatalogResult> = () => loadAppCenterCatalog()
let activeStorageGetter: () => AppCenterCatalogStorageLike | null = resolveDefaultStorage
let activeClock: () => number = () => Date.now()
let activeUrlOptions: AppCenterUrlOptions | undefined

let homeSchoolLoginUnlisten: (() => void) | null = null
let latestHomeStudentId = ''

const ensureHydratedFromCache = (): void => {
  if (cacheHydrated) return
  cacheHydrated = true
  const snapshot = readCachedAppCenterCatalog(activeStorageGetter(), activeUrlOptions)
  if (!snapshot) return
  sharedRemoteApps.value = snapshot.apps
  sharedUpdatedAtMs.value = snapshot.updatedAtMs
  if (snapshot.apps.length > 0) {
    sharedStatus.value = 'remote'
  }
}

const performRefresh = async (options?: {
  force?: boolean
}): Promise<AppCenterCatalogResult | null> => {
  if (inFlightRefresh) {
    return inFlightRefresh
  }
  const nowMs = activeClock()
  if (!options?.force && lastRefreshAttemptAtMs > 0) {
    if (nowMs - lastRefreshAttemptAtMs < APP_CENTER_FOREGROUND_COOLDOWN_MS) {
      return null
    }
  }

  lastRefreshAttemptAtMs = nowMs
  sharedLoading.value = true

  const task = (async (): Promise<AppCenterCatalogResult> => {
    let result: AppCenterCatalogResult
    try {
      result = await activeLoader()
    } catch {
      result = { status: 'error', apps: [], reason: 'network_error' }
    }

    if (result.status === 'remote' || result.status === 'empty') {
      const sanitized: AppCenterEntry[] = []
      const seenIds = new Set<string>()
      for (const entry of result.apps) {
        if (!entry || entry.appId === BUILTIN_PLAYGROUND_APP_ID || seenIds.has(entry.appId)) {
          continue
        }
        if (!canLaunchApp(entry, activeUrlOptions)) continue
        seenIds.add(entry.appId)
        sanitized.push(entry)
      }
      const stamp = activeClock()
      sharedRemoteApps.value = sanitized
      sharedStatus.value = sanitized.length > 0 ? 'remote' : 'empty'
      sharedUpdatedAtMs.value = stamp
      writeCachedAppCenterCatalog(activeStorageGetter(), sanitized, stamp)
    } else {
      // 网络失败或响应畸形：保留现有缓存与已渲染列表，绝不清空导致闪烁
      sharedStatus.value = 'error'
    }

    return result
  })()

  inFlightRefresh = task
  try {
    return await task
  } finally {
    if (inFlightRefresh === task) {
      inFlightRefresh = null
      sharedLoading.value = false
    }
  }
}

const startSharedRuntimeWatchers = (): void => {
  if (periodicTimer === null) {
    periodicTimer = setInterval(() => {
      void performRefresh({ force: true })
    }, APP_CENTER_REFRESH_INTERVAL_MS)
  }

  if (removeRuntimeListeners === null) {
    const cleanups: Array<() => void> = []

    const onForegroundTrigger = () => {
      void performRefresh({ force: false })
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      const onVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
          onForegroundTrigger()
        }
      }
      document.addEventListener('visibilitychange', onVisibilityChange)
      cleanups.push(() => document.removeEventListener('visibilitychange', onVisibilityChange))
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('focus', onForegroundTrigger)
      cleanups.push(() => window.removeEventListener('focus', onForegroundTrigger))

      const onLocaleChanged = () => {
        sharedLocaleTick.value += 1
      }
      window.addEventListener(APP_LOCALE_CHANGED_EVENT, onLocaleChanged)
      cleanups.push(() => window.removeEventListener(APP_LOCALE_CHANGED_EVENT, onLocaleChanged))
    }

    removeRuntimeListeners = () => {
      while (cleanups.length > 0) {
        const fn = cleanups.pop()
        try {
          fn?.()
        } catch {
          // 忽略卸载清理异常
        }
      }
    }
  }
}

const stopSharedRuntimeWatchers = (): void => {
  if (periodicTimer !== null) {
    clearInterval(periodicTimer)
    periodicTimer = null
  }
  if (removeRuntimeListeners !== null) {
    removeRuntimeListeners()
    removeRuntimeListeners = null
  }
}

/** 单测专用：重置共享目录缓存状态、计时器与事件监听，保证用例间隔离确定性 */
export const resetAppCenterCatalogForTest = (): void => {
  stopSharedRuntimeWatchers()
  if (homeSchoolLoginUnlisten) {
    try {
      homeSchoolLoginUnlisten()
    } catch {
      // ignore
    }
    homeSchoolLoginUnlisten = null
  }
  latestHomeStudentId = ''
  activeSubscriberCount = 0
  cacheHydrated = false
  lastRefreshAttemptAtMs = 0
  inFlightRefresh = null
  sharedRemoteApps.value = []
  sharedStatus.value = 'idle'
  sharedLoading.value = false
  sharedUpdatedAtMs.value = 0
  sharedLocaleTick.value = 0
  activeLoader = () => loadAppCenterCatalog()
  activeStorageGetter = resolveDefaultStorage
  activeClock = () => Date.now()
  activeUrlOptions = undefined
}

/** 推荐应用共享动态目录组合函数 */
export const useAppCenterCatalog = (
  options: UseAppCenterCatalogOptions = {}
): UseAppCenterCatalogReturn => {
  if (options.loadCatalog) {
    activeLoader = options.loadCatalog
  } else if (options.urlOptions) {
    const urlOpts = options.urlOptions
    activeLoader = () => loadAppCenterCatalog(urlOpts)
  }
  if (options.storage !== undefined) {
    const customStorage = options.storage
    activeStorageGetter = () => customStorage
  }
  if (options.now) {
    activeClock = options.now
  }
  if (options.urlOptions !== undefined) {
    activeUrlOptions = options.urlOptions
  }

  // 1) 首帧同步水合缓存，彻底消除冷启动空白闪烁
  ensureHydratedFromCache()

  const tFn = options.t ?? translate

  const builtinPlayground = computed<RecommendedAppEntry | null>(() => {
    void sharedLocaleTick.value
    const role = String(readMaybeGetter(options.role) ?? '').trim()
    const session = readMaybeGetter(options.session)
    const allowedByPolicy =
      session !== undefined
        ? isViewAllowed('more', session) && isModuleAllowed('more', session)
        : isViewAllowed('more') && isModuleAllowed('more')
    if (!allowedByPolicy || !isViewAllowedForRole('more', role)) {
      return null
    }
    return buildBuiltinPlaygroundEntry(tFn)
  })

  const visibleApps = computed<RecommendedAppEntry[]>(() => {
    void sharedLocaleTick.value
    return filterVisibleRecommendedApps({
      remoteApps: sharedRemoteApps.value,
      role: readMaybeGetter(options.role),
      session: readMaybeGetter(options.session),
      t: tFn
    })
  })

  let subscribed = false
  const unsubscribe = (): void => {
    if (!subscribed) return
    subscribed = false
    activeSubscriberCount = Math.max(0, activeSubscriberCount - 1)
    if (activeSubscriberCount === 0) {
      stopSharedRuntimeWatchers()
    }
  }

  if (options.autoSubscribe !== false) {
    subscribed = true
    const wasIdle = activeSubscriberCount === 0
    activeSubscriberCount += 1
    if (wasIdle) {
      startSharedRuntimeWatchers()
      // 首个订阅者挂载时立即发起后台静默同步（最新目录覆盖或验证缓存）
      void performRefresh({ force: true })
    }
    if (getCurrentScope()) {
      onScopeDispose(unsubscribe)
    }
  }

  return {
    remoteApps: sharedRemoteApps,
    visibleApps,
    builtinPlayground,
    status: sharedStatus,
    loading: sharedLoading,
    updatedAtMs: sharedUpdatedAtMs,
    refresh: (refreshOpts) => performRefresh({ force: refreshOpts?.force ?? true }),
    stop: unsubscribe
  }
}

const interpolateName = (template: string, name: string): string =>
  template.split('{name}').join(name)

const ensureHomeSchoolLoginBridge = (studentId: string): void => {
  latestHomeStudentId = String(studentId || '').trim()
  if (homeSchoolLoginUnlisten) return
  void subscribeAppCenterSchoolLogin(async ({ appId, requestId, code }) => {
    try {
      const { ensureSchoolLoginOverlayMounted } = await import('../school_login/overlayHost')
      ensureSchoolLoginOverlayMounted()
    } catch {
      // 单测或非浏览器环境跳过 DOM 挂载
    }
    await openSchoolLogin(
      { requestId, code },
      {
        source: 'app-center',
        appId,
        studentId: latestHomeStudentId
      }
    )
  }).then((unlisten) => {
    homeSchoolLoginUnlisten = unlisten
  })
}

/**
 * 推荐应用默认启动处理器（#1407 直达启动；#1408 接入二级详情弹窗前作为首页与搜索的统一打开入口）：
 * - 内置应用（如湖工游乐场）：转发 `navigate(entry.builtinTargetView)`（如 `'more'`）；
 * - 远端已审核应用：二次校验 `canLaunchApp`，桌面 Tauri 打开独立隔离窗口，移动端/异常降级系统浏览器。
 */
export const launchRecommendedApp = async (
  entry: RecommendedAppEntry | null | undefined,
  deps: LaunchRecommendedAppDeps = {}
): Promise<RecommendedAppLaunchOutcome> => {
  if (!entry) return 'invalid'

  if (entry.isBuiltin && entry.builtinTargetView) {
    deps.navigate?.(entry.builtinTargetView)
    return 'builtin'
  }

  const tFn = deps.t ?? translate
  const notify = deps.notify ?? ((msg: string, type = 'info') => showToast(msg, type))

  if (!canLaunchApp(entry)) {
    notify(tFn('appCenter.toast.invalidUrl'), 'error')
    return 'invalid'
  }

  const isDesktop = deps.isDesktopTauri ?? isTauriDesktopRuntime
  const openWindow =
    deps.openWindow ??
    ((payload) =>
      invokeNative('app_center_open_window', {
        appId: payload.appId,
        title: payload.title,
        launchUrl: payload.launchUrl,
        allowedOrigins: payload.allowedOrigins
      }))
  const openExternalUrl = deps.openExternalUrl ?? openExternal

  if (isDesktop()) {
    try {
      if (!deps.openWindow) {
        ensureHomeSchoolLoginBridge(String(deps.studentId || ''))
      }
      await openWindow({
        appId: entry.appId,
        title: entry.name,
        launchUrl: entry.launchUrl,
        allowedOrigins: entry.allowedOrigins
      })
      notify(interpolateName(tFn('appCenter.toast.openedWindow'), entry.name), 'success')
      return 'window'
    } catch {
      // 独立窗口不可用时平滑回落到外部浏览器
    }
  }

  try {
    const ok = await openExternalUrl(entry.launchUrl)
    if (ok) {
      notify(tFn('appCenter.toast.fallbackExternal'), 'info')
      return 'external'
    }
  } catch {
    // 统一在下方提示打开失败
  }

  notify(interpolateName(tFn('appCenter.toast.openFailed'), entry.name), 'error')
  return 'failed'
}
