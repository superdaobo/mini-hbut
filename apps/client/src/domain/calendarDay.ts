import { parseLocalIsoDate } from './civilDate'

const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const two = (value: string) => value.padStart(2, '0')

function dayNumber(raw: string): number {
  const token = raw.split(',').map(part => part.trim()).filter(Boolean).pop() ?? ''
  const groups = token.match(/\d+/g)
  if (/^[-+]/.test(token) || groups?.length !== 1 || groups[0].length > 2) return 0
  const value = Number(groups[0])
  return value >= 1 && value <= 31 ? value : 0
}

/** Match hbut-domain's calendar_date. A school date with a time zone still names that school day. */
export function calendarDay(ny: unknown, field: string, value: unknown): { label: string; date: Date | null } {
  const empty = { label: '', date: null }
  if (typeof value !== 'string' && typeof value !== 'number') return empty
  const raw = String(value).trim()
  const full = /^([1-9]\d{3})([./-])(\d{1,2})\2(\d{1,2})(?:[ T]|$)/.exec(raw)
  if (full) {
    const date = parseLocalIsoDate(full[1] + '-' + two(full[3]) + '-' + two(full[4]))
    return date ? { label: String(date.getDate()), date } : empty
  }
  const day = dayNumber(raw)
  if (!day) return empty
  const label = String(day)
  const month = typeof ny === 'string' ? /^([1-9]\d{3})-(\d{1,2})$/.exec(ny.trim()) : null
  if (!month || Number(month[2]) < 1 || Number(month[2]) > 12) return { label, date: null }
  const base = parseLocalIsoDate(month[1] + '-' + two(month[2]) + '-' + two(label))
  const weekday = weekdays.indexOf(field)
  if (weekday < 0 || base?.getDay() === weekday || (day > 6 && day < 23)) return { label, date: base }

  // #741 / #1435 A merged row may begin or end in a neighbouring month.
  const offset = day <= 6 ? 1 : -1
  const candidate = new Date(Number(month[1]), Number(month[2]) - 1 + offset, day)
  if (candidate.getDate() !== day || candidate.getDay() !== weekday) return { label, date: base }
  if (offset < 0 && day + 6 <= new Date(Number(month[1]), Number(month[2]) - 1, 0).getDate()) {
    return { label, date: base }
  }
  return { label, date: candidate }
}
