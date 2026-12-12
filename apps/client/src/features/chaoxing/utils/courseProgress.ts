import type { ChaoxingCourse } from '../types'
import { normalizeCourse } from './normalize'

export type ProgressStatus = 'loading' | 'partial' | 'ready'

const key = (course: ChaoxingCourse) =>
  JSON.stringify([course.courseId, course.clazzId, course.cpi])

/** 只合并同一批次的进度。保留原始对象、搜索结果、渲染批次和已打开的详情。 */
export const mergeCourseProgress = (
  courses: ChaoxingCourse[],
  revision: string,
  result: Record<string, unknown> | null
): ProgressStatus => {
  if (
    result?.success === false || result?.catalog_revision !== revision ||
    result?.progress_deferred === true || !Array.isArray(result?.courses)
  ) return 'partial'

  const updates = new Map<string, ChaoxingCourse>()
  for (const raw of result.courses) {
    if (!raw || typeof raw !== 'object') continue
    const course = normalizeCourse(raw)
    if (course.courseId && course.clazzId) updates.set(key(course), course)
  }
  let partial = result.progress_partial === true
  for (const row of courses) {
    const progress = updates.get(key(row))
    if (!progress || progress.progressUnknown) {
      row.progressUnknown = true
      partial = true
      continue
    }
    row.progressUnknown = false
    row.progressRate = progress.progressRate
    row.progressText = progress.progressText
    row.pendingCount = progress.pendingCount
  }
  return partial ? 'partial' : 'ready'
}
