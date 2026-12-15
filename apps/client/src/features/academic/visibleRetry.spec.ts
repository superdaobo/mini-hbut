import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createVisibleRetry } from './visibleRetry'

const setUp = () => {
  const doc = Object.assign(new EventTarget(), { hidden: false })
  const win = new EventTarget()
  const net = { onLine: true }
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', win)
  vi.stubGlobal('navigator', net)
  const callback = vi.fn()
  const retry = createVisibleRetry(8000, callback)
  return { doc, win, net, retry, callback }
}

describe('academic refresh backoff', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('maintains a single timer, backs off and resets after a manual read', () => {
    const { retry, callback } = setUp()
    for (const ms of [8000, 16000, 32000, 60000, 60000]) {
      retry.schedule()
      retry.schedule()
      expect(vi.getTimerCount()).toBe(1)
      vi.advanceTimersByTime(ms - 1)
      expect(callback).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(callback).toHaveBeenCalledTimes(1)
      callback.mockClear()
    }
    retry.clear()
    retry.schedule()
    vi.advanceTimersByTime(8000)
    expect(callback).toHaveBeenCalledTimes(1)
  })

  it('stops timers while hidden or disconnected and resumes once when both clear', () => {
    const { doc, win, net, retry, callback } = setUp()
    retry.schedule()
    doc.hidden = true
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(vi.getTimerCount()).toBe(0)
    net.onLine = false
    doc.hidden = false
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(callback).not.toHaveBeenCalled()
    net.onLine = true
    win.dispatchEvent(new Event('online'))
    win.dispatchEvent(new Event('online'))
    expect(callback).toHaveBeenCalledTimes(1)
  })

  it('leaves no retry or event listener after an offline view closes', () => {
    const { win, net, retry, callback } = setUp()
    net.onLine = false
    retry.schedule()
    expect(vi.getTimerCount()).toBe(0)
    retry.clear()
    net.onLine = true
    win.dispatchEvent(new Event('online'))
    expect(callback).not.toHaveBeenCalled()
  })
})
