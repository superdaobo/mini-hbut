import { MAX_PERIOD } from './academicPeriods'
import { parseLocalIsoDate } from './civilDate'

export interface ScheduleTarget {
  date: string
  period: number
}

/** 只传本地日期和节次。无节次的个人日程仍可定位到日期。 */
export function scheduleTargetFrom(raw: unknown): ScheduleTarget | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Record<string, unknown>
  const date = typeof data.date === 'string' ? data.date.trim() : ''
  if (!parseLocalIsoDate(date)) return null
  const period = typeof data.period === 'number' || typeof data.period === 'string' ? Number(data.period) : 0
  return { date, period: Number.isInteger(period) && period > 0 && period <= MAX_PERIOD ? period : 0 }
}
