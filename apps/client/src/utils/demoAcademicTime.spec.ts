import { afterEach, describe, expect, it, vi } from 'vitest'
import { calendarDay } from '../domain/calendarDay'
import { formatLocalDateKey, parseLocalIsoDate } from '../domain/civilDate'
import { getPreferredSemesterFast } from './semester.js'
import { readStoredSemester } from '../features/schedule/utils/semester'
import { TEST_ACCOUNT } from './test_account.js'
import {
  resolveTestAccountCachePayload as cached,
  resolveTestAccountHttpResponse as http,
  resolveTestAccountNativeResponse as native,
  seedTestAccountCaches
} from './test_account_fixtures.js'
import { demoCalendar, demoClassroomDate, demoTerm } from './demoAcademicTime'
import { buildClassroomCacheKey, classroomQueryFromCacheKey } from './classroom_result.js'

const sid = TEST_ACCOUNT.studentId

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('offline teaching week', () => {
  it.each([
    ['2026-08-31', '2025-2026-2', 'monday'],
    ['2026-09-01', '2026-2027-1', 'tuesday'],
    ['2026-12-27', '2026-2027-1', 'sunday'],
    ['2027-01-01', '2026-2027-1', 'friday'],
    ['2028-02-29', '2027-2028-2', 'tuesday'],
    ['2028-03-12', '2027-2028-2', 'sunday']
  ])('keeps all routes on the same school day for %s', (iso, semester, field) => {
    vi.useFakeTimers()
    const today = parseLocalIsoDate(iso)!
    vi.setSystemTime(today)
    const meta = demoTerm(today)
    const monday = parseLocalIsoDate(meta.start_date)!
    expect(monday.getDay()).toBe(1)
    monday.setDate(monday.getDate() + (meta.current_week - 1) * 7 + (today.getDay() || 7) - 1)
    expect(formatLocalDateKey(monday)).toBe(iso)
    expect(cached('semesters')).toMatchObject({ current: semester })
    const payload = { meta: { ...meta, semester, today: iso }, data: expect.arrayContaining([expect.objectContaining({ semester })]) }
    expect(cached('schedule:' + sid)).toMatchObject(payload)
    expect(http('post', '/api/v2/schedule/query')).toMatchObject(payload)
    expect(native('sync_schedule')).toMatchObject(payload)
    const seeded = new Map<string, unknown>()
    seedTestAccountCaches((key, data) => seeded.set(key, data))
    expect(seeded.get('schedule:' + sid + ':' + semester)).toMatchObject(payload)
    expect(seeded.get('calendar:' + sid + ':current')).toMatchObject({ meta })
    const rows = demoCalendar(today).data
    const found = rows.filter(row => row.zc === meta.current_week && field in row)
    expect(found).toHaveLength(1)
    const [row] = found
    expect(formatLocalDateKey(calendarDay(row.ny, field, row[field]).date!)).toBe(iso)
    expect(native('fetch_classrooms')).toMatchObject({ meta: { date_iso: iso, semester } })
  })

  it('uses the same week, weekday, periods, building and seat filters in all offline classroom routes', () => {
    const today = parseLocalIsoDate('2026-12-31')!
    vi.useFakeTimers()
    vi.setSystemTime(today)
    const query = { student_id: sid, week: 9, weekday: 1, periods: [5, 6, 7, 8], building: '第一教学楼', min_seats: 70, max_seats: 95 }
    const key = buildClassroomCacheKey(sid, query, 'student')
    expect(classroomQueryFromCacheKey(key)).toEqual(query)
    const result = cached(key)
    expect(result).toMatchObject({
      meta: { date_iso: '2027-01-04', periods: [5, 6, 7, 8], total: 1, query_time: today.toISOString() },
      data: [{ name: '一教 101' }]
    })
    expect(http('post', '/api/v2/classroom/query', query)).toEqual(result)
    expect(native('fetch_classrooms', query)).toEqual(result)
    expect(cached(buildClassroomCacheKey(sid, { ...query, min_seats: 96 }, 'student'))).toMatchObject({
      meta: { total: 0 }, data: []
    })
  })

  it('keeps long building names distinct and safely rejects truncated historical encodings', () => {
    const keyOf = (building: string) => buildClassroomCacheKey(sid, { building }, 'student')
    const name = '计算机科学与技术学院:西楼'
    expect(keyOf(name)).not.toBe(keyOf('计算机科学与技术学院:东楼'))
    expect(classroomQueryFromCacheKey(keyOf(name))).toEqual({ student_id: sid, building: name })
    expect(classroomQueryFromCacheKey(keyOf('all'))).toEqual({ student_id: sid })
    expect(classroomQueryFromCacheKey(keyOf('all').replace(':ball:', ':b%F0:'))).toBeNull()
  })

  it('computes a requested classroom weekday in the next year and ignores out-of-range input', () => {
    const date = new Date(2026, 11, 31)
    expect(demoClassroomDate({ week: 9, weekday: 1 }, date)).toMatchObject({ date_iso: '2027-01-04', weekday_name: '周一' })
    expect(demoClassroomDate({ week: 25, weekday: -1 }, date)).toMatchObject({ date_iso: '2026-12-31', weekday: 4 })
  })

  it('never borrows a previous account’s preferred semester or stale demo week', () => {
    const getItem = vi.fn((key: string) => {
      if (key === 'hbu_test_account_session') return '1'
      if (key === 'hbu_schedule_meta') return JSON.stringify({ semester: '2024-2025-1' })
      return null
    })
    vi.stubGlobal('localStorage', { getItem })
    expect(getPreferredSemesterFast(new Date(2026, 10, 9))).toBe('2026-2027-1')
    expect(readStoredSemester()).toBe('')
    expect(getItem).not.toHaveBeenCalledWith('hbu_schedule_meta')
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 8))
    const old = native('sync_schedule')
    vi.setSystemTime(new Date(2026, 10, 9))
    expect(native('sync_schedule')).not.toEqual(old)
  })
})
