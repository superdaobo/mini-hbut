// src/features/appCenter/appCenterController.ts
//
// Issue #1253：应用中心独立页面的控制器逻辑（纯 TypeScript，不依赖 DOM）。
// 职责：
//   - 拉取已审核应用目录（三态：remote / empty / error）；
//   - 点击「打开应用」：校验 canLaunchApp → 桌面端调 invokeNative('app_center_open_window')，
//     命令不可用或非桌面端平滑降级为系统浏览器 openExternal 并给出授权确认提示；
//   - 生产环境由 NotificationCoordinator 全局常驻监听 `app-center://school-login-request`
//     （避免切走页面卸载丢单或重复触发）；仅在测试显式注入 `listenSchoolLoginEvent` 时局部监听；
//   - 同步与撤销当前学号的「已记住自动授权」偏好。

import { ref, type Ref } from 'vue'

import { isAppCenterEntryAllowedForRole } from '../../config/role_capabilities'
import { invokeNative, isTauriDesktopRuntime, isTauriRuntime } from '../../platform/native'
import { SCHOOL_LOGIN_CODE_PATTERN, SCHOOL_LOGIN_REQUEST_ID_PATTERN } from '../../platform/deep_link'
import { openExternal } from '../../utils/external_link'
import { showToast } from '../../utils/toast'
import {
  openSchoolLogin,
  parseSchoolLoginText,
  type OpenSchoolLoginOptions,
  type SchoolLoginRequestRef
} from '../school_login/schoolLoginStore'
import {
  canLaunchApp,
  loadAppCenterCatalog,
  type AppCenterCatalogResult,
  type AppCenterCatalogStatus,
  type AppCenterEntry,
  type RecommendedAppEntry
} from './appCatalog'
import { BUILTIN_PLAYGROUND_APP_ID } from './useAppCenterCatalog'
import {
  REMEMBERED_APPS_CHANGED_EVENT,
  forgetAppLogin,
  listRememberedAppLogins,
  type RememberedAppsStorageLike
} from './rememberedApps'

/** 独立子窗口拦截到 minihbut://school-login 深链时向主窗口派发的 Tauri 事件名 */
export const APP_CENTER_SCHOOL_LOGIN_EVENT = 'app-center://school-login-request'

export type AppCenterViewStatus = 'loading' | AppCenterCatalogStatus
export type AppCenterLaunchOutcome = 'window' | 'external' | 'invalid' | 'failed'

export interface ParsedAppCenterLoginEvent {
  request: SchoolLoginRequestRef
  appId: string
}

export interface AppCenterOpenWindowPayload {
  appId: string
  title: string
  launchUrl: string
  allowedOrigins: string[]
  studentId?: string
}

export interface AppCenterControllerDeps {
  getStudentId: () => string
  getRole?: () => string
  t: (key: string) => string
  loadCatalog?: () => Promise<AppCenterCatalogResult>
  isDesktopTauri?: () => boolean
  isTauri?: () => boolean
  openWindow?: (payload: AppCenterOpenWindowPayload) => Promise<unknown>
  openExternalUrl?: (url: string) => Promise<boolean>
  listenSchoolLoginEvent?: (handler: (payload: unknown) => void) => Promise<() => void>
  triggerSchoolLogin?: (
    request: SchoolLoginRequestRef,
    options: OpenSchoolLoginOptions
  ) => Promise<void>
  notify?: (message: string, type?: 'info' | 'success' | 'warning' | 'error') => void
  storage?: RememberedAppsStorageLike
}

export interface AppCenterController {
  loading: Ref<boolean>
  status: Ref<AppCenterViewStatus>
  apps: Ref<AppCenterEntry[]>
  errorReason: Ref<string>
  openingAppId: Ref<string>
  rememberedIds: Ref<Set<string>>
  failedIconIds: Ref<Set<string>>
  isRemembered: (appId: string) => boolean
  hasFailedIcon: (appId: string) => boolean
  markIconFailed: (appId: string) => void
  syncRemembered: () => void
  refreshCatalog: (showRefreshedToast?: boolean) => Promise<void>
  launchApp: (entry: AppCenterEntry) => Promise<AppCenterLaunchOutcome>
  revokeRemember: (entry: AppCenterEntry) => void
  mount: () => Promise<void>
  unmount: () => void
}

