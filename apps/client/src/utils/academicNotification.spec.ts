import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { refreshScheduleSilently } from './notify_center_checks'
import { readScheduleLock, updateStoredScheduleMeta, writeScheduleLock } from './schedule_prefetch.js'

const { post, cache } = vi.hoisted(() => ({ post: vi.fn(), cache: vi.fn() }))
vi.mock('./axios_adapter.js', () => ({ default: { post } }))
vi.mock('./api.js', () => ({
  setCachedData: cache, getCachedData: vi.fn(), getCacheKey: (key: string) => key, LONG_TTL: 60_000
}))
vi.mock('./widget_bridge', () => ({ writeElectricityToWidget: vi.fn(), writeExamToWidget: vi.fn() }))
vi.mock('./debug_logger', () => ({ pushDebugLog: vi.fn() }))
vi.mock('../platform', () => ({ platformBridge: {} }))

const sid = 'student-a'
const term = '2026-2027-1'
const store = new Map<string, string>()
const key = 'hbu_schedule_meta'
const meta = () => JSON.parse(store.get(key) ?? '{}')
const original = { semester: term, start_date: '2026-08-31', total_weeks: 20, current_week: 5, vacation_notice: 'break' }
const setItem = vi.fn((k: string, v: string) => store.set(k, v))

beforeEach(() => {
  vi.clearAllMocks()
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null, setItem, removeItem: (k: string) => store.delete(k)
  })
  updateStoredScheduleMeta(original)
})

afterEach(() => vi.unstubAllGlobals())

describe('one term at a time across notification, timetable and dashboard updates', () => {
  it('retains same-term details, clears a withdrawn notice and skips unchanged writes', async () => {
    setItem.mockClear()
    updateStoredScheduleMeta(original)
    expect(setItem).not.toHaveBeenCalled()
    post.mockResolvedValueOnce({ data: { success: true, data: [{}], meta: { semester: term, current_week: 6 } } })
    expect(await refreshScheduleSilently(sid)).toMatchObject({ success: true, semester: term })
    expect(meta()).toMatchObject({ ...original, current_week: 6 })
    updateStoredScheduleMeta({ semester: term, vacation_notice: '', current_week: 0 })
    expect(meta()).toMatchObject({ vacation_notice: '', current_week: 0 })
  })

  it('does not leak dates, week limits or vacation notices to a new term', () => {
    updateStoredScheduleMeta({ semester: '2026-2027-2' })
    expect(meta()).toMatchObject({ start_date: '', current_week: 1, total_weeks: 25, vacation_notice: '' })
  })

  it.each([
    ['2025-2026-2', 1, false],
    ['2026-2027-2', 0, false],
    ['2026-2027-2', 1, true]
  ] as const)('preserves the lock for %s with %i rows, pending = %s', async (incoming, length, pending) => {
    writeScheduleLock(sid, term, 'term-start')
    post.mockResolvedValueOnce({ data: {
      success: true, data: Array.from({ length }, () => ({})),
      meta: { semester: incoming, start_date: '2027-03-01', current_week: 2 }
    } })
    expect(await refreshScheduleSilently(sid)).toMatchObject({ pending_switch: pending, semester: term })
    expect(meta()).toMatchObject(original)
    expect(readScheduleLock(sid)).toBe(term)
    expect(store.has('hbu_schedule_switch_pending')).toBe(pending)
    expect(cache).toHaveBeenCalledTimes(1)
    expect(cache).toHaveBeenCalledWith('schedule:' + sid + ':' + incoming, expect.anything())
  })

  it('does not refresh the widget or cache from an offline response', async () => {
    post.mockResolvedValueOnce({ data: { success: true, offline: true, data: [], meta: { semester: term } } })
    expect(await refreshScheduleSilently(sid)).toMatchObject({ success: false })
    expect(cache).not.toHaveBeenCalled()
    expect(meta()).toMatchObject(original)
  })
})
