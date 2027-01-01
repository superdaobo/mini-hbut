import { useAuthStore } from '../../stores/auth'

// 只在主应用内存中关联目录点击、原生开窗结果和宿主拦截的请求。网址和 UA 不参与判断。
const intercepted = new WeakMap<object, { launchId: string; fromClick: boolean }>()
let generation = 0
let recent: { appId: string; studentId: string; started: number; launchId: string } | undefined

export function markIntercepted(request: object, launchId: unknown, fromClick: boolean) {
  if (launchId === undefined && fromClick) launchId = ''
  if (launchId === '' || (typeof launchId === 'string' && /^[a-f0-9]{32}$/.test(launchId))) {
    intercepted.set(request, { launchId, fromClick })
  }
}

export function mobileLaunchId(request: object) {
  return intercepted.get(request)?.launchId || ''
}

export function verifiedForLaunch(studentId?: string): boolean {
  try {
    const auth = useAuthStore()
    return !!studentId && !auth.isTeacher && auth.verifiedStudentId === studentId
  } catch {
    return false
  }
}

export function beginCatalogLaunch(appId: string, studentId?: string) {
  const id = ++generation
  const started = performance.now()
  recent = undefined
  const sid = studentId?.trim()
  return (result: unknown, label: string) => {
    if (generation !== id || !sid || !result || typeof result !== 'object') return
    const opened = result as Record<string, unknown>
    if (opened.ok === true && opened.windowLabel === label && opened.reused === false) {
      recent = { appId, studentId: sid, started, launchId: String(opened.launchId ?? '') }
    }
  }
}

export function consumeCatalogLaunch(request: object, appId: string, studentId: string): boolean {
  const launch = recent
  recent = undefined
  generation++
  const event = intercepted.get(request)
  intercepted.delete(request)
  if (!event?.fromClick || !launch || event.launchId !== launch.launchId || launch.appId !== appId ||
      launch.studentId !== studentId || performance.now() - launch.started > 30_000) return false
  return verifiedForLaunch(studentId)
}
