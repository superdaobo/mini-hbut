import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { captureAcademicSession, setAcademicAccount } from './academicSession'
import { fetchWithCache, setCachedData } from '../../utils/api.js'
import { afterScheduleRefresh } from '../../utils/widget_bridge'
import { probeSemesterSchedule, warmupScheduleForStudent } from '../../utils/schedule_prefetch.js'

vi.mock('../../utils/api.js', () => ({
  fetchWithCache: vi.fn(), setCachedData: vi.fn(), getCacheKey: (key: string) => 'test:' + key
}))
vi.mock('../../utils/widget_bridge', () => ({ afterScheduleRefresh: vi.fn(async () => {}) }))
vi.mock('../../utils/debug_logger', () => ({ pushDebugLog: vi.fn() }))

const term = '2026-2027-1'
const schedule = { fromCache: false, timestamp: 1, data: { success: true, data: [{}], meta: { semester: term, start_date: '2026-08-31' } } }
const terms = { fromCache: false, timestamp: 1, data: { success: true, semesters: [term], current: term } }
const mockFetch = vi.mocked(fetchWithCache)
const store = new Map<string, string>()

beforeEach(() => {
  vi.resetAllMocks()
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key)
  })
  setAcademicAccount('a')
})
afterEach(() => {
  setAcademicAccount('')
  vi.unstubAllGlobals()
})

describe('academic session cancellation', () => {
  it('a re-login with the same id never revives an old request', () => {
    const first = captureAcademicSession('a')
    setAcademicAccount('a')
    expect(first.current()).toBe(true)
    expect(captureAcademicSession('b').current()).toBe(false)
    setAcademicAccount('')
    setAcademicAccount('a')
    expect(first.current()).toBe(false)
    expect(first.signal?.aborted).toBe(true)
    expect(captureAcademicSession('a').current()).toBe(true)
  })

  it('cannot commit a late warmup to the cache, lock or widget even if the adapter ignores abort', async () => {
    mockFetch.mockResolvedValueOnce(terms).mockImplementationOnce(async () => {
      setAcademicAccount('b')
      return schedule
    })
    expect(await warmupScheduleForStudent('a', { forceProbe: true })).toMatchObject({ error: 'session-changed' })
    expect(setCachedData).not.toHaveBeenCalled()
    expect(afterScheduleRefresh).not.toHaveBeenCalled()
    expect(store.has('hbu_schedule_lock')).toBe(false)
    expect(store.has('hbu_semester_start_dates')).toBe(false)
    expect(store.has('hbu_schedule_meta')).toBe(false)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('stops after a late semester list and avoids probing any terms for the old account', async () => {
    mockFetch.mockImplementationOnce(async () => {
      setAcademicAccount('')
      return terms
    })
    const result = await warmupScheduleForStudent('a', { forceProbe: true })
    expect(result).toMatchObject({ error: 'session-changed' })
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(await probeSemesterSchedule('a', term)).toMatchObject({ ok: false })
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('coalesces concurrent probes only within a single login', async () => {
    let release!: () => void
    mockFetch.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(schedule) }))
      .mockResolvedValueOnce(schedule)
    const old = probeSemesterSchedule('a', term)
    const same = probeSemesterSchedule('a', term)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    setAcademicAccount('b')
    setAcademicAccount('a')
    const next = probeSemesterSchedule('a', term)
    expect(mockFetch).toHaveBeenCalledTimes(2)
    release()
    expect(await old).toMatchObject({ ok: false })
    expect(await same).toMatchObject({ ok: false })
    expect(await next).toMatchObject({ ok: true, published: true })
  })
})
