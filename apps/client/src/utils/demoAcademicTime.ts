import { formatLocalDateKey } from '../domain/civilDate'
import { deriveSemesterByDate } from './semester.js'

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
const CURRENT_WEEK = 8
const TOTAL_WEEKS = 20

export function buildOffsetDateYmd(offset: number, now = new Date()) {
  return formatLocalDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset))
}

const weekday = (now: Date) => now.getDay() || 7
const offset = (now: Date, week: number, day: number) =>
  (week - CURRENT_WEEK) * 7 + day - weekday(now)

// Keep a representative teaching week visible year round. No real account metadata is read.
export function demoTerm(now = new Date()) {
  return {
    semester: deriveSemesterByDate(now),
    start_date: buildOffsetDateYmd(offset(now, 1, 1), now),
    current_week: CURRENT_WEEK,
    total_weeks: TOTAL_WEEKS,
    today: formatLocalDateKey(now)
  }
}

export function demoCalendar(now = new Date()) {
  const rows: Record<string, string | number>[] = []
  for (let week = 1; week <= TOTAL_WEEKS; week++) {
    // A week spanning two months has two rows, as in the academic calendar response.
    let row: Record<string, string | number> | undefined
    DAYS.forEach((key, index) => {
      const iso = buildOffsetDateYmd(offset(now, week, index + 1), now)
      const ny = iso.slice(0, 7)
      if (!row || row.ny !== ny) {
        row = { ny, zc: week, bz: week === 1 ? '开学周' : '' }
        rows.push(row)
      }
      row[key] = String(Number(iso.slice(-2)))
    })
  }
  return { meta: demoTerm(now), data: rows }
}

function inRange(value: unknown, max: number, fallback: number) {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 && n <= max ? n : fallback
}

export function demoClassroomDate(filter: { week?: unknown; weekday?: unknown }, now = new Date()) {
  const week = inRange(filter?.week, TOTAL_WEEKS, CURRENT_WEEK)
  const day = inRange(filter?.weekday, 7, weekday(now))
  const iso = buildOffsetDateYmd(offset(now, week, day), now)
  return {
    date_iso: iso,
    date_str: iso,
    week,
    weekday: day,
    weekday_name: '周' + '一二三四五六日'[day - 1],
    semester: deriveSemesterByDate(now)
  }
}
