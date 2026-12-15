import { describe, expect, it } from 'vitest'
import { daysToExam, examDay, examWindow } from './examTime'

describe('教务考试的本地日期和时段', () => {
  it('拒绝非法日期，按当地日历计算天数而非固定 24 小时', () => {
    expect(examDay('2026-02-29')).toBeNull()
    expect(examDay('2026-04-101')).toBeNull()
    expect(daysToExam('2026-11-02', new Date(2026, 10, 1, 0))).toBe(1)
    expect(daysToExam('2026/3/9', new Date(2026, 2, 8, 23, 59))).toBe(1)
    expect(daysToExam('2026-05-01', new Date(2026, 4, 1, 7))).toBe(0)
  })
  it('按结束时间消退，只有日期则保留到次日零点', () => {
    expect(examWindow('2026-12-07', '2026-12-07 9:00～11:00')).toEqual({
      day: '2026-12-07', time: '09:00–11:00',
      start: new Date(2026, 11, 7, 9).getTime(), end: new Date(2026, 11, 7, 11).getTime()
    })
    for (const value of ['', '25:00', '9:00', '9:00-08:00']) {
      expect(examWindow('2026-12-07', value)?.end).toBe(new Date(2026, 11, 8).getTime())
    }
  })
})
