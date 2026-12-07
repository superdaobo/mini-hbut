/**
 * 课表远端缓存失效协调器（用于选课/退课等跨页面变更通知 KeepAlive 缓存中的课表与首页）。
 * 采用按账号单调递增的进程内修订号 + window 事件双通道：
 * - 活跃页面可通过事件立即响应；
 * - KeepAlive 休眠页面在 onActivated 时比对修订号，确保不漏刷新。
 */
export const SCHEDULE_INVALIDATED_EVENT = 'hbu-schedule-invalidated'

let invalidationSeq = 0
const invalidationRevisionByStudent = new Map<string, number>()

const normalizeSid = (studentId: unknown): string => String(studentId || '').trim()

export const markScheduleInvalidated = (studentId: unknown, reason = 'course-selection'): number => {
  const sid = normalizeSid(studentId)
  if (!sid) return 0
  const next = ++invalidationSeq
  invalidationRevisionByStudent.set(sid, next)
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent(SCHEDULE_INVALIDATED_EVENT, {
        detail: { studentId: sid, revision: next, reason }
      })
    )
  }
  return next
}

export const getScheduleInvalidationRevision = (studentId: unknown): number => {
  const sid = normalizeSid(studentId)
  if (!sid) return 0
  return invalidationRevisionByStudent.get(sid) || 0
}
