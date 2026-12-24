import { invokeNative, isTauriDesktopRuntime, isTauriMobileRuntime } from '../../platform/native'
import { openExternal } from '../../utils/external_link'
import { canLaunchApp, type AppCenterEntry } from './appCatalog'

export type AppCenterLaunchOutcome = 'window' | 'browser-tab' | 'external' | 'invalid' | 'failed'

export interface AppCenterOpenWindowPayload {
  appId: string
  title: string
  launchUrl: string
  allowedOrigins: string[]
  studentId?: string
}

export interface AppLaunchServices {
  isDesktopTauri?: () => boolean
  isMobileTauri?: () => boolean
  openWindow?: (payload: AppCenterOpenWindowPayload) => Promise<unknown>
  openMiniAppContainer?: (payload: AppCenterOpenWindowPayload) => Promise<unknown>
  openExternalUrl?: (url: string) => Promise<boolean>
}

interface LaunchContext extends AppLaunchServices {
  t: (key: string) => string
  notify: (message: string, type: 'info' | 'success' | 'warning' | 'error') => void
  desktopStudentId?: () => string | undefined
}

/** Both the home recommendations and the catalog use this after checking visibility and role. */
export async function launchApprovedApp(
  entry: AppCenterEntry,
  context: LaunchContext
): Promise<AppCenterLaunchOutcome> {
  const { t, notify } = context
  if (!canLaunchApp(entry)) {
    notify(t('appCenter.toast.invalidUrl'), 'error')
    return 'invalid'
  }
  // 湖工游乐场进入零 Tauri IPC 原生受控容器（#1536）：桌面与移动端都在 App 内全屏
  // 加载精确 HTTPS 游乐场域名；仅非 Tauri 纯 Web 环境保留系统浏览器外部打开。
  if (entry.appId === 'mini-hbut-playground') {
    const isNativeTauri =
      (context.isDesktopTauri ?? isTauriDesktopRuntime)() ||
      (context.isMobileTauri ?? isTauriMobileRuntime)()
    if (isNativeTauri) {
      const openContainer =
        context.openMiniAppContainer ??
        ((args: AppCenterOpenWindowPayload) => invokeNative('mini_app_open', { ...args }))
      try {
        const result = await openContainer({
          appId: entry.appId,
          title: entry.name || '湖工游乐场',
          launchUrl: entry.launchUrl,
          allowedOrigins: [...entry.allowedOrigins],
          ...(context.desktopStudentId?.() ? { studentId: context.desktopStudentId() } : {})
        })
        if (result && typeof result === 'object' && 'ok' in result && result.ok === false) {
          throw new Error('container rejected')
        }
        return 'window'
      } catch {
        notify(t('appCenter.toast.openFailed').split('{name}').join(entry.name), 'error')
        return 'failed'
      }
    }
    try {
      if (await (context.openExternalUrl ?? openExternal)(entry.launchUrl)) return 'external'
    } catch { /* keep the directory available on failure */ }
    notify(t('appCenter.toast.openFailed').split('{name}').join(entry.name), 'error')
    return 'failed'
  }
  const payload: AppCenterOpenWindowPayload = {
    appId: entry.appId, title: entry.name, launchUrl: entry.launchUrl, allowedOrigins: [...entry.allowedOrigins]
  }
  const open = context.openWindow ?? (args => invokeNative('app_center_open_window', { ...args }))
  if ((context.isMobileTauri ?? isTauriMobileRuntime)()) {
    try {
      const result = await open(payload)
      if (result && typeof result === 'object' && 'ok' in result && result.ok === true) return 'browser-tab'
    } catch {
      // A missing provider or rejection keeps the details visible. Only the
      // separate browser action can take the user out of the app on mobile.
    }
    notify(t('appCenter.toast.tabUnavailable'), 'warning')
    return 'failed'
  }
  const withName = (key: string) => t(key).split('{name}').join(entry.name)
  if ((context.isDesktopTauri ?? isTauriDesktopRuntime)()) {
    const sid = context.desktopStudentId?.()?.trim()
    if (sid) payload.studentId = sid
    try {
      await open(payload)
      notify(withName('appCenter.toast.openedWindow'), 'success')
      return 'window'
    } catch {
      // Older desktop hosts may not implement the isolated window command.
    }
  }
  try {
    if (await (context.openExternalUrl ?? openExternal)(entry.launchUrl)) {
      notify(t('appCenter.toast.fallbackExternal'), 'info')
      return 'external'
    }
  } catch {
    // Show the same failure for an explicit rejection or unavailable browser.
  }
  notify(withName('appCenter.toast.openFailed'), 'error')
  return 'failed'
}
