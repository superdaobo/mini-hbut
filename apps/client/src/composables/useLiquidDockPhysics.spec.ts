import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { useLiquidDockPhysics } from './useLiquidDockPhysics'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  vi.unstubAllGlobals()
})
function setup(enabled = true) {
  const frames = new Map<number, FrameRequestCallback>()
  let frame = 0
  let now = 0
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    innerWidth: 400,
    requestAnimationFrame: (cb: FrameRequestCallback) => { frames.set(++frame, cb); return frame },
    cancelAnimationFrame: (id: number) => frames.delete(id)
  }))
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    documentElement: { getAttribute: () => enabled ? 'on' : 'off' }, hidden: false
  }))
  vi.stubGlobal('performance', { now: () => now })
  const css = new Map<string, string>()
  const setProperty = vi.fn((key: string, value: string) => css.set(key, value))
  const bounds = vi.fn(() => ({ left: 14, width: 372, top: 752, bottom: 816, height: 64 }))
  const tabBarRef = shallowRef({
    style: { setProperty }, getBoundingClientRect: bounds, setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(), hasPointerCapture: () => true
  } as unknown as HTMLElement)
  const activeTab = ref('home')
  const select = vi.fn((tab: string) => { activeTab.value = tab })
  const scope = effectScope()
  const dock = scope.run(() => useLiquidDockPhysics({ tabBarRef, activeTab, onSelectTab: select }))!
  cleanups.push(() => { dock.dispose(); scope.stop() })
  const step = (limit = 180, dt = 16) => {
    for (let i = 0; i < limit && frames.size; i++) {
      const queue = [...frames.values()]
      frames.clear()
      now += dt
      queue.forEach(cb => cb(now))
    }
  }
  const e = (index: number, pointerId = 2, y = 784) => ({
    pointerId, clientX: 65 + 90 * index, clientY: y, button: 0, isPrimary: true, preventDefault: vi.fn()
  }) as unknown as PointerEvent
  dock.syncInitial()
  return { dock, frames, step, bounds, setProperty, css, select, e, activeTab }
}

