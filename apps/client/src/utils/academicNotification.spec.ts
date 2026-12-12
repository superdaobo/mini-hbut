import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkElectricity, checkExams, checkGrades, refreshScheduleSilently, syncWidgetData } from './notify_center_checks'
import { saveDorm } from './dorm_selection'
import { getNotifySettings } from './notify_center_util'
import { writeElectricityToWidget, writeExamToWidget } from './widget_bridge'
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

describe('cancelled notification checks', () => {
  it('rejects late responses without changing cached data or signature baselines', async () => {
    const before = new Map(store)
    const settings = getNotifySettings()
    const inactive = () => false
    post.mockResolvedValue({ data: { success: true, data: [{}], meta: { semester: term, current_week: 14 } } })
    const results = await Promise.all([
      refreshScheduleSilently(sid, inactive), checkGrades(sid, settings, [], inactive), checkExams(sid, settings, [], inactive)
    ])
    expect(results.every(result => !result.success)).toBe(true)
    expect(cache).not.toHaveBeenCalled()
    expect(store).toEqual(before)
  })

  it('rechecks account ownership after awaiting the first widget', async () => {
    let active = true
    vi.mocked(writeElectricityToWidget).mockImplementationOnce(async () => { active = false })
    await syncWidgetData({
      electricity: { success: true, configured: true, quantity: 14 },
      exams: { success: true, upcoming: [] }
    }, () => active)
    expect(writeElectricityToWidget).toHaveBeenCalledTimes(1)
    expect(writeExamToWidget).not.toHaveBeenCalled()
  })

  it('never uses an unowned legacy selection to start a lookup for another account', async () => {
    store.set('last_dorm_selection', JSON.stringify(['a', 'b', '1', 'other']))
    store.set('cache:electricity:other:a-b-1-other', JSON.stringify({ timestamp: 123, data: { quantity: 42 } }))
    post.mockResolvedValue({ data: { success: true, quantity: 9 } })
    const result = await checkElectricity(sid, getNotifySettings(), [])
    expect(result.configured).toBe(false)
    expect(post).not.toHaveBeenCalled()
  })

  it('cannot write an older room to the widget once the selection has changed', async () => {
    store.set('last_dorm_selection', JSON.stringify(['a', 'b', '1', 'new']))
    store.set('cache:electricity:student-a:a-b-1-new', JSON.stringify({ timestamp: 123, data: { quantity: 8 } }))
    await syncWidgetData({
      studentId: sid,
      electricity: { success: true, configured: true, selectedPath: ['a', 'b', '1', 'old'], quantity: 18 }
    })
    expect(writeElectricityToWidget).not.toHaveBeenCalled()
  })

  it('cannot publish a balance after the room selection changes', async () => {
    saveDorm(sid, ['a', 'b', '1', 'old'])
    post.mockImplementationOnce(async () => {
      saveDorm(sid, ['a', 'b', '1', 'new'])
      return { data: { success: true, quantity: 0 } }
    })
    const queue: { title?: unknown }[] = []
    expect((await checkElectricity(sid, getNotifySettings(), queue)).success).toBe(false)
    expect(post).toHaveBeenCalledTimes(1)
    expect(queue).toEqual([])
    expect([...store.keys()].some(key => key.startsWith('hbu_notify_power_state:'))).toBe(false)
  })
})

describe('notification and widget meter readings', () => {
  it.each([undefined, null, '', false, 'unavailable'])('does not create a false zero from %s', async quantity => {
    await syncWidgetData({ electricity: { success: true, configured: true, quantity }, exams: { success: true, offline: true, upcoming: [] } })
    expect(writeElectricityToWidget).not.toHaveBeenCalled()
    expect(writeExamToWidget).not.toHaveBeenCalled()
  })

  it('preserves actual zero and omits an unknown second meter', async () => {
    await syncWidgetData({ electricity: { success: true, configured: true, quantity: '0', acQuantity: null } })
    expect(writeElectricityToWidget).toHaveBeenCalledWith(expect.objectContaining({ quantity: 0 }))
    expect(vi.mocked(writeElectricityToWidget).mock.calls[0][0]).not.toHaveProperty('acQuantity')
  })

  it('does not re-alert after a missing reading between two real low readings', async () => {
    saveDorm(sid, ['a', 'b', 'merged_5_31_32', 'room--31-101'], '', 'room--32-1101')
    const settings = { ...getNotifySettings(), enablePowerNotice: true }
    const queue: { title?: unknown }[] = []
    for (const [light, ac] of [[22, 0], [22, null], [null, null], [22, 0]]) {
      post.mockResolvedValueOnce({ data: { success: true, quantity: light } })
        .mockResolvedValueOnce({ data: { success: true, quantity: ac } })
      const result = await checkElectricity(sid, settings, queue)
      expect(result.success).toBe(light !== null || ac !== null)
    }
    expect(queue).toHaveLength(1)
  })
})
