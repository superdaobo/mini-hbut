import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChaoxingTasks } from './useChaoxingTasks'
import type { ChaoxingHubCore } from './useChaoxingHubCore'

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
    vi.useRealTimers()
  })

  it('disposeTasks 取消待执行的 cache_stale 静默刷新定时器，避免卸载后继续发起聚合', async () => {
    const cxInvoke = vi.fn().mockResolvedValue({
      success: true,
      items: [],
      stats: {},
      nearest: null,
      cache_stale: true
    })
    const core = createMockCore(cxInvoke)
    const tasks = useChaoxingTasks(core)

    await tasks.loadTasks()
    expect(cxInvoke).toHaveBeenCalledTimes(2)

    // 卸载前清理定时器并置位 disposed
    core.mutable.disposed = true
    tasks.disposeTasks()

    await vi.advanceTimersByTimeAsync(1500)
    expect(cxInvoke).toHaveBeenCalledTimes(2)
  })

  it('组件卸载期间在途请求返回时不再回写状态', async () => {
    let resolveWork: (v: any) => void = () => {}
    const cxInvoke = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveWork = resolve
        })
    )
    const core = createMockCore(cxInvoke)
    const tasks = useChaoxingTasks(core)

    const promise = tasks.loadTasks()
    core.mutable.disposed = true
    tasks.disposeTasks()
    resolveWork({
      success: true,
      items: [{ id: '1', name: '作业1' }],
      stats: { pending_work: 1 }
    })
    await promise

    expect(tasks.works.value).toEqual([])
    expect(tasks.tasksLoaded.value).toBe(false)
  })
})
