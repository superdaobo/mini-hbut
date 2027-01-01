import { useAuthStore } from '../../stores/auth'

// 只在主应用内存中关联目录点击、原生开窗结果和宿主拦截的请求。网址和 UA 不参与判断。
const intercepted = new WeakSet<object>()
let generation = 0
let recent: { appId: string; studentId: string; started: number } | undefined

export function markIntercepted(request: object) {
  intercepted.add(request)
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
      recent = { appId, studentId: sid, started }
    }
  }
}

export function consumeCatalogLaunch(request: object, appId: string, studentId: string): boolean {
  const launch = recent
  recent = undefined
  generation++
  if (!intercepted.delete(request) || !launch || launch.appId !== appId ||
      launch.studentId !== studentId || performance.now() - launch.started > 30_000) return false
  try {
    const auth = useAuthStore()
    return !auth.isTeacher && auth.verifiedStudentId === studentId
  } catch {
    return false
  }
}