/** 从应用 launchUrl 提取展示用 host（仅用于卡片辅助展示，失败返回空串） */
export const extractDisplayHost = (launchUrl: string): string => {
  try {
    return new URL(launchUrl).host
  } catch {
    return ''
  }
}

/** 判断应用是否使用校园统一身份（Casdoor）认证 */
export const isCasdoorApp = (entry: Pick<AppCenterEntry, 'source' | 'loginMode'>): boolean =>
  entry.source === 'casdoor' || entry.loginMode === 'casdoor_oidc'

const PLAYGROUND_SEARCH_ALIASES = '湖工游乐场 游乐场 小游戏 积分 漂流瓶 arcade playground'

/**
 * 应用中心列表搜索过滤（纯函数，支持多关键词与内置游乐场别名匹配）。
 */
export const filterAppsBySearchQuery = <T extends RecommendedAppEntry>(
  apps: readonly T[],
  rawQuery: string
): T[] => {
  const normalized = String(rawQuery || '')
    .trim()
    .toLowerCase()
  if (!normalized) return [...apps]
  const tokens = normalized.split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return [...apps]

  return apps.filter((entry) => {
    const isBuiltin = Boolean(entry.isBuiltin) || entry.appId === BUILTIN_PLAYGROUND_APP_ID
    const haystack = [
      entry.name,
      entry.description,
      entry.appId,
      extractDisplayHost(entry.launchUrl),
      isBuiltin ? PLAYGROUND_SEARCH_ALIASES : ''
    ]
      .join(' ')
      .toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
}

/**
 * 解析独立子窗口发来的 `app-center://school-login-request` 事件载荷。
 *
 * 兼容两种结构：
 * 1) `{ url | rawUrl | raw_url | deepLink | deep_link | href, appId | app_id }`
 * 2) `{ requestId | request_id, code, appId | app_id }`（同样过严格形状校验）
 * 3) 纯 `minihbut://school-login?...` 字符串（此时 appId 置空，主弹窗强制人工确认）
 */
export const parseAppCenterLoginEventPayload = (
  payload: unknown
): ParsedAppCenterLoginEvent | null => {
  if (typeof payload === 'string') {
    const parsed = parseSchoolLoginText(payload)
    return parsed ? { request: parsed, appId: '' } : null
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null
  }
  const obj = payload as Record<string, unknown>
  const appId = String(obj.appId ?? obj.app_id ?? '').trim()

  const rawUrlCandidate =
    obj.url ?? obj.rawUrl ?? obj.raw_url ?? obj.deepLink ?? obj.deep_link ?? obj.href
  if (typeof rawUrlCandidate === 'string' && rawUrlCandidate.trim() !== '') {
    const parsed = parseSchoolLoginText(rawUrlCandidate)
    return parsed ? { request: parsed, appId } : null
  }

  const requestId = String(obj.requestId ?? obj.request_id ?? '').trim()
  const code = String(obj.code ?? '').trim()
  if (
    SCHOOL_LOGIN_REQUEST_ID_PATTERN.test(requestId) &&
    SCHOOL_LOGIN_CODE_PATTERN.test(code)
  ) {
    return { request: { requestId, code }, appId }
  }
  return null
}

const interpolate = (template: string, params: Record<string, string>): string => {
  let out = template
  for (const [key, val] of Object.entries(params)) {
    out = out.split(`{${key}}`).join(val)
  }
  return out
}

const defaultTriggerSchoolLogin = async (
  request: SchoolLoginRequestRef,
  options: OpenSchoolLoginOptions
): Promise<void> => {
  // 延迟按需加载 overlayHost（其内部引用 .vue SFC），避免 Node 单测环境触发 .vue 解析
  try {
    const { ensureSchoolLoginOverlayMounted } = await import('../school_login/overlayHost')
    ensureSchoolLoginOverlayMounted()
  } catch {
    // 非浏览器或单测环境跳过 DOM 挂载
  }
  await openSchoolLogin(request, options)
}

export const createAppCenterController = (deps: AppCenterControllerDeps): AppCenterController => {
  const loading = ref(false)
  const status = ref<AppCenterViewStatus>('loading')
  const apps = ref<AppCenterEntry[]>([])
  const errorReason = ref('')
  const openingAppId = ref('')
  const rememberedIds = ref<Set<string>>(new Set())
  const failedIconIds = ref<Set<string>>(new Set())

  let disposed = false
  let unlistenTauriEvent: (() => void) | null = null
  let removeRememberedListener: (() => void) | null = null

  const notify = deps.notify ?? ((msg: string, type = 'info') => showToast(msg, type))
  const loadCatalog = deps.loadCatalog ?? (() => loadAppCenterCatalog())
  const isDesktopTauri = deps.isDesktopTauri ?? isTauriDesktopRuntime
  const isTauri = deps.isTauri ?? isTauriRuntime
  const openWindow =
    deps.openWindow ??
    ((payload: AppCenterOpenWindowPayload) =>
      invokeNative('app_center_open_window', {
        appId: payload.appId,
        title: payload.title,
        launchUrl: payload.launchUrl,
        allowedOrigins: payload.allowedOrigins,
        studentId: String(payload.studentId ?? deps.getStudentId() ?? '').trim() || undefined
      }))
  const openExternalUrl = deps.openExternalUrl ?? openExternal
  const customListenSchoolLoginEvent =
    typeof deps.listenSchoolLoginEvent === 'function' ? deps.listenSchoolLoginEvent : null
  const triggerSchoolLogin = deps.triggerSchoolLogin ?? defaultTriggerSchoolLogin

  const syncRemembered = (): void => {
    const sid = String(deps.getStudentId() || '').trim()
    if (!sid) {
      rememberedIds.value = new Set()
      return
    }
    const items = listRememberedAppLogins(sid, deps.storage)
    rememberedIds.value = new Set(items.map((item) => item.appId))
  }

  const isRemembered = (appId: string): boolean => rememberedIds.value.has(appId)
  const hasFailedIcon = (appId: string): boolean => failedIconIds.value.has(appId)
  const markIconFailed = (appId: string): void => {
    if (!appId || failedIconIds.value.has(appId)) return
    const next = new Set(failedIconIds.value)
    next.add(appId)
    failedIconIds.value = next
  }

  const refreshCatalog = async (showRefreshedToast = false): Promise<void> => {
    if (loading.value) return
    loading.value = true
    if (apps.value.length === 0) {
      status.value = 'loading'
    }
    errorReason.value = ''
    try {
      const result = await loadCatalog()
      if (disposed) return
      const currentRole = deps.getRole ? deps.getRole() : undefined
      const filteredApps =
        currentRole !== undefined
          ? result.apps.filter((item) => isAppCenterEntryAllowedForRole(item, currentRole))
          : result.apps
      apps.value = filteredApps
      status.value =
        result.status === 'remote' && filteredApps.length === 0 ? 'empty' : result.status
      errorReason.value = result.reason || ''
      syncRemembered()
      if (showRefreshedToast && result.status !== 'error') {
        notify(deps.t('appCenter.toast.refreshed'), 'success')
      }
    } finally {
      if (!disposed) {
        loading.value = false
      }
    }
  }

  const fallbackToExternalBrowser = async (
    entry: AppCenterEntry
  ): Promise<AppCenterLaunchOutcome> => {
    try {
      const ok = await openExternalUrl(entry.launchUrl)
      if (ok) {
        notify(deps.t('appCenter.toast.fallbackExternal'), 'info')
        return 'external'
      }
    } catch {
      // 外部打开失败统一提示
    }
    notify(interpolate(deps.t('appCenter.toast.openFailed'), { name: entry.name }), 'error')
    return 'failed'
  }

  const launchApp = async (entry: AppCenterEntry): Promise<AppCenterLaunchOutcome> => {
    if (deps.getRole && !isAppCenterEntryAllowedForRole(entry, deps.getRole())) {
      notify(deps.t('appCenter.toast.roleRestricted'), 'warning')
      return 'invalid'
    }
    if (!canLaunchApp(entry)) {
      notify(deps.t('appCenter.toast.invalidUrl'), 'error')
      return 'invalid'
    }
    if (openingAppId.value === entry.appId) return 'window'
    openingAppId.value = entry.appId
    try {
      if (isDesktopTauri()) {
        try {
          await openWindow({
            appId: entry.appId,
            title: entry.name,
            launchUrl: entry.launchUrl,
            allowedOrigins: entry.allowedOrigins
          })
          notify(interpolate(deps.t('appCenter.toast.openedWindow'), { name: entry.name }), 'success')
          return 'window'
        } catch {
          // 独立窗口命令未注册（并行任务未合入或受限环境）时平滑降级到系统浏览器
          return await fallbackToExternalBrowser(entry)
        }
      }
      return await fallbackToExternalBrowser(entry)
    } finally {
      if (!disposed && openingAppId.value === entry.appId) {
        openingAppId.value = ''
      }
    }
  }

  const revokeRemember = (entry: AppCenterEntry): void => {
    const sid = String(deps.getStudentId() || '').trim()
    if (!sid) return
    const removed = forgetAppLogin(sid, entry.appId, deps.storage)
    syncRemembered()
    if (removed) {
      notify(interpolate(deps.t('appCenter.toast.revokedRemember'), { name: entry.name }), 'success')
    }
  }

  const handleSchoolLoginEventPayload = (payload: unknown): void => {
    if (disposed) return
    const parsed = parseAppCenterLoginEventPayload(payload)
    if (!parsed) return
    const sid = String(deps.getStudentId() || '').trim()
    void triggerSchoolLogin(parsed.request, {
      source: 'app-center',
      appId: parsed.appId,
      studentId: sid
    }).finally(() => {
      if (!disposed) syncRemembered()
    })
  }

  const mount = async (): Promise<void> => {
    disposed = false
    syncRemembered()

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      const onRememberedChanged = () => syncRemembered()
      window.addEventListener(REMEMBERED_APPS_CHANGED_EVENT, onRememberedChanged)
      removeRememberedListener = () =>
        window.removeEventListener(REMEMBERED_APPS_CHANGED_EVENT, onRememberedChanged)
    }

    // #1410：生产环境由 NotificationCoordinator 全局监听 app-center://school-login-request，
    // 仅当调用方（如单元测试）显式注入 listenSchoolLoginEvent 时才挂载局部监听，避免重复消费。
    const listenTask =
      customListenSchoolLoginEvent && isTauri()
        ? customListenSchoolLoginEvent(handleSchoolLoginEventPayload)
            .then((unlisten) => {
              if (disposed) {
                try {
                  unlisten()
                } catch {
                  // 忽略清理异常
                }
                return
              }
              unlistenTauriEvent = unlisten
            })
            .catch(() => {
              // 非桌面端或事件通道不可用时静默忽略
            })
        : Promise.resolve()

    await Promise.all([refreshCatalog(false), listenTask])
  }

  const unmount = (): void => {
    disposed = true
    if (unlistenTauriEvent) {
      try {
        unlistenTauriEvent()
      } catch {
        // 忽略清理异常
      }
      unlistenTauriEvent = null
    }
    if (removeRememberedListener) {
      try {
        removeRememberedListener()
      } catch {
        // 忽略清理异常
      }
      removeRememberedListener = null
    }
  }

  return {
    loading,
    status,
    apps,
    errorReason,
    openingAppId,
    rememberedIds,
    failedIconIds,
    isRemembered,
    hasFailedIcon,
    markIconFailed,
    syncRemembered,
    refreshCatalog,
    launchApp,
    revokeRemember,
    mount,
    unmount
  }
}
