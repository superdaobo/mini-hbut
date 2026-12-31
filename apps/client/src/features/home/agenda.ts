import { formatLocalDateKey, parseLocalIsoDate } from '../../domain/civilDate'
import { MAX_PERIOD, periodMinutes, periodTimeMap } from '../../domain/academicPeriods'
import { resolveWeekOfToday } from '../schedule/utils/weeks'
import type { ExamTime } from '../../domain/examTime'
import { courseLocation } from '../../domain/courseLocation'

type Fields = Record<string, unknown>
const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
const field = (value: unknown): Fields => value && typeof value === 'object' ? value as Fields : {}
const positive = (value: unknown) => {
  if (typeof value !== 'number' && typeof value !== 'string') return 0
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : 0
}

// 日程计算也用于独立 MCP，保持数据类型与客户端缓存和原生接口解耦。
export type AgendaExam = ExamTime & { name: string; location: string }

export interface AgendaItem {
  key: string
  kind: 'course' | 'event' | 'exam'
  isEvent: boolean
  name: string
  teacher: string
  room: string
  className: string
  classSize: string
  start: string
  end: string
  startMinutes: number
  endMinutes: number
  startPeriod?: number
  endPeriod?: number
}

export interface AgendaDay {
  date: string
  weekday: number
  week: number
  items: AgendaItem[]
  complete: boolean
}

interface AgendaSource {
  today: string
  week: number
  startDate?: string
  totalWeeks?: number
  vacation?: boolean
  courses: readonly unknown[]
  events: readonly unknown[]
  complete: boolean
}

export const agendaDate = (today: string, offset: number) => {
  const value = parseLocalIsoDate(today)
  if (!value || !Number.isSafeInteger(offset)) return ''
  if (!Number.isFinite(value.setDate(value.getDate() + offset))) return ''
  return formatLocalDateKey(value)
}

const rawSpan = (course: Fields) => course.djs ?? course.duration ?? course.periods

export function coursePeriodRange(course: Fields) {
  const startPeriod = positive(course?.period ?? course?.start_period)
  if (!startPeriod || startPeriod > MAX_PERIOD) return null
  const span = positive(rawSpan(course)) || 1
  const last = positive(course?.end_period) || startPeriod + span - 1
  return { startPeriod, endPeriod: Math.min(MAX_PERIOD, Math.max(startPeriod, last)) }
}

function addDailyCourses(day: AgendaDay, courses: readonly unknown[]) {
  if (!day.week) return
  const groups = new Map<string, {
    info: Pick<AgendaItem, 'name' | 'teacher' | 'room' | 'className' | 'classSize'>
    ranges: Map<number, number>
    custom: boolean
  }>()
  for (const raw of courses) {
    const course = field(raw)
    const weekday = positive(course.weekday)
    if (!weekday || weekday > 7) day.complete = false
    if (weekday !== day.weekday) continue
    // 兼容未携带周次字段的旧课表。显式空周次或损坏周次不能扩成每周上课。
    if (course.weeks !== undefined) {
      const weeks = Array.isArray(course.weeks) ? course.weeks.map(positive) : []
      if (!weeks.length || weeks.includes(0)) day.complete = false
      if (!weeks.includes(day.week)) continue
    }
    const period = coursePeriodRange(course)
    const name = text(course.name)
    if (!name || !period) {
      day.complete = false
      continue
    }
    // 课时损坏时仍保留已知的起始节次，但不能用回退的一节课判定下一节有空。
    const span = rawSpan(course)
    if (course.end_period != null ? positive(course.end_period) < period.startPeriod : span != null && !positive(span)) {
      day.complete = false
    }
    const teacher = text(course.teacher)
    const room = courseLocation(course)
    const className = text(course.class_name)
    const id = text(course.id) || text(course.source_id)
    const signature = JSON.stringify([name, teacher, room, className, text(course.building), !!course.is_custom, id])
    const group = groups.get(signature) || {
      info: { name, teacher, room, className, classSize: text(course.class_size) },
      ranges: new Map<number, number>(), custom: !!course.is_custom
    }
    group.ranges.set(period.startPeriod, Math.max(group.ranges.get(period.startPeriod) || 0, period.endPeriod))
    groups.set(signature, group)
  }
  for (const [signature, { ranges, info, custom }] of groups) {
    const starts = [...ranges.keys()].sort((a, b) => a - b)
    for (let index = 0; index < starts.length; index += 1) {
      const start = starts[index]
      let last = index
      // 教务对连堂的每一行都可能重复上报总课时。只合并连续的同一门课，保留分开的自定义课段。
      if (!custom) {
        while (last + 1 < starts.length && starts[last + 1] === starts[last] + 1) last += 1
      }
      const stop = last === index ? ranges.get(start)! : starts[last]
      index = last
      day.items.push({
        key: signature + '-' + start + '-' + stop, kind: 'course', isEvent: false, ...info,
        startPeriod: start, endPeriod: stop,
        start: periodTimeMap[start].start, end: periodTimeMap[stop].end,
        startMinutes: periodMinutes[start - 1].start, endMinutes: periodMinutes[stop - 1].end
      })
    }
  }
}

