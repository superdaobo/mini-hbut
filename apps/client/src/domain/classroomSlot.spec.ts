import { describe, expect, it } from 'vitest'
import { classroomSlotFrom, filtersForSlot, matchesClassroomSlot } from './classroomSlot'
import { buildClassroomCacheKey, buildClassroomQueryPayload, classroomQueryFromCacheKey } from '../utils/classroom_result.js'
import { demoClassroomDate } from '../utils/demoAcademicTime'

describe('七天日程的空教室查询边界', () => {
  const sundayNight = new Date(2026, 2, 8, 22, 30)
  const date = '2026-03-09'
  const selection = { date, week: 9, periods: [1, 2] }
  const meta = { week: '9', weekday: 1, periods: ['1', 2], date_iso: date }
  it('次日上午不按今天的分钟数过期，显式跨周且不继承旧筛选', () => {
    const slot = classroomSlotFrom({ ...selection, building: '旧教学楼' }, sundayNight)
    expect(slot).toEqual(selection)
    const filters = filtersForSlot(slot!)
    expect(filters).toEqual({ week: 9, weekday: 1, periods: [1, 2], building: '', minSeats: '', maxSeats: '' })
    const query = buildClassroomQueryPayload({ studentId: 'demo', filters })
    const key = buildClassroomCacheKey('demo', query, 'student', date)
    expect(key.startsWith('classroom:demo:student:')).toBe(true)
    expect(key).not.toEqual(buildClassroomCacheKey('demo', query, 'student', '2026-10-26'))
    expect(key).not.toEqual(buildClassroomCacheKey('demo', query, 'teacher', date))
    expect(classroomQueryFromCacheKey(key)).toEqual(query)
    const demo = demoClassroomDate(query, sundayNight)
    expect(matchesClassroomSlot(slot!, { ...demo, periods: query.periods })).toBe(true)
    expect(classroomSlotFrom(slot, new Date(2026, 2, 9, 9, 5))).toBeNull()
  })
  it('周次、星期、日期和节次必须完整且一致', () => {
    expect(matchesClassroomSlot(selection, meta)).toBe(true)
    for (const mismatch of [{ week: 8 }, { weekday: 7 }, { date_iso: '2026-03-08' },
      { week: undefined }, { weekday: undefined }, { periods: [true, 2] }, { periods: [1, 2, 3] }]) {
      expect(matchesClassroomSlot(selection, { ...meta, ...mismatch })).toBe(false)
    }
  })
  it('按本地日历只允许本日及随后六天，跨日必须有明确的有效教学周', () => {
    const beforeDST = new Date(2026, 2, 7, 23, 59)
    expect(classroomSlotFrom({ ...selection, date: '2026-03-13' }, beforeDST)).toBeTruthy()
    expect(classroomSlotFrom({ ...selection, date: '2026-03-14' }, beforeDST)).toBeNull()
    for (const diff of [{ week: 0 }, { week: undefined }, { week: '9' }, { week: 26 }, { week: 1.5 },
      { date: '2026-03-07' }, { date: date + ' ' }, { date: '2026-02-30' }, { date: '2026-03-15' }]) {
      expect(classroomSlotFrom({ ...selection, ...diff }, sundayNight)).toBeNull()
    }
  })
})
