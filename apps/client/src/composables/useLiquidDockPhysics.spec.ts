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
  const buttons = Array.from({ length: 4 }, () => ({ focus: vi.fn() }))
  const tabBarRef = shallowRef<HTMLElement | null>({
    querySelectorAll: () => buttons,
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
  return { dock, frames, step, bounds, buttons, setProperty, css, select, e, activeTab, tabBarRef }
}

describe('liquid dock interaction', () => {
  it('does not take over tab changes when another renderer owns the dock', async () => {
    const { dock, frames, tabBarRef, activeTab } = setup()
    tabBarRef.value = null
    activeTab.value = 'me'
    await nextTick()
    expect(dock.isLiquidEngaged.value).toBe(false)
    expect(frames.size).toBe(0)
  })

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
  it.each([8, 16, 32])('tracks a drag and a reversal without crossing a slot boundary at %d ms frames', async dt => {
    const { dock, e, step, css, frames, select, bounds } = setup()
    const pos = () => Number(css.get('--lg-pill-x'))
    dock.onPointerDown(e(0))
    expect(Number(css.get('--lg-pill-lift'))).toBeGreaterThan(0)
    // 用 480ms 拖动三格。正常滑动期间绝不能提前切页。
    for (let t = dt; t <= 480; t += dt) {
      const finger = t / 160
      dock.onPointerMove(e(finger))
      step(1, dt)
      expect(pos()).toBeLessThanOrEqual(finger + .001)
      expect(finger - pos()).toBeLessThan(.14)
    }
    expect(select).not.toHaveBeenCalled()
    dock.onPointerMove(e(1.13))
    step(96 / dt, dt)
    expect(pos()).toBeCloseTo(1.13, 2)
    expect(dock.hoveredTabIndex.value).toBe(1)
    dock.onPointerUp(e(1.13))
    await nextTick()
    expect(dock.hoveredTabIndex.value).toBeNull()
    expect(select.mock.calls).toEqual([['schedule']])
    step(300, dt)
    expect(pos()).toBe(1)
    expect(frames.size).toBe(0)
    expect(bounds).toHaveBeenCalledTimes(1)
  })
  it('tracks the local contact even during a stationary hold and clears it on cancel', () => {
    const { dock, e, css, step, frames } = setup()
    const read = (name: string) => Number.parseFloat(css.get('--lg-' + name)!)
    dock.onPointerDown(e(.26, 2, 800))
    step()
    expect(read('lens-light')).toBeGreaterThan(50)
    expect(read('glint-x')).toBeLessThan(25)
    expect(read('lens-y')).toBeGreaterThan(0)
    expect(read('glint-y')).toBeGreaterThan(50)
    expect(frames.size).toBe(0)
    dock.onPointerMove(e(.26, 2, 760))
    step()
    expect(read('lens-y')).toBeLessThan(0)
    expect(read('lens-y')).toBeGreaterThanOrEqual(-1.6)
    dock.onPointerCancel(e(.26))
    step()
    expect(read('lens-y')).toBe(0)
    expect(read('lens-light')).toBe(43)
    expect(read('glint-x')).toBe(50)
    expect(read('glint-y')).toBe(50)
    expect(frames.size).toBe(0)
  })
  it('keeps tap travel and lift consistent at the same elapsed time across refresh rates', () => {
    const samples = [8, 16, 32].map(dt => {
      const { dock, e, step, css } = setup()
      dock.onPointerDown(e(2))
      step(96 / dt, dt)
      const press = [Number(css.get('--lg-pill-x')), Number(css.get('--lg-pill-lift'))]
      dock.onPointerUp(e(2))
      step(96 / dt, dt)
      const travel = Number(css.get('--lg-pill-x'))
      dock.dispose()
      return [...press, travel]
    })
    for (let i = 0; i < samples[0].length; i++) {
      const values = samples.map(sample => sample[i])
      expect(Math.max(...values) - Math.min(...values)).toBeLessThan(.045)
    }
  })
  it('commits a quick tap immediately and still completes the lift, even on the current tab', async () => {
    const { dock, css, step, select, e, frames } = setup()
    for (const index of [0, 1]) {
      dock.onPointerDown(e(index))
      dock.onPointerUp(e(index))
      expect(select).toHaveBeenCalledTimes(index)
      await nextTick()
      step(10)
      expect(Number(css.get('--lg-pill-lift'))).toBeGreaterThan(.9)
      step()
      expect(Number(css.get('--lg-pill-lift'))).toBe(0)
      expect(frames.size).toBe(0)
    }
  })
  it('moves focus and the flat indicator with the keyboard without raising a lens', async () => {
    const { dock, buttons, step, css, select, frames } = setup()
    const key = (key: string, altKey = false) => ({ key, altKey, preventDefault: vi.fn() }) as unknown as KeyboardEvent
    for (const [from, name, to] of [[0, 'ArrowLeft', 3], [3, 'ArrowRight', 0], [0, 'End', 3], [3, 'Home', 0]] as const) {
      const event = key(name)
      dock.onTabKeyDown(event, from)
      expect(event.preventDefault).toHaveBeenCalledOnce()
      expect(buttons[to].focus).toHaveBeenCalledWith({ preventScroll: true })
      await nextTick()
      step(5)
      expect(Number(css.get('--lg-pill-x'))).not.toBe(to)
      expect(Number(css.get('--lg-pill-lift'))).toBe(0)
      expect(dock.isLiquidEngaged.value).toBe(false)
      step()
      expect(Number(css.get('--lg-pill-x'))).toBe(to)
      expect(frames.size).toBe(0)
    }
    for (const event of [key('Tab'), key('Enter'), key('ArrowRight', true)]) {
      dock.onTabKeyDown(event, 0)
      expect(event.preventDefault).not.toHaveBeenCalled()
    }
    expect(select).toHaveBeenCalledTimes(4)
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
    const keys = [
      'pill-x', 'pill-sx', 'pill-sy', 'pill-lift', 'dock-tx',
      'dock-sx', 'dock-sy', 'glint-x', 'lens-light', 'glint-y', 'lens-y'
    ].map(key => '--lg-' + key)
    expect(setProperty.mock.calls.map(([name]) => name)).toEqual(keys)
    dock.syncInitial()
    expect(setProperty).toHaveBeenCalledTimes(keys.length)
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