describe('liquid dock interaction', () => {
  it.each([8, 16, 32])('sleeps during a settled press, then resumes and lands once at %d ms frames', async dt => {
    const { dock, frames, step, bounds, setProperty, css, select, e } = setup()
    dock.onPointerDown(e(0))
    step(300, dt)
    expect(frames.size).toBe(0)
    expect(dock.isLiquidEngaged.value).toBe(true)
    expect(Number(css.get('--lg-pill-lift'))).toBeCloseTo(1, 2)
    const written = setProperty.mock.calls.length
    step(60, dt)
    expect(setProperty).toHaveBeenCalledTimes(written)
    dock.onPointerMove(e(1.9))
    expect(frames.size).toBe(1)
    step(300, dt)
    expect(frames.size).toBe(0)
    expect(Number(css.get('--lg-pill-x'))).toBeCloseTo(1.9, 2)
    expect(dock.hoveredTabIndex.value).toBe(2)
    dock.onPointerUp(e(2))
    dock.onPointerCancel(e(2))
    await nextTick()
    step(300, dt)
    expect(frames.size).toBe(0)
    expect(bounds).toHaveBeenCalledTimes(1)
    expect(select.mock.calls).toEqual([['notifications']])
    expect(Number(css.get('--lg-pill-x'))).toBe(2)
    expect(Number(css.get('--lg-pill-lift'))).toBe(0)
    expect(dock.isLiquidEngaged.value).toBe(false)
  })
  it('cancels an overshoot and ignores secondary pointers', () => {
    const { dock, step, select, e, css } = setup()
    dock.onPointerDown(e(0))
    dock.onPointerMove(e(8))
    dock.onPointerUp(e(1, 3))
    step()
    expect(Number(css.get('--lg-pill-x'))).toBeLessThanOrEqual(3)
    dock.onPointerCancel(e(8))
    step()
    expect(select).not.toHaveBeenCalled()
    expect(Number(css.get('--lg-pill-x'))).toBe(0)
  })
  it('retains the pressed tab through a tiny wobble at a boundary', () => {
    const { dock, e, select } = setup()
    dock.onPointerDown(e(.49))
    dock.onPointerMove(e(.51))
    dock.onPointerUp(e(.51))
    expect(select).not.toHaveBeenCalled()
    dock.onPointerDown(e(1.49))
    dock.onPointerUp(e(1.51))
    expect(select.mock.calls).toEqual([['schedule']])
  })
  it('lands on the highlighted tab, even when the last horizontal movement was quick', () => {
    const { dock, e, select } = setup()
    dock.onPointerDown(e(0))
    dock.onPointerMove(e(1.25))
    expect(dock.hoveredTabIndex.value).toBe(1)
    dock.onPointerUp(e(1.25))
    expect(select.mock.calls).toEqual([['schedule']])
  })
  it('tolerates thumb drift but cancels a vertical exit, including an up without a move', () => {
    const { dock, e, step, select, css, frames } = setup()
    dock.onPointerDown(e(1))
    dock.onPointerMove(e(2, 2, 748))
    expect(dock.hoveredTabIndex.value).toBe(2)
    dock.onPointerMove(e(2, 2, 500))
    expect(dock.isDragging.value).toBe(false)
    dock.onPointerUp(e(2))
    dock.onPointerDown(e(1))
    dock.onPointerUp(e(1, 2, 880))
    step()
    expect(select).not.toHaveBeenCalled()
    expect(Number(css.get('--lg-pill-x'))).toBe(0)
    expect(frames.size).toBe(0)
  })
  it.each(['blur', 'visibilitychange', 'pagehide', 'resize', 'Escape'])('releases capture on %s and accepts the next pointer', reason => {
    const { dock, e, step, select } = setup()
    dock.onPointerDown(e(1))
    dock.onPointerMove(e(2))
    if (reason === 'visibilitychange') {
      document.dispatchEvent(new Event(reason))
      expect(dock.isDragging.value).toBe(true)
      Object.assign(document, { hidden: true })
      document.dispatchEvent(new Event(reason))
      Object.assign(document, { hidden: false })
    } else if (reason === 'Escape') {
      window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    } else window.dispatchEvent(new Event(reason))
    expect(dock.isDragging.value).toBe(false)
    expect(dock.hoveredTabIndex.value).toBeNull()
    dock.onPointerUp(e(2))
    step()
    expect(dock.isLiquidEngaged.value).toBe(false)
    dock.onPointerDown(e(3, 5))
    dock.onPointerUp(e(3, 5))
    expect(select.mock.calls).toEqual([['me']])
  })
  it('clears the animation loop on unmount and supports clean remounts', () => {
    const { dock, frames, e, setProperty } = setup()
    dock.onPointerDown(e(1))
    dock.dispose()
    expect(frames.size).toBe(0)
    setProperty.mockClear()
    dock.syncInitial()
    expect(setProperty).toHaveBeenCalledTimes(8)
    dock.syncInitial()
    expect(setProperty).toHaveBeenCalledTimes(8)
  })
  it('leaves platform click handling intact in static mode', () => {
    const { dock, frames, e, select } = setup(false)
    const event = e(3)
    dock.onPointerDown(event)
    dock.onPointerUp(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(frames.size).toBe(0)
    expect(select).not.toHaveBeenCalled()
  })
  it('only consumes the compatibility click from a tracked pointer', () => {
    const { dock, e } = setup()
    const click = (detail: number) => {
      const event = { detail, preventDefault: vi.fn(), stopPropagation: vi.fn() }
      dock.onClickCapture(event as unknown as MouseEvent)
      return event.preventDefault.mock.calls.length
    }
    expect(click(1)).toBe(0)
    dock.onPointerDown(e(1))
    dock.onPointerCancel(e(1))
    expect(click(0)).toBe(0)
    expect(click(1)).toBe(1)
    expect(click(1)).toBe(0)
  })
})
