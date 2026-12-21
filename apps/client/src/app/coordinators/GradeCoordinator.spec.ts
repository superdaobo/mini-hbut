import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref, type EffectScope } from 'vue'
import type { AppRuntime } from '../contracts/runtime'
import { createGradeCoordinator } from './GradeCoordinator'

const api = vi.hoisted(() => ({
  post: vi.fn(),
  invoke: vi.fn(),
  setCachedData: vi.fn(),
  clearCacheByPrefix: vi.fn(),
  getStaleCachedData: vi.fn(),
  toast: vi.fn()
}))
vi.mock('axios', () => ({ default: { post: api.post } }))
vi.mock('../../platform/native', () => ({
  isTauriRuntime: () => true,
  isNativeHostRuntime: () => true,
  invokeNative: api.invoke
}))
vi.mock('../../utils/toast', () => ({ showToast: api.toast }))
vi.mock('../../utils/api.js', () => ({
  ...api,
  fetchWithCache: async (_: string, fetcher: () => Promise<unknown>) => ({ data: await fetcher() })
}))

let scope: EffectScope
const setup = () => {
  scope = effectScope()
  const state = {
    studentId: ref('12'), currentView: ref('grades'), gradeTeacherCache: ref(null),
    gradeTeacherCacheSid: ref(''), gradeData: ref<unknown[]>([]), gradesOffline: ref(false),
    gradesSyncTime: ref(''), lastGradeRefreshUsedOffline: ref(false), isLoading: ref(false),
    mutable: { gradeNavigationToken: 0, gradeTeacherRefreshTimer: null, gradeRealtimeRetryTimer: null }
  }
  const grade = scope.run(() => createGradeCoordinator({ state } as unknown as AppRuntime))!
  return { state, grade }
}
const deferred = () => {
  let resolve!: (value: unknown) => void
  const promise = new Promise<unknown>((done) => { resolve = done })
  return { promise, resolve }
}
const grades = (data: unknown[], extra = {}) => ({ data: { success: true, data, ...extra } })

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout })
  vi.resetAllMocks()
  api.invoke.mockResolvedValue({ success: false })
})
afterEach(() => {
  scope.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('grade view lifetime', () => {
  it('keeps the latest response and updates only its account shards', async () => {
    const { grade, state } = setup()
    const slow = deferred()
    const latest = [{ term: '__proto__', id: 2 }]
    api.post.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(grades(latest))
    const first = grade.loadGradesForCurrentView()
    await grade.handleRefreshGrades()
    expect(api.post.mock.calls[0][2].signal.aborted).toBe(true)
    slow.resolve(grades([{ term: '2025' }]))
    expect(await first).toBe(false)
    expect(state.gradeData.value).toEqual(latest)
    expect(state.isLoading.value).toBe(false)
    expect(api.clearCacheByPrefix).toHaveBeenCalledExactlyOnceWith('grades:12:')
    expect(api.setCachedData).toHaveBeenCalledExactlyOnceWith('grades:12:__proto__', { success: true, data: latest })
    expect(api.toast).toHaveBeenCalledTimes(1)
  })

  it('cannot restart a teacher poll after leaving and reopening the same view', async () => {
    const { grade, state } = setup()
    const poll = deferred()
    api.post.mockResolvedValue(grades([{ kcbh: 'math' }], { teacher_enrichment_pending: true }))
    api.invoke.mockResolvedValueOnce({ success: false }).mockReturnValueOnce(poll.promise)
    await grade.loadGradesForCurrentView()
    await vi.advanceTimersByTimeAsync(1800)
    expect(api.invoke).toHaveBeenCalledTimes(2)
    state.currentView.value = 'dashboard'
    state.currentView.value = 'grades'
    poll.resolve({ by_kcbh: { math: 'old' } })
    await vi.advanceTimersByTimeAsync(15000)
    expect(api.invoke).toHaveBeenCalledTimes(2)
    expect(state.gradeTeacherCache.value).toBeNull()
    expect(state.mutable.gradeTeacherRefreshTimer).toBeNull()
  })

  it('ignores an old session even when the same student signs in again', async () => {
    const { grade, state } = setup()
    const first = deferred()
    api.post.mockReturnValue(first.promise)
    const refresh = grade.handleRefreshGrades()
    state.studentId.value = ''
    state.studentId.value = '12'
    first.resolve(grades([{ term: '2024' }]))
    await refresh
    expect(api.toast).not.toHaveBeenCalled()
    expect(api.setCachedData).not.toHaveBeenCalled()
    expect(state.gradeData.value).toEqual([])
    expect(state.isLoading.value).toBe(false)
  })

  it('previews stale data without launching extra requests and cancels offline retries on dispose', async () => {
    const { grade, state } = setup()
    const pending = deferred()
    api.getStaleCachedData.mockReturnValue(grades([{ id: 1 }], { teacher_enrichment_pending: true }))
    api.post.mockReturnValue(pending.promise)
    const result = grade.loadGradesForCurrentView()
    expect(state.gradeData.value).toEqual([{ id: 1 }])
    expect(state.gradesOffline.value).toBe(true)
    await vi.advanceTimersByTimeAsync(180000)
    expect(api.invoke).not.toHaveBeenCalled()
    pending.resolve(grades([{ id: 1 }], { offline: true }))
    await result
    expect(state.mutable.gradeRealtimeRetryTimer).not.toBeNull()
    scope.stop()
    await vi.advanceTimersByTimeAsync(180000)
    expect(state.mutable.gradeRealtimeRetryTimer).toBeNull()
    expect(api.post).toHaveBeenCalledTimes(1)
  })

  it('resolves scoped teachers only, preserving ambiguous or invalid entries', async () => {
    const { grade, state } = setup()
    api.post.mockResolvedValue(grades([
      { kcbh: 'M', term: 'A' }, { kcbh: 'M' }, { kcbh: 'constructor' },
      { kcbh: 'M', term: 'B', course_teacher: 'existing' }, { kcbh: 'U' }
    ]))
    api.invoke.mockResolvedValue({
      semesters: { A: { M: 'first', U: 'same' }, B: { M: 'second', U: 'same' } },
      by_kcbh: { M: 'ambiguous' }
    })
    await grade.loadGradesForCurrentView()
    expect(state.gradeData.value).toEqual([
      { kcbh: 'M', term: 'A', course_teacher: 'first' }, { kcbh: 'M' }, { kcbh: 'constructor' },
      { kcbh: 'M', term: 'B', course_teacher: 'existing' }, { kcbh: 'U', course_teacher: 'same' }
    ])
  })

  it('preserves the last good shards for malformed success, including an empty object', async () => {
    const { grade } = setup()
    api.post.mockResolvedValue({ data: { success: true, data: {} } })
    expect(await grade.loadGradesForCurrentView()).toBe(false)
    expect(api.clearCacheByPrefix).not.toHaveBeenCalled()
  })
})
