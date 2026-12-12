import { formatLocalDateKey, parseLocalIsoDate } from './civilDate'
import { periodMinutes } from './academicPeriods'

/** 仅供首页进入空教室时使用。周次、日期显示和是否空闲始终由教务响应决定。 */
export interface ClassroomSlot {
  date: string
  periods: number[]
}

export const dayPart = (period: number) => period <= 4 ? 0 : period <= 8 ? 1 : 2

export function classroomSlotFrom(payload: unknown, now = new Date()): ClassroomSlot | null {
  if (!payload || typeof payload !== 'object') return null
  const { date, periods } = payload as Partial<ClassroomSlot>
  if (date !== formatLocalDateKey(now) || !Array.isArray(periods) || !periods.length || periods.length > 4) return null
  const first = periods[0]
  if (!Array.from(periods).every((p, i) => Number.isInteger(p) && p === first + i &&
    p > 0 && p <= periodMinutes.length && dayPart(p) === dayPart(first))) return null
  const minute = now.getHours() * 60 + now.getMinutes()
  if (minute >= periodMinutes[first - 1].end) return null
  return { date, periods: [...periods] }
}

export function filtersForSlot(slot: ClassroomSlot) {
  const day = parseLocalIsoDate(slot.date)!
  return { week: '', weekday: day.getDay() || 7, periods: [...slot.periods], building: '', minSeats: '', maxSeats: '' }
}

export function matchesClassroomSlot(slot: ClassroomSlot, metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object') return false
  const { date_iso: date, periods } = metadata as { date_iso?: unknown; periods?: unknown }
  return date === slot.date && Array.isArray(periods) && slot.periods.length === periods.length &&
    slot.periods.every((period, index) => period === Number(periods[index]))
}
