import { formatLocalDateKey, parseLocalIsoDate } from '../../domain/civilDate'
import { MAX_PERIOD, periodMinutes, periodTimeMap } from '../../domain/academicPeriods'
import { normalizeWeeks, resolveWeekOfToday } from '../schedule/utils/weeks'
import { courseLocation } from '../../domain/courseLocation'

type Fields = Record<string, unknown>
const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
const field = (value: unknown): Fields => value && typeof value === 'object' ? value as Fields : {}
const positive = (value: unknown) => {
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : 0
}

export interface AgendaItem {
  key: string
  kind: 'course' | 'event'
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
  if (!value) return ''
  value.setDate(value.getDate() + offset)
  return formatLocalDateKey(value)
}

export function coursePeriodRange(course: Fields) {
  const startPeriod = positive(course?.period ?? course?.start_period)
  if (!startPeriod || startPeriod > MAX_PERIOD) return null
  const span = positive(course?.djs ?? course?.duration) || 1
  const last = positive(course?.end_period) || startPeriod + span - 1
  return { startPeriod, endPeriod: Math.min(MAX_PERIOD, Math.max(startPeriod, last)) }
}

function dailyCourses(courses: readonly unknown[], weekday: number, week: number): AgendaItem[] {
  if (!week) return []
  const groups = new Map<string, {
    info: Pick<AgendaItem, 'name' | 'teacher' | 'room' | 'className' | 'classSize'>
    ranges: Map<number, number>
    custom: boolean
  }>()
  for (const raw of courses) {
    const course = field(raw)
    if (positive(course.weekday) !== weekday) continue
    const weeks = normalizeWeeks(course.weeks)
    if (weeks.length && !weeks.includes(week)) continue
    const period = coursePeriodRange(course)
    const name = text(course.name)
    if (!name || !period) continue
    const teacher = text(course.teacher)
    const room = courseLocation(course)
    const className = text(course.class_name)
    const signature = JSON.stringify([name, teacher, room, className, text(course.building), !!course.is_custom])
    const group = groups.get(signature) || {
      info: { name, teacher, room, className, classSize: text(course.class_size) },
      ranges: new Map<number, number>(), custom: !!course.is_custom
    }
    group.ranges.set(period.startPeriod, Math.max(group.ranges.get(period.startPeriod) || 0, period.endPeriod))
    groups.set(signature, group)
  }
  const items: AgendaItem[] = []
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
      items.push({
        key: signature + '-' + start + '-' + stop, kind: 'course', isEvent: false, ...info,
        startPeriod: start, endPeriod: stop,
        start: periodTimeMap[start].start, end: periodTimeMap[stop].end,
        startMinutes: periodMinutes[start - 1].start, endMinutes: periodMinutes[stop - 1].end
      })
    }
  }
  return items
}

function eventMinutes(value: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return -1
  const [hour, minute] = value.split(':').map(Number)
  return hour * 60 + minute
}

function dailyEvents(events: readonly unknown[], date: string): AgendaItem[] {
  const items: AgendaItem[] = []
  for (const raw of events) {
    const event = field(raw)
    if (text(event.date) !== date) continue
    const id = text(event.id || event.event_id)
    const name = text(event.title)
    const start = text(event.start_time || event.startTime)
    const end = text(event.end_time || event.endTime)
    const startMinutes = eventMinutes(start)
    const endMinutes = eventMinutes(end)
    if (!id || !name || startMinutes < 0 || endMinutes <= startMinutes) continue
    items.push({
      key: 'event-' + id, kind: 'event', isEvent: true, name, room: text(event.location),
      teacher: '', className: '', classSize: '', start, end, startMinutes, endMinutes
    })
  }
  return items
}

/** 固定本地日历日而非毫秒偏移。未取得完整课表时仍展示已知项目，不推断用户有空。 */
export function buildHomeAgenda(source: AgendaSource): AgendaDay[] {
  const today = parseLocalIsoDate(source.today)
  if (!today) return []
  const weekday = today.getDay() || 7
  const start = source.startDate && parseLocalIsoDate(source.startDate) ? source.startDate : ''
  const total = positive(source.totalWeeks) || 25
  return Array.from({ length: 7 }, (_, offset) => {
    const current = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset)
    const date = formatLocalDateKey(current)
    const dayOfWeek = current.getDay() || 7
    const relative = positive(source.week) + Math.floor((weekday - 1 + offset) / 7)
    const week = source.vacation ? 0 : start ? resolveWeekOfToday(start, total, current)
      : positive(source.week) && relative <= total ? relative : 0
    const items = [
      ...dailyCourses(source.courses, dayOfWeek, week),
      ...dailyEvents(source.events, date)
    ].sort((a, b) => a.startMinutes - b.startMinutes || a.endMinutes - b.endMinutes || a.key.localeCompare(b.key))
    return { date, weekday: dayOfWeek, week, items, complete: source.complete && week > 0 }
  })
}
