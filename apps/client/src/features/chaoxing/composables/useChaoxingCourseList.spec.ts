import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { deferred } from '../../../testing/deferred'
import { useChaoxingCourseList } from './useChaoxingCourseList'
import type { ChaoxingHubCore } from './useChaoxingHubCore'

vi.mock('../../../utils/debug_logger', () => ({ pushDebugLog: vi.fn() }))

const payload = (title = '课程', cached = false, age = 0) => ({
  success: true,
  courses: [{ course_id: 'course', clazz_id: 'class', name: title }],
  cached,
  sync_time: new Date(Date.now() - age).toISOString(),
  platform_status: { connected: true }
})

const mountList = (cxInvoke: ReturnType<typeof vi.fn>) => {
  const core = {
    mutable: { disposed: false }, cxInvoke,
    loading: ref(false), refreshing: ref(false), error: ref('')
  } as unknown as ChaoxingHubCore
  const scope = effectScope()
  const list = scope.run(() => useChaoxingCourseList(core))!
  return { core, list, scope }
}

describe('学习通课程首屏和延迟刷新', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('缓存列表不等待远程会话探测，且不把历史连接状态标为当前状态', async () => {
    const status = deferred()
    const invoke = vi.fn().mockResolvedValueOnce(payload('缓存', true)).mockReturnValueOnce(status.promise)
    const { core, list, scope } = mountList(invoke)
    const pending = list.loadList()
    await nextTick()
    await nextTick()
    expect(list.visibleCourses.value[0]?.title).toBe('缓存')
    expect(core.loading.value).toBe(false)
    expect(list.badgeType.value).toBe('warning')
    status.resolve({ success: true, connected: true })
    await pending
    await nextTick()
    expect(list.badgeType.value).toBe('success')
    scope.stop()
  })

  it('联网响应已有状态时不二次探测，离线响应不启动联网检查', async () => {
    const invoke = vi.fn().mockResolvedValueOnce(payload()).mockResolvedValueOnce({ ...payload('旧课', true), offline: true })
    const { list, scope } = mountList(invoke)
    await list.loadList({ force: true })
    expect(list.badgeType.value).toBe('success')
    await list.loadList()
    expect(list.listOffline.value).toBe(true)
    expect(list.badgeType.value).toBe('warning')
    expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(['chaoxing_fetch_courses', 'chaoxing_fetch_courses'])
    scope.stop()
  })

  it('用户手动刷新优先，旧快照的延迟刷新和会话响应不会覆盖新数据', async () => {
    const status = deferred()
    const invoke = vi.fn()
      .mockResolvedValueOnce(payload('缓存', true))
      .mockReturnValueOnce(status.promise)
      .mockResolvedValueOnce(payload('已过期', true, 3600_000))
      .mockResolvedValueOnce(payload('刚刷新'))
    const { list, scope } = mountList(invoke)
    await list.loadList()
    await list.loadList()
    await list.loadList({ force: true })
    status.resolve({ connected: false })
    await vi.advanceTimersByTimeAsync(1200)
    expect(invoke).toHaveBeenCalledTimes(4)
    expect(list.courses.value[0].title).toBe('刚刷新')
    expect(list.badgeType.value).toBe('success')
    scope.stop()
  })

  it('切换账号即清空课程、筛选条件和统计，拒绝旧页面在途响应', async () => {
    const first = deferred()
    const second = deferred()
    const invoke = vi.fn().mockResolvedValueOnce(payload()).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const { core, list, scope } = mountList(invoke)
    await list.loadList()
    list.searchQuery.value = '旧'
    const stale = list.loadList({ silent: true, force: true })
    list.resetList()
    expect(list.courses.value).toEqual([])
    expect(list.searchQuery.value).toBe('')
    const fresh = list.loadList()
    first.resolve(payload('旧账号'))
    await stale
    expect(core.loading.value).toBe(true)
    expect(core.refreshing.value).toBe(false)
    expect(list.courses.value).toEqual([])
    second.resolve(payload('新账号'))
    await fresh
    expect(list.courses.value[0].title).toBe('新账号')
    scope.stop()
  })

  it('延迟刷新只触发一次，离开页面后取消', async () => {
    const invoke = vi.fn().mockResolvedValue(payload('过期', true, 3600_000))
    const { list, scope } = mountList(invoke)
    await list.loadList()
    await vi.advanceTimersByTimeAsync(1000)
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(invoke).toHaveBeenLastCalledWith('chaoxing_fetch_courses', { force: true })
    await list.loadList()
    scope.stop()
    await vi.advanceTimersByTimeAsync(1000)
    expect(invoke).toHaveBeenCalledTimes(3)
  })
})