/** 检索包含本周已经过去的日期。使用和首页一致的过滤及合并规则。 */
export function teachingWeek(courses: readonly unknown[], week: number) {
  if (!positive(week)) return []
  const byDay: unknown[][] = Array.from({ length: 7 }, () => [])
  for (const course of courses) {
    byDay[positive(field(course).weekday) - 1]?.push(course)
  }
  return byDay.flatMap((rows, index) => {
    const weekday = index + 1
    const day: AgendaDay = { date: '', weekday, week, items: [], complete: true }
    addDailyCourses(day, rows)
    day.items.sort((a, b) => a.startMinutes - b.startMinutes || a.endMinutes - b.endMinutes)
    return day.items.map(item => ({ ...item, weekday }))
  })
}

function eventMinutes(value: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return -1
  const [hour, minute] = value.split(':').map(Number)
  return hour * 60 + minute
}

function addDailyEvents(day: AgendaDay, events: readonly unknown[]) {
  for (const raw of events) {
    const event = field(raw)
    if (text(event.date) !== day.date) continue
    const id = text(event.id || event.event_id)
    const name = text(event.title)
    const start = text(event.start_time || event.startTime)
    const end = text(event.end_time || event.endTime)
    const startMinutes = eventMinutes(start)
    const endMinutes = eventMinutes(end)
    if (!id || !name || startMinutes < 0 || endMinutes <= startMinutes) {
      day.complete = false
      continue
    }
    day.items.push({
      key: 'event-' + id, kind: 'event', isEvent: true, name, room: text(event.location),
      teacher: '', className: '', classSize: '', start, end, startMinutes, endMinutes
    })
  }
}

/** 考试独立于课程与个人事项刷新，合并时保留同名不同场次，不改原日程。 */
export function mergeAgendaExams(days: readonly AgendaDay[], exams: readonly AgendaExam[], complete: boolean) {
  const byDate = new Map<string, Map<string, AgendaItem>>()
  for (const exam of exams) {
    const [start, end = ''] = exam.time.split('–')
    const key = 'exam-' + JSON.stringify([exam.day, exam.name, exam.time, exam.location])
    let group = byDate.get(exam.day)
    if (!group) byDate.set(exam.day, group = new Map())
    // 只有日期的考试排在确定的时间之后。内部边界仅用于排序，不作为考试时间展示。
    group.set(key, {
      key, kind: 'exam', isEvent: false, name: exam.name, teacher: '', room: exam.location,
      className: '', classSize: '', start, end,
      startMinutes: start ? eventMinutes(start) : 1440,
      endMinutes: end ? eventMinutes(end) : 1440
    })
  }
  return days.map(day => {
    const group = byDate.get(day.date)
    if (!group && complete) return day
    const items = group ? [...day.items, ...group.values()].sort(compareAgendaItems) : day.items
    return { ...day, items, complete: day.complete && complete }
  })
}

const compareAgendaItems = (a: AgendaItem, b: AgendaItem) =>
  a.startMinutes - b.startMinutes || a.endMinutes - b.endMinutes || a.key.localeCompare(b.key)

/** 固定本地日历日而非毫秒偏移。未取得完整课表时仍展示已知项目，不推断用户有空。 */
export function buildHomeAgenda(source: AgendaSource): AgendaDay[] {
  const today = parseLocalIsoDate(source.today)
  if (!today) return []
  const weekday = today.getDay() || 7
  const start = source.startDate && parseLocalIsoDate(source.startDate) ? source.startDate : ''
  const baseWeek = positive(source.week)
  const specifiedWeeks = positive(source.totalWeeks)
  const total = specifiedWeeks || 25
  // 无法归属某一天的异常记录会影响整段推断。能定位日期的异常只影响当天。
  const complete = source.complete && (!source.startDate || !!start) &&
    (source.totalWeeks == null || specifiedWeeks > 0) &&
    source.events.every(raw => !!parseLocalIsoDate(text(field(raw).date)))
  return Array.from({ length: 7 }, (_, offset) => {
    const current = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset)
    const date = formatLocalDateKey(current)
    const dayOfWeek = current.getDay() || 7
    const relative = baseWeek + Math.floor((weekday - 1 + offset) / 7)
    const week = source.vacation ? 0 : start ? resolveWeekOfToday(start, total, current)
      : baseWeek && relative <= total ? relative : 0
    const day: AgendaDay = { date, weekday: dayOfWeek, week, items: [], complete: complete && week > 0 }
    addDailyCourses(day, source.courses)
    addDailyEvents(day, source.events)
    day.items.sort(compareAgendaItems)
    return day
  })
}
