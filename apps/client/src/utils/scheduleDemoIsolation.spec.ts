import { afterEach, expect, it, vi } from 'vitest'
import { TEST_ACCOUNT } from './test_account.js'
import {
  migrateLegacyCalendarStartDateCaches, readSemesterStartDates, readScheduleLockDetail, writeScheduleLock,
  recordSemesterStartDate, updateStoredScheduleMeta, warmupScheduleForStudent, readScheduleRenderSnapshot,
  probeSemesterSchedule, getCachedScheduleSnapshot, markScheduleSwitchPending, queueScheduleSemesterPopup
} from './schedule_prefetch.js'
import { afterScheduleRefresh } from './widget_bridge'

vi.mock('./widget_bridge', () => ({ afterScheduleRefresh: vi.fn(async () => {}) }))
vi.mock('axios', () => ({ default: { post: vi.fn(), get: vi.fn() } }))
afterEach(() => vi.unstubAllGlobals())

it('keeps legacy calendar migration, locks, stale weeks and widgets out of an offline demo', async () => {
  const sid = TEST_ACCOUNT.studentId
  const term = '2026-2027-1'
  const initial = new Map([
    ['hbu_test_account_session', '1'],
    ['hbu_schedule_meta', JSON.stringify({ semester: term, start_date: '2026-09-07' })],
    ['hbu_schedule_lock', JSON.stringify({ semester: term, student_id: 'previous' })],
    ['hbu_semester_start_dates', JSON.stringify({ [term]: '2026-09-07' })],
    ['hbu_schedule_switch_pending', JSON.stringify({ student_id: 'previous' })],
    ['hbu_schedule_popup_pending', JSON.stringify({ student_id: 'previous' })],
    ['hbu_schedule_render_snapshot_v1:' + sid, '{"stale":true}']
  ])
  const store = new Map(initial)
  const getItem = vi.fn((key: string) => store.get(key) ?? null)
  vi.stubGlobal('localStorage', {
    getItem, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k)
  })
  expect(migrateLegacyCalendarStartDateCaches(sid)).toEqual({ migrated: false, clearedKeys: [] })
  expect(readSemesterStartDates()).toEqual({})
  expect(readScheduleLockDetail(sid)).toBeNull()
  expect(readScheduleRenderSnapshot(sid)).toBeNull()
  expect(getCachedScheduleSnapshot(sid, term)).toBeNull()
  recordSemesterStartDate(term, '2026-08-31')
  updateStoredScheduleMeta({ semester: term })
  writeScheduleLock(sid, term)
  markScheduleSwitchPending(sid, term)
  queueScheduleSemesterPopup(sid, term)
  const result = await warmupScheduleForStudent(sid, { forceProbe: true })
  expect(result).toMatchObject({ success: true, source: 'demo', payload: { meta: { current_week: 8 } } })
  const present = (result as { semester: string }).semester
  expect(await probeSemesterSchedule(sid, present)).toMatchObject({ ok: true, semester: present })
  expect(await probeSemesterSchedule(sid, '1998-1999-1')).toMatchObject({ published: false })
  expect(await warmupScheduleForStudent('previous')).toMatchObject({ success: false })
  expect(afterScheduleRefresh).not.toHaveBeenCalled()
  expect(store).toEqual(initial)
  expect(getItem).not.toHaveBeenCalledWith('hbu_semester_start_dates')
  expect(getItem).not.toHaveBeenCalledWith('hbu_schedule_render_snapshot_v1:' + sid)
  store.delete('hbu_test_account_session')
  expect(readSemesterStartDates()[term]).toBe('2026-09-07')
  expect(readScheduleLockDetail('previous')).toMatchObject({ semester: term })
})
