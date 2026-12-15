import { describe, expect, it } from 'vitest'
import { dailyUsage, recentUsageRate } from './meterUsage'

const now = new Date(2027, 0, 3, 11, 0)
const week = [
  { label: '01-02', value: 2 }, { label: '12-31', value: 0 }, { label: '2027/1/1', dayuse: 4 },
  { date: '20270103', value: 80 }
]

describe('calendar-aware meter usage', () => {
  it('keeps true zeroes, sorts yearless values across New Year and excludes an incomplete day', () => {
    expect(dailyUsage(week, now, 'kWh').map(p => p.value)).toEqual([0, 4, 2, 80])
    expect(recentUsageRate(week, now)).toEqual({ count: 3, average: 2 })
    expect(recentUsageRate([...week, { date: '2026-12-30', value: 2 }], now)).toEqual({ count: 4, average: 2 })
  })
  it('requires the last three full days without holes or duplicates', () => {
    for (const rows of [
      week.slice(1), [...week, week[0]], [...week, { label: '2026.12.29', value: 5 }],
      [...week, { label: 'D1', value: 9 }], [...week, { label: '2027-02-31', value: 4 }],
      [...week, { date: '2027-01-04', value: 2 }], week.map(p => ({ ...p, value: 0 }))
    ]) expect(recentUsageRate(rows, now)).toBeNull()
  })
  it('does not invent readings on invalid rows, or discard an unknown-date chart', () => {
    const rows = [{ label: 'D1', value: '' }, { label: 'D2' }, { label: 'D3', value: 0 }, { label: 'D4', value: -1 }]
    expect(dailyUsage(rows, now, 'kWh')).toEqual([{ label: 'D3', fullLabel: 'D3', value: 0, unit: 'kWh', date: '' }])
    for (const value of [null, '', -2, 'NaN', false, undefined]) {
      expect(recentUsageRate([{ ...week[0], value }, ...week.slice(1)], now)).toBeNull()
    }
  })
})
