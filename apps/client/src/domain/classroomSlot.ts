import { formatLocalDateKey, parseLocalIsoDate } from './civilDate'
import { periodMinutes } from './academicPeriods'

/** 仅供首页进入空教室时使用。周次、日期显示和是否空闲始终由教务响应决定。 */
export interface ClassroomSlot {
  date: string
  periods: number[]
  /** An explicit selection in the seven-day planner. A same-day suggestion leaves this to the server. */
  week?: number
}

export const dayPart = (period: number) => period <= 4 ? 0 : period <= 8 ? 1 : 2

export function classroomSlotFrom(payload: unknown, now = new Date()): ClassroomSlot | null {
  if (!payload || typeof payload !== 'object') return null
  const { date, periods, week } = payload as Partial<ClassroomSlot>
  if (typeof date !== 'string' || !parseLocalIsoDate(date) || !Number.isFinite(now.getTime())) return null
  const today = formatLocalDateKey(now)
  const last = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 6)
  if (date < today || date > formatLocalDateKey(last) || date !== date.trim()) return null
  if (week === undefined ? date !== today : !Number.isInteger(week) || week < 1 || week > 25) return null
  if (!Array.isArray(periods) || !periods.length || periods.length > 4) return null
  const first = periods[0]
  if (!Array.from(periods).every((p, i) => Number.isInteger(p) && p === first + i &&
    p > 0 && p <= periodMinutes.length && dayPart(p) === dayPart(first))) return null
  const minute = now.getHours() * 60 + now.getMinutes()
  if (date === today && minute >= periodMinutes[first - 1].end) return null
  return { date, periods: [...periods], ...(week === undefined ? {} : { week }) }
}

export function filtersForSlot(slot: ClassroomSlot) {
  const day = parseLocalIsoDate(slot.date)!
  return { week: slot.week ?? '', weekday: day.getDay() || 7, periods: [...slot.periods], building: '', minSeats: '', maxSeats: '' }
}

const sameIndex = (raw: unknown, index: number) => raw === index || raw === String(index)

export function matchesClassroomSlot(slot: ClassroomSlot, metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object') return false
  const { date_iso: date, periods, week, weekday } = metadata as Record<string, unknown>
  if (date !== slot.date || !Array.isArray(periods) || slot.periods.length !== periods.length) return false
  if (slot.week !== undefined && !sameIndex(week, slot.week)) return false
  if (slot.week !== undefined || weekday !== undefined) {
    const expected = parseLocalIsoDate(slot.date)
    if (!expected || !sameIndex(weekday, expected.getDay() || 7)) return false
  }
  return slot.periods.every((period, index) => sameIndex(periods[index], period))
}
