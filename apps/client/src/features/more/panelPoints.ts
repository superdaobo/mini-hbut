import { DEFAULT_GAME_PLATFORM_API_BASE, LOCAL_ERROR_CODES } from '../../utils/game_center/base'
import { fetchPointsDailyTasks, fetchPointsWallet } from '../../utils/game_center/points'
import { triggerSilentIdentityBootstrap } from '../../utils/identity_silent_session'
import { isLocalModuleBridgePreviewUrl, isLocalModuleContentOrigin } from '../../utils/more_modules.js'

export type PanelSnapshot =
  | { status: 'ok', wallet: { level: number, coin_balance: number }, tasks: { completed: number, total: number } | null }
  | { status: 'login_required' | 'auth_unavailable' | 'network_error' | 'feature_disabled' }

export function isOfficialPanel(src: string, origin: string): boolean {
  try {
    const url = new URL(src)
    if (origin !== url.origin || url.username || url.password) return false
    if (origin === 'https://hbut.6661111.xyz') {
      return /^\/modules\/[^/]+\/more_panel\/[^/]+\//.test(url.pathname)
    }
    return isLocalModuleContentOrigin(origin) && isLocalModuleBridgePreviewUrl(src) &&
      /^\/module_bundle\/content\/[^/]+\/more_panel\/[^/]+\//.test(url.pathname)
  } catch {
    return false
  }
}

/** 为本地兼容面板和远程消息桥提供完全相同的只读、脱敏结果。 */
export async function readPanelPoints(
  apiBase: string,
  account: string,
  current: () => boolean
): Promise<PanelSnapshot | null> {
  if (!current()) return null
  if (!account) return { status: 'login_required' }
  const options = { apiBase: apiBase || DEFAULT_GAME_PLATFORM_API_BASE }
  const request = () => Promise.allSettled([
    fetchPointsWallet(options), fetchPointsDailyTasks(options)
  ] as const)

  let [wallet, daily] = await request()
  if (!current()) return null
  // 教务已在线但首次静默认证失败或未运行。只补一次，复用同账号在途任务。
  if (wallet.status === 'rejected' && wallet.reason?.code === LOCAL_ERROR_CODES.authMissing) {
    const restored = await triggerSilentIdentityBootstrap(account, 'more-panel')
    if (!current()) return null
    if (restored) [wallet, daily] = await request()
    if (!current()) return null
  }
  if (wallet.status === 'rejected') {
    const { httpStatus, code } = wallet.reason ?? {}
    if (code === 'FEATURE_DISABLED' || httpStatus === 404) return { status: 'feature_disabled' }
    if (httpStatus === 401 || httpStatus === 403 || code === LOCAL_ERROR_CODES.authMissing) {
      return { status: 'auth_unavailable' }
    }
    return { status: 'network_error' }
  }
  const tasks = daily.status === 'fulfilled' ? daily.value.tasks : null
  return {
    status: 'ok',
    wallet: { level: wallet.value.level, coin_balance: wallet.value.coinBalance },
    tasks: tasks ? { completed: tasks.filter(task => task.completed).length, total: tasks.length } : null
  }
}
