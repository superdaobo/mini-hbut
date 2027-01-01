import { invokeNative, isTauriDesktopRuntime, isTauriMobileRuntime } from '../../platform/native'
import { openExternal } from '../../utils/external_link'
import { canLaunchApp, type AppCenterEntry } from './appCatalog'
import { beginCatalogLaunch, verifiedForLaunch } from './launchContext'

export const REMOTE_PLAYGROUND_APP_ID = 'mini-hbut-playground'
export const BUILTIN_PLAYGROUND_APP_ID = 'builtin-hbut-playground'

export type AppCenterLaunchOutcome = 'window' | 'browser-tab' | 'external' | 'invalid' | 'failed'

export interface AppCenterOpenWindowPayload {
  appId: string
  title: string
  launchUrl: string
  allowedOrigins: string[]
  studentId?: string
  sdkVersion?: 2
  expectedAccount?: string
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
  // 仅允许启动云端目录条目：拒绝本地内置卡及任何伪造内置路由的条目
  if (
    (entry as { isBuiltin?: boolean }).isBuiltin ||
    entry.source === 'builtin' ||
    entry.loginMode === 'builtin' ||
    entry.appId === BUILTIN_PLAYGROUND_APP_ID
  ) {
    notify(t('appCenter.toast.invalidUrl'), 'error')
    return 'invalid'
  }
  const effectiveEntry: AppCenterEntry = entry
  if (!canLaunchApp(effectiveEntry)) {
    notify(t('appCenter.toast.invalidUrl'), 'error')
    return 'invalid'
  }
  const sid = context.desktopStudentId?.()?.trim()
  const opened = beginCatalogLaunch(entry.appId, sid)
  // 湖工游乐场进入零 Tauri IPC 原生受控容器（#1536）：桌面与移动端都在 App 内全屏
  // 加载精确 HTTPS 游乐场域名；仅非 Tauri 纯 Web 环境保留系统浏览器外部打开。
  if (effectiveEntry.appId === REMOTE_PLAYGROUND_APP_ID) {
    const isNativeTauri =
      (context.isDesktopTauri ?? isTauriDesktopRuntime)() ||
      (context.isMobileTauri ?? isTauriMobileRuntime)()
    if (isNativeTauri) {
      const openContainer =
        context.openMiniAppContainer ??
        ((args: AppCenterOpenWindowPayload) => invokeNative('mini_app_open', { ...args }))
      try {
        const result = await openContainer({
          appId: REMOTE_PLAYGROUND_APP_ID,
          title: entry.name || '湖工游乐场',
          launchUrl: effectiveEntry.launchUrl,
          allowedOrigins: [...effectiveEntry.allowedOrigins],
          ...(sid ? { studentId: sid } : {})
        })
        if (result && typeof result === 'object' && 'ok' in result && result.ok === false) {
          throw new Error('container rejected')
        }
        opened(result, 'mini-app-playground')
        return 'window'
      } catch {
        notify(t('appCenter.toast.openFailed').split('{name}').join(effectiveEntry.name), 'error')
        return 'failed'
      }
    }
    try {
      if (await (context.openExternalUrl ?? openExternal)(effectiveEntry.launchUrl)) return 'external'
    } catch { /* keep the directory available on failure */ }
    notify(t('appCenter.toast.openFailed').split('{name}').join(effectiveEntry.name), 'error')
    return 'failed'
  }
  const payload: AppCenterOpenWindowPayload = {
    appId: entry.appId, title: entry.name, launchUrl: entry.launchUrl, allowedOrigins: [...entry.allowedOrigins]
  }
  const open = context.openWindow ?? (args => invokeNative('app_center_open_window', { ...args }))
  if ((context.isMobileTauri ?? isTauriMobileRuntime)()) {
    // 目录标记只用于选择入口。宿主另行查验当前账号和最新目录，绝不把账号交给网页。
    const controlled = entry.sdkVersion === 2 && verifiedForLaunch(sid)
    if (controlled) {
      payload.sdkVersion = 2
      payload.expectedAccount = sid
    }
    try {
      const result = await open(payload)
      if (result && typeof result === 'object' && 'ok' in result && result.ok === true) {
        if (controlled && 'launchId' in result && typeof result.launchId === 'string' &&
            /^[a-f0-9]{32}$/.test(result.launchId)) {
          opened(result, 'app-center-' + entry.appId)
          return 'window'
        }
        // 旧宿主或不支持独立存储的系统浏览器页没有受控回跳资格。
        return 'browser-tab'
      }
    } catch {
      // A missing provider or rejection keeps the current view visible. Only the
      // separate browser action can take the user out of the app on mobile.
    }
    notify(t('appCenter.toast.tabUnavailable'), 'warning')
    return 'failed'
  }
  const withName = (key: string) => t(key).split('{name}').join(entry.name)
  if ((context.isDesktopTauri ?? isTauriDesktopRuntime)()) {
    if (sid) payload.studentId = sid
    try {
      const result = await open(payload)
      if (result && typeof result === 'object' && 'ok' in result && result.ok === false) {
        notify(withName('appCenter.toast.openFailed'), 'error')
        return 'failed'
      }
      opened(result, 'app-center-' + entry.appId)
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
