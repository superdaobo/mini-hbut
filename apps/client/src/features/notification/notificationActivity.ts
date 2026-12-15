import type { NotificationSnapshot } from '../../utils/notify_center'
import { normalizeExamDate, parseExamTimeRange } from '../schedule/utils/examTypes'
import { formatLocalDateKey } from '../schedule/utils/weeks'

type Fields = Record<string, unknown>

const fields = (value: unknown): Fields =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {}
const rows = (value: unknown) => Array.isArray(value) ? value.map(fields) : []
const text = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
const number = (value: unknown) => {
  const raw = text(value)
  return raw && Number.isFinite(Number(raw)) ? Number(raw) : null
}
const count = (value: unknown) => Math.max(0, Math.trunc(number(value) ?? 0))

// 事件、缓存与手动检查共用同一个准入规则。切号后或较慢的旧请求不允许覆盖当前快照。
export function selectNotificationSnapshot(
  studentId: string | undefined,
  candidate: NotificationSnapshot | null | undefined,
  previous: NotificationSnapshot | null = null
): NotificationSnapshot | null {
  const sid = text(studentId)
  if (!sid) return null
  const current = text(previous?.studentId) === sid ? previous : null
  if (!candidate || text(candidate.studentId) !== sid || candidate.skipped) return current
  const checked = Date.parse(text(candidate.checkedAt))
  if (!Number.isFinite(checked) || (current && Date.parse(current.checkedAt) > checked)) return current
  return candidate
}

type ExamPreview = { name: string; date: string; time: string; location: string; tomorrow: boolean }
type GradePreview = { name: string; term: string; score: string }
type NextClass = { name: string; clock: string; room: string; minutes: number }

type Update =
  | { key: 'class_reminder'; total: number; triggered: number; next: NextClass | null }
  | { key: 'exams'; items: ExamPreview[]; tomorrowCount: number }
  | { key: 'electricity'; light: number | null; ac: number | null; dual: boolean; status: string }
  | { key: 'grades'; total: number; items: GradePreview[] }
  | { key: 'school_inbox' | 'chaoxing_inbox'; total: number; triggered: number; source: string; error: string; offline: boolean }

export type NotificationActivity = Update & { priority: boolean }

function nextClass(value: unknown, currentMinute: number): NextClass | null {
  const item = fields(value)
  const clock = text(item.startClock)
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(clock)
  if (!match || !text(item.name)) return null
  const minutes = Number(match[1]) * 60 + Number(match[2]) - currentMinute
  if (minutes < 0) return null
  return { name: text(item.name), clock, room: text(item.room), minutes }
}

function upcomingExams(value: unknown, today: string, tomorrow: string, minute: number) {
  return rows(value).flatMap((item): ExamPreview[] => {
    const name = text(item.course_name)
    const date = normalizeExamDate(text(item.exam_date))
    if (!name || (date && date < today)) return []
    const time = text(item.exam_time)
    const range = parseExamTimeRange(time)
    // 只有校方明确标了结束时刻才淘汰当日场次，不能拿推算时长隐藏真实考试。
    const explicitEnd = /[:：]\s*[\d０-９]{2}.*[:：]/.test(time)
    if (date === today && explicitEnd && range && range.endMinute <= minute) return []
    const clocks = time.match(/\d{1,2}:\d{2}\s*[~～-]\s*\d{1,2}:\d{2}/)
    return [{ name, date: date || text(item.exam_date), time: clocks?.[0] || time,
      location: text(item.location), tomorrow: date === tomorrow }]
  })
}

/** 仅把既有检查快照投影成消息，不在渲染或倒计时期间拉取教务数据。 */
export function buildNotificationActivity(
  snapshot: NotificationSnapshot | null,
  now: Date,
  dormPath: readonly string[]
): NotificationActivity[] {
  if (!snapshot || snapshot.skipped) return []
  const today = formatLocalDateKey(now)
  const tomorrow = formatLocalDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
  const currentMinute = now.getHours() * 60 + now.getMinutes()
  const activities: NotificationActivity[] = []

  // 快照里的“分钟后”和“明日”只在采集时成立。跨日或回到前台后按本地校历重新计算。
  const classReminder = fields(snapshot.classReminder)
  const checked = new Date(snapshot.checkedAt)
  if (classReminder.enabled === true && Number.isFinite(checked.getTime()) && formatLocalDateKey(checked) === today) {
    const next = nextClass(classReminder.nextCourse, currentMinute)
    activities.push({ key: 'class_reminder', total: count(classReminder.totalToday),
      triggered: count(classReminder.triggered), next, priority: next !== null })
  }

  const exams = upcomingExams(fields(snapshot.exams).upcoming, today, tomorrow, currentMinute)
  if (exams.length) {
    const tomorrowCount = exams.filter((exam) => exam.tomorrow).length
    activities.push({ key: 'exams', items: exams, tomorrowCount,
      priority: tomorrowCount > 0 || exams.some((exam) => exam.date === today) })
  }

  const power = fields(snapshot.electricity)
  const light = number(power.quantity)
  const ac = power.isDual ? number(power.acQuantity) : null
  const path = Array.isArray(power.selectedPath) ? power.selectedPath : []
  const sameDorm = path.length === 4 && dormPath.length === 4 &&
    path.every((part, index) => text(part) === dormPath[index])
  if (sameDorm && (light !== null || ac !== null)) {
    activities.push({ key: 'electricity', light, ac, dual: !!power.isDual,
      status: text(power.status), priority: power.isLow === true })
  }

  const grades = fields(snapshot.grades)
  const gradeItems = rows(grades.latestItems).map((item) => ({
    name: text(item.course_name), term: text(item.term), score: text(item.final_score)
  })).filter((item) => item.name)
  if (gradeItems.length) {
    activities.push({ key: 'grades', priority: grades.changed === true,
      total: Math.max(count(grades.total), gradeItems.length), items: gradeItems.slice(0, 3) })
  }

  const schoolInboxSummary = fields(snapshot.schoolInbox)
  const inboxes = [
    ['school_inbox', schoolInboxSummary],
    ['chaoxing_inbox', fields(snapshot.chaoxingInbox)]
  ] as const
  for (const [key, inbox] of inboxes) {
    if (inbox.enabled !== true || inbox.reason === 'source-mismatch') continue
    const offline = inbox.reason === 'offline-snapshot'
    const error = text(inbox.error)
    const triggered = offline || error ? 0 : count(inbox.triggered)
    activities.push({ key, total: count(inbox.total), triggered, source: text(inbox.source),
      priority: triggered > 0, offline, error })
  }
  // 稳定排序使迫近或有变化的消息优先，其余消息保持固定类别顺序。
  return activities.sort((a, b) => Number(b.priority) - Number(a.priority))
}
