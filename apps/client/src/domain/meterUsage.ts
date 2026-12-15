import { formatLocalDateKey, parseLocalIsoDate } from './civilDate'
import { meterReading } from './electricity'

interface RawPoint {
  date?: unknown
  fullLabel?: unknown
  label?: unknown
  dayuse?: unknown
  value?: unknown
  unit?: unknown
}

export interface DailyUsage {
  label: string
  fullLabel: string
  value: number
  unit: string
  date: string
}

function previousDate(now: Date, offset: number) {
  return formatLocalDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset))
}

function dayKey(text: string, now: Date): string {
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(text)
  const parts = compact ?? /^(?:(\d{4})[-/.])?(\d{1,2})[-/.](\d{1,2})$/.exec(text)
  if (!parts) return ''
  const [, year, month, day] = parts
  const suffix = month.padStart(2, '0') + '-' + day.padStart(2, '0')
  if (year) {
    const value = year + '-' + suffix
    return parseLocalIsoDate(value) ? value : ''
  }
  // A yearless label is unambiguous only inside this week's calendar window.
  for (let i = 0; i <= 7; i++) {
    const date = previousDate(now, i)
    if (date.endsWith(suffix)) return date
  }
  return ''
}

export function dailyUsage(raw: unknown, now: Date, unit: string): DailyUsage[] {
  if (!Array.isArray(raw)) return []
  const points: DailyUsage[] = []
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue
    const point = row as RawPoint
    const value = meterReading(point.value ?? point.dayuse)
    if (value === null || value < 0) continue
    const fullLabel = String(point.fullLabel || point.label || point.date || '—').trim()
    const date = dayKey(String(point.date || fullLabel).trim(), now)
    points.push({
      label: date.slice(5) || fullLabel,
      fullLabel, value, unit, date
    })
  }
  // Noncalendar labels such as D1 belong to the server's original order.
  if (points.every(point => point.date)) points.sort((a,b) => a.date.localeCompare(b.date))
  return points
}

export interface UsageRate {
  count: number
  average: number
}

/** Only complete and consecutive calendar days ending yesterday are comparable. */
export function recentUsageRate(raw: unknown, now: Date): UsageRate | null {
  if (!Array.isArray(raw)) return null
  const readings = new Map<string, number>()
  const today = previousDate(now, 0)
  const earliest = previousDate(now, 7)
  for (const row of raw) {
    if (!row || typeof row !== 'object') return null
    const point = row as RawPoint
    const date = dayKey(String(point.date || point.fullLabel || point.label || '').trim(), now)
    if (!date || date > today) return null
    if (date === today || date < earliest) continue
    const value = meterReading(point.value ?? point.dayuse)
    if (value === null || value < 0 || readings.has(date)) return null
    readings.set(date, value)
  }
  if (readings.size < 3) return null
  let total = 0
  for (let i = 1; i <= readings.size; i++) {
    const reading = readings.get(previousDate(now, i))
    if (reading === undefined) return null
    total += reading
  }
  return total > 0 && Number.isFinite(total) ? { count: readings.size, average: total / readings.size } : null
}
