import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachLiquidGlassPerfGuard } from './useLiquidGlassPerf'

let detach: (() => void) | undefined
afterEach(() => {
  detach?.()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function setup(automatic = true) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const attributes = new Map([['data-ui-liquid', 'on']])
  const change = vi.fn()
  let interval = 40
  const control = vi.fn<() => object | null>(() => null)
  const sheet = vi.fn<() => object | null>(() => null)
  vi.stubGlobal('document', { querySelector: sheet, documentElement: {
    getAttribute: (key: string) => attributes.get(key) ?? null,
    setAttribute: (key: string, value: string) => attributes.set(key, value),
    removeAttribute: (key: string) => attributes.delete(key)
  } })
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    setTimeout, clearTimeout, closest: control,
    requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), interval),
    cancelAnimationFrame: clearTimeout
  }))
  const guard = attachLiquidGlassPerfGuard(change, automatic)
  detach = guard.detach
  const send = (type: string, pointerId = 7) => {
    window.dispatchEvent(Object.assign(new Event(type), { button: 0, isPrimary: true, pointerId }))
  }
  const sample = (ms = 40) => {
    interval = ms
    send('wheel')
    vi.advanceTimersByTime(640)
  }
  return { send, sample, change, control, sheet, attributes, isIdle: guard.isIdle }
}

describe('liquid glass performance guard', () => {
  it('keeps the first shader hand-off out of a press, drag and inertial scroll', () => {
    const { send, isIdle } = setup()
    expect(isIdle()).toBe(true)
    send('pointerdown')
    vi.advanceTimersByTime(1800)
    expect(isIdle()).toBe(false)
    send('pointerup')
    vi.advanceTimersByTime(260)
    send('scroll')
    vi.advanceTimersByTime(379)
    expect(isIdle()).toBe(false)
    vi.advanceTimersByTime(1)
    expect(isIdle()).toBe(true)
  })

  it.each(['pointerup', 'pointercancel', 'blur'])('waits for %s and the last inertial scroll before changing renderer', event => {
    const { send, sample, change, attributes } = setup()
    send('pointerdown')
    sample()
    sample()
    send('pointerup', 8)
    vi.advanceTimersByTime(1000)
    expect(change).not.toHaveBeenCalled()
    send(event)
    vi.advanceTimersByTime(300)
    send('scroll')
    vi.advanceTimersByTime(379)
    expect(change).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(change.mock.calls).toEqual([[true]])
    expect(attributes.get('data-ui-liquid-perf')).toBe('balanced')
    sample(16)
    sample(16)
    expect(change).toHaveBeenCalledTimes(1)
    sample(16)
    expect(change.mock.calls).toEqual([[true], [false]])
    expect(attributes.has('data-ui-liquid-perf')).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('counts page gestures, not presses inside a sheet or a switch drag', () => {
    const { send, sample, change, control } = setup()
    control.mockReturnValue({})
    send('touchmove')
    expect(vi.getTimerCount()).toBe(0)
    sample()
    sample()
    expect(change).not.toHaveBeenCalled()
    control.mockReturnValue(null)
    sample()
    expect(change).not.toHaveBeenCalled()
    sample()
    expect(change).toHaveBeenCalledWith(true)
  })

  it('does not repaint an open sheet when a previous scroll finishes', () => {
    const { send, sample, change, sheet } = setup()
    send('pointerdown')
    sample()
    sample()
    sheet.mockReturnValue({})
    send('pointerup')
    vi.advanceTimersByTime(600)
    expect(change).not.toHaveBeenCalled()
    sheet.mockReturnValue(null)
    sample()
    expect(change).not.toHaveBeenCalled()
    sample()
    expect(change).toHaveBeenCalledWith(true)
  })

  it('keeps gesture tracking but never downgrades an explicit standard setting', () => {
    const { send, sample, change, isIdle } = setup(false)
    send('touchmove')
    expect(isIdle()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    sample()
    sample()
    expect(isIdle()).toBe(true)
    expect(change).not.toHaveBeenCalled()
  })

  it('never changes the renderer in the middle of a wheel gesture or after teardown', () => {
    const { send, sample, change } = setup()
    sample()
    for (let i = 0; i < 10; i++) {
      send('wheel')
      vi.advanceTimersByTime(90)
    }
    expect(change).not.toHaveBeenCalled()
    detach?.()
    send('wheel')
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(2000)
    expect(change).not.toHaveBeenCalled()
  })
})
