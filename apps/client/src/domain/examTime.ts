import { formatLocalDateKey, parseLocalIsoDate } from './civilDate'

export interface ExamTime {
  day: string
  start: number
  end: number
  time: string
}

/** 教务给出的是日历日期。不能把 YYYY-MM-DD 当 UTC 时间戳再转成本地日期。 */
export function examDay(raw: unknown): Date | null {
  const match = String(raw ?? '').trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T]|$)/)
  if (!match) return null
  return parseLocalIsoDate([match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-'))
}

const ordinal = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())

export function daysToExam(raw: unknown, now = new Date()) {
  const day = examDay(raw)
  return day ? (ordinal(day) - ordinal(now)) / 86400000 : null
}

export function examWindow(rawDay: unknown, rawTime: unknown): ExamTime | null {
  const date = examDay(rawDay)
  if (!date) return null
  const hours = String(rawTime ?? '').match(/(?:^|[^\d])(\d{1,2}):([0-5]\d)(?:\s*[-~～—–至]\s*(\d{1,2}):([0-5]\d))?/)
  const timeAt = (h: string, m: string) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), +h, +m).getTime()
  const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime()
  const day = formatLocalDateKey(date)
  // 只有日期或无可靠结束时间时不臆测考试时长，保留到当日结束。
  if (!hours || +hours[1] > 23) return { day, start: date.getTime(), end: midnight, time: '' }
  const start = timeAt(hours[1], hours[2])
  const end = hours[3] && +hours[3] < 24 ? timeAt(hours[3], hours[4]) : 0
  const range = end > start
  const time = hours[1].padStart(2, '0') + ':' + hours[2] +
    (range ? '–' + hours[3].padStart(2, '0') + ':' + hours[4] : '')
  return { day, start, end: range ? end : midnight, time }
}
