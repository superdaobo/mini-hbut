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
  vi.stubGlobal('window', {
    innerWidth: 400,
    requestAnimationFrame: (cb: FrameRequestCallback) => { frames.set(++frame, cb); return frame },
    cancelAnimationFrame: (id: number) => frames.delete(id)
  })
  vi.stubGlobal('document', { documentElement: { getAttribute: () => enabled ? 'on' : 'off' } })
  vi.stubGlobal('performance', { now: () => now })
  const css = new Map<string, string>()
  const setProperty = vi.fn((key: string, value: string) => css.set(key, value))
  const bounds = vi.fn(() => ({ left: 14, width: 372 }))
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
  const e = (index: number, pointerId = 2) => ({
    pointerId, clientX: 65 + 90 * index, button: 0, isPrimary: true, preventDefault: vi.fn()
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
})
