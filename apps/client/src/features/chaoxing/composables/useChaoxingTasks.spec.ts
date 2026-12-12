import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deferred } from '../../../testing/deferred'
import { useChaoxingTasks, type ChaoxingTaskItem } from './useChaoxingTasks'
import type { ChaoxingHubCore } from './useChaoxingHubCore'
import { demoChaoxingTasks } from '../../../utils/demoChaoxing'
import { readStudyDeadlines, resetStudyDeadlines } from '../../../utils/study_deadlines'

const createMockCore = (cxInvoke: ReturnType<typeof vi.fn>): ChaoxingHubCore =>
  ({
    mutable: {
      disposed: false,
      progressiveRenderRaf: 0,
      lastCourseAutoLoadAt: 0,
      loadMoreObserver: null,
      loadMoreObserverTarget: null
    },
    cxInvoke,
    push: vi.fn()
  }) as unknown as ChaoxingHubCore

describe('useChaoxingTasks 卸载清理与防竞态 (#1434)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    resetStudyDeadlines()
    vi.useRealTimers()
  })

  const batch = (id = '1', { stale = false, failures = 0 } = {}) => {
    const section = (kind: string) => ({
      success: true,
      items: [{ id, name: kind, event_type: kind, course_id: '1', clazz_id: '2' }],
      stats: { ['pending_' + kind]: 1 },
      nearest: { name: kind },
      failed_courses: failures,
      cache_stale: stale
    })
    return { success: true, works: section('work'), exams: section('exam') }
  }

  it('退出课程页保留可信摘要，新一轮失败或注销则不再显示', async () => {
    const pending = deferred()
    const invoke = vi.fn().mockResolvedValueOnce(demoChaoxingTasks())
      .mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(pending.promise)
    const core = { ...createMockCore(invoke), studentId: 'A', demo: true }
    const tasks = useChaoxingTasks(core)
    await tasks.loadTasks()
    tasks.disposeTasks()
    expect(readStudyDeadlines('A', true, Date.now())).toHaveLength(1)
    await tasks.loadTasks()
    expect(readStudyDeadlines('A', true, Date.now())).toEqual([])
    const stale = tasks.loadTasks({ force: true })
    resetStudyDeadlines()
    pending.resolve(demoChaoxingTasks())
    await stale
    expect(readStudyDeadlines('A', true, Date.now())).toEqual([])
  })

  it('手动刷新只遍历一次，作业和考试一起更新', async () => {
    const cxInvoke = vi.fn().mockResolvedValue(batch())
    const tasks = useChaoxingTasks(createMockCore(cxInvoke))
    await Promise.all([tasks.loadTasks({ force: true }), tasks.loadTasks({ force: true })])
    expect(cxInvoke).toHaveBeenCalledTimes(1)
    expect(cxInvoke).toHaveBeenCalledWith('chaoxing_fetch_tasks_all_courses', { force: true })
    expect(tasks.workStats.value.pending_work).toBe(1)
    expect(tasks.examStats.value.pending_exam).toBe(1)
    expect(tasks.exams.value[0]?.name).toBe('exam')
    expect(tasks.nearestWork.value?.name).toBe('work')
    expect(tasks.tasksError.value).toBe('')
  })

  it('过期快照立即可见，后台只刷新一次，无穷过期也不循环', async () => {
    const cxInvoke = vi.fn().mockResolvedValue(batch('old', { stale: true }))
    const tasks = useChaoxingTasks(createMockCore(cxInvoke))
    await tasks.loadTasks()
    expect(tasks.works.value[0]?.id).toBe('old')
    expect(cxInvoke).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2500)
    expect(cxInvoke).toHaveBeenCalledTimes(2)
    expect(cxInvoke).toHaveBeenLastCalledWith('chaoxing_fetch_tasks_all_courses', { force: true })
  })

  it('刷新不完整或单栏异常时，保留同一次完整快照并给出错误提示', async () => {
    const cxInvoke = vi.fn().mockResolvedValueOnce(batch('complete'))
      .mockResolvedValueOnce(batch('half', { failures: 2 }))
      .mockResolvedValueOnce({ ...batch('broken'), exams: null })
    const tasks = useChaoxingTasks(createMockCore(cxInvoke))
    await tasks.loadTasks()
    for (let i = 0; i < 2; i++) {
      await tasks.loadTasks({ force: true })
      expect(tasks.works.value[0]?.id).toBe('complete')
      expect(tasks.exams.value[0]?.id).toBe('complete')
      expect(tasks.tasksError.value).toBeTruthy()
      expect(tasks.tasksLoading.value).toBe(false)
    }
  })

  it('首次加载只拿到部分课程时仍可查看已有任务，明确提示数据不全', async () => {
    const cxInvoke = vi.fn().mockResolvedValue(batch('partial', { failures: 1 }))
    const tasks = useChaoxingTasks(createMockCore(cxInvoke))
    await tasks.loadTasks()
    expect(tasks.works.value[0]?.id).toBe('partial')
    expect(tasks.tasksError.value).toBeTruthy()
  })

  it('离开页面撤掉过期计时器，无法重启后台聚合', async () => {
    const cxInvoke = vi.fn().mockResolvedValue(batch('old', { stale: true }))
    const core = createMockCore(cxInvoke)
    const tasks = useChaoxingTasks(core)
    await tasks.loadTasks()
    core.mutable.disposed = true
    tasks.disposeTasks()
    await vi.advanceTimersByTimeAsync(1500)
    expect(cxInvoke).toHaveBeenCalledTimes(1)
  })

  it('切号后接收新请求，旧响应不能显示或结束新账号的加载状态', async () => {
    const first = deferred()
    const second = deferred()
    const cxInvoke = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const tasks = useChaoxingTasks(createMockCore(cxInvoke))
    const old = tasks.loadTasks()
    tasks.disposeTasks()
    const fresh = tasks.loadTasks()
    first.resolve(batch('old', { stale: true }))
    await old
    expect(tasks.works.value).toEqual([])
    expect(tasks.tasksLoaded.value).toBe(false)
    expect(tasks.tasksLoading.value).toBe(true)
    second.resolve(batch('current'))
    await fresh
    await vi.advanceTimersByTimeAsync(1500)
    expect(tasks.works.value[0]?.id).toBe('current')
    expect(cxInvoke).toHaveBeenCalledTimes(2)
  })

  it('卸载后不写入在途响应，也不回退到含票据的陈旧链接', async () => {
    const pending = deferred()
    const cxInvoke = vi.fn().mockReturnValueOnce(pending.promise)
    const core = createMockCore(cxInvoke)
    const tasks = useChaoxingTasks(core)
    const request = tasks.loadTasks()
    core.mutable.disposed = true
    tasks.disposeTasks()
    pending.resolve(batch())
    await request
    expect(tasks.works.value).toEqual([])
    expect(tasks.tasksLoaded.value).toBe(false)
    expect(await tasks.resolveTaskUrl({ url: 'expired' } as unknown as ChaoxingTaskItem)).toBe('')
    expect(cxInvoke).toHaveBeenCalledTimes(1)
  })
})
