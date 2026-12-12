/**
 * 仅保留本次会话里最近一次可信待办的数量和最近截止时间。
 * 不保存课程名称、任务 ID、跳转地址，也不让首页为此发起网络请求。
 */
export interface StudyDeadline {
  kind: 'work' | 'exam'
  count: number
  nearest: number
  sampledAt: number
}

interface Section {
  success: boolean
  items: ReadonlyArray<{ deadline_ms: number | null; finished: boolean }>
  failed_courses?: number
  cache_stale?: boolean
  cache_age_seconds?: number
}

const ttl = 10 * 60_000
const day = 24 * 60 * 60_000
let generation = 0
let saved: { owner: string; demo: boolean; deadlines: StudyDeadline[] } | null = null

export function resetStudyDeadlines() {
  generation++
  saved = null
}

export function liveDeadlines(values: readonly StudyDeadline[], now: number) {
  return values.filter(item => item.nearest > now && now >= item.sampledAt && now - item.sampledAt < ttl)
}

export function readStudyDeadlines(sid: string, demo: boolean, now: number): StudyDeadline[] {
  if (!saved || !sid || saved.owner !== sid || saved.demo !== demo) return []
  return liveDeadlines(saved.deadlines, now).map(item => ({ ...item }))
}

function summarize(kind: StudyDeadline['kind'], section: Section, now: number): StudyDeadline | null {
  const age = section.cache_age_seconds
  if (section.success !== true || section.failed_courses !== 0 || section.cache_stale !== false ||
      typeof age !== 'number' || !Number.isSafeInteger(age) || age < 0 || age * 1000 >= ttl) return null
  const value = { kind, count: 0, nearest: Infinity, sampledAt: now - age * 1000 }
  for (const item of section.items) {
    const time = item.deadline_ms
    if (item.finished !== false || typeof time !== 'number' || !Number.isSafeInteger(time) ||
        time <= now || time > now + day) continue
    value.count++
    value.nearest = Math.min(value.nearest, time)
  }
  return value
}

/** 只接受最后一次在途读取。切号、注销、刷新失败或数据不完整时不再提示旧任务。 */
export function beginDeadlineUpdate(sid: string, demo: boolean) {
  resetStudyDeadlines()
  const ticket = generation
  const owner = (sid || '').trim()
  return (works: Section, exams: Section) => {
    if (!owner || ticket !== generation) return
    const now = Date.now()
    const work = summarize('work', works, now)
    const exam = summarize('exam', exams, now)
    if (!work || !exam) return
    const deadlines = [work, exam].filter(item => item.count > 0).sort((a, b) => a.nearest - b.nearest)
    if (deadlines.length) saved = { owner, demo, deadlines }
  }
}
