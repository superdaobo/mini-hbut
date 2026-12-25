import { allowsInAppGithubUpdater, isHotUpdateAllowed } from '../config/app_store_policy'
import { invokeNative, isTauriRuntime, signalShellRendered } from '../platform/native'
import { t } from './app_i18n'
import { isBackgroundNetworkAllowed } from './privacy_consent'
import { isTestAccountSession } from './test_account.js'
import { showToast } from './toast'
import { isWebsiteDemoBuild } from './website_demo_boot.js'

interface Report {
  active: number | null
  pending: number | null
  failed: number | null
  revoked: boolean
  unavailable: boolean
}

const automaticInterval = 15 * 60 * 1000
let lastCheck = 0
let inFlight: Promise<Report | null> | undefined
let announced = ''

function supported(): boolean {
  return import.meta.env.VITE_DIRECT_HOTFIX === '1' && isTauriRuntime() &&
    !isWebsiteDemoBuild() && allowsInAppGithubUpdater() && isHotUpdateAllowed()
}

// 只做本地确认。等待真实视图完成两帧绘制，启动页、空容器和渲染错误页不能使试运行转正。
export function confirmAfterFirstPaint(): void {
  if (!supported()) return
  const deadline = performance.now() + 7000
  const frameReady = () => {
    const root = document.querySelector('#app main.app-shell .view-transition-root')
    const view = root?.firstElementChild
    return !!view && !!view.childElementCount && view.getBoundingClientRect().height > 0 &&
      !document.querySelector('#native-splash, #app .splash-root, #app .view-error-boundary')
  }
  const check = () => {
    if (performance.now() > deadline) return
    if (!frameReady()) {
      window.setTimeout(check, 120)
      return
    }
    window.requestAnimationFrame(() => {
      if (frameReady()) void signalShellRendered().catch(() => {})
      else check()
    })
  }
  window.requestAnimationFrame(check)
}

function permitted(): boolean {
  return supported() && !isTestAccountSession() && isBackgroundNetworkAllowed()
}

export function shellMessage(report: Report | null): string {
  if (!report) return ''
  if (report.revoked) return 'update.hotfix.revoked'
  if (report.pending) return 'update.hotfix.pending'
  if (report.failed) return 'update.hotfix.failed'
  if (report.unavailable) return 'update.hotfix.unavailable'
  return report.active ? 'update.hotfix.active' : ''
}

export async function checkShellHotfix(manual = false): Promise<Report | null> {
  if (!permitted()) return null
  if (inFlight) return inFlight
  const now = Date.now()
  if (!manual && lastCheck && now >= lastCheck && now - lastCheck < automaticInterval) return null
  lastCheck = now
  inFlight = invokeNative<Report | null>('shell_hotfix', { action: 'check' })
    .catch(() => null)
    .finally(() => { inFlight = undefined })
  return inFlight
}

export function autoCheckShellHotfix(): void {
  if (document.visibilityState === 'hidden') return
  void checkShellHotfix().then(report => {
    if (!report || !permitted() || (!report.revoked && !report.pending)) return
    const key = shellMessage(report)
    const id = key + '/' + (report.pending ?? report.active)
    if (id === announced) return
    announced = id
    showToast(t(key), 'info', 5000)
  })
}
