import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useClassroomDeadline } from './useClassroomDeadline'

describe('空教室状态过期', () => {
  const now = new Date(2026, 11, 11, 10, 7).getTime()
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(now)
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('document', new EventTarget())
    vi.stubGlobal('navigator', { onLine: true })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  function setup() {
    const scope = effectScope()
    const at = ref<number | null>(null)
    const expire = vi.fn(() => { at.value = null })
    scope.run(() => useClassroomDeadline(() => at.value, expire))
    return { scope, at, expire }
  }

  it('重新查询取代旧计时器，过期只回调一次', () => {
    const { scope, at, expire } = setup()
    at.value = now - 55_000
    vi.advanceTimersByTime(2_000)
    at.value = Date.now()
    vi.advanceTimersByTime(59_999)
    expect(expire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(expire).toHaveBeenCalledWith('expired')
    expect(vi.getTimerCount()).toBe(0)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(expire).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('断网、休眠后唤醒和离线缓存命中都会撤回判断', () => {
    const { scope, at, expire } = setup()
    at.value = now
    window.dispatchEvent(new Event('offline'))
    expect(expire).toHaveBeenLastCalledWith('offline')
    at.value = now
    vi.setSystemTime(now + 60_000)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(expire).toHaveBeenLastCalledWith('expired')
    vi.stubGlobal('navigator', { onLine: false })
    at.value = Date.now()
    expect(expire).toHaveBeenLastCalledWith('offline')
    expect(expire).toHaveBeenCalledTimes(3)
    scope.stop()
  })

  it('关闭、离开页面和无结果的搜索均无残留计时器或事件', () => {
    const { scope, at, expire } = setup()
    window.dispatchEvent(new Event('offline'))
    at.value = now
    at.value = null
    expect(vi.getTimerCount()).toBe(0)
    at.value = now
    scope.stop()
    window.dispatchEvent(new Event('offline'))
    vi.advanceTimersByTime(90_000)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(expire).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})
