import { periodMinutes } from '../../domain/academicPeriods'
import { formatLocalDateKey } from '../../domain/civilDate'
import { dayPart, type ClassroomSlot } from '../../domain/classroomSlot'
import type { ExamTime } from '../../domain/examTime'
import type { AgendaDay, AgendaItem } from './agenda'

export interface DayPlan {
  mode: 'during' | 'soon' | 'later' | 'preview' | 'future' | 'finished' | 'empty'
  day: AgendaDay
  target: AgendaDay
  primary?: AgendaItem
  next?: AgendaItem
  minutes: number
  completed: number
  gap: ClassroomSlot | null
}

const minuteAt = (now: Date) => now.getHours() * 60 + now.getMinutes()

function betweenClasses(day: AgendaDay, before: AgendaItem, after: AgendaItem, now: Date, exams: readonly ExamTime[]) {
  if (!day.complete || before.kind !== 'course' || after.kind !== 'course') return null
  const minute = minuteAt(now)
  if (minute < before.endMinutes || minute >= after.startMinutes || after.startMinutes - minute < 30) return null
  // 已有考试或考试只有日期时，宁可不推荐这个空档。
  const limit = new Date(now)
  limit.setHours(0, after.startMinutes, 0, 0)
  if (exams.some(exam => exam.day === day.date && exam.start < limit.getTime() && exam.end > now.getTime())) return null

  const free = periodMinutes.filter(period => period.start >= before.endMinutes && period.end <= after.startMinutes &&
    period.end - Math.max(period.start, minute) >= 30)
  if (!free.length || free[0].start - minute > 45) return null
  const periods = free.filter(p => dayPart(p.period) === dayPart(free[0].period)).map(p => p.period)
  return { date: day.date, periods }
}

/** 不改变用户选中的日期。今天已结束时只预告下一次安排，点日期后再切换。 */
export function planForDay(days: readonly AgendaDay[], selected: string, now: Date, exams: readonly ExamTime[]): DayPlan | null {
  const day = days.find(item => item.date === selected) || days[0]
  if (!day || days[0].date !== formatLocalDateKey(now)) return null
  const today = day === days[0]
  const minute = today ? minuteAt(now) : -1
  const remaining = day.items.filter(item => item.endMinutes > minute)
  const completed = day.items.length - remaining.length
  const base = { day, target: day, minutes: 0, completed, gap: null }
  const [primary, next] = remaining
  if (!primary) {
    const target = today && days.slice(1).find(entry => entry.items.length)
    if (target) return { ...base, mode: 'preview', target, primary: target.items[0] }
    return { ...base, mode: completed ? 'finished' : 'empty' }
  }
  const plan = { ...base, primary, next }
  if (!today) return { ...plan, mode: 'future' }
  if (primary.startMinutes <= minute) return { ...plan, mode: 'during', minutes: primary.endMinutes - minute }
  const minutes = primary.startMinutes - minute
  const previous = day.items.filter(item => item.endMinutes <= minute)
    .sort((a, b) => b.endMinutes - a.endMinutes)[0]
  const gap = previous ? betweenClasses(day, previous, primary, now, exams) : null
  return { ...plan, minutes, mode: minutes <= 45 ? 'soon' : 'later', gap }
}
