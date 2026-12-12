import { effectScope } from 'vue'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { useAgendaScrub } from './useAgendaScrub'

function setup() {
  const capture = vi.fn()
  const release = vi.fn()
  const buttons = Array.from({ length: 7 }, () => ({ focus: vi.fn() }))
  const rail = {
    getBoundingClientRect: vi.fn(() => ({ left: 10, width: 350 })),
    contains: () => true,
    querySelector: () => buttons[0],
    querySelectorAll: () => buttons
  }
  const button = {
    parentElement: rail, setPointerCapture: capture, releasePointerCapture: release,
    hasPointerCapture: () => true
  }
  const pointer = (clientX: number, clientY = 10, type = 'pointermove', pointerId = 8) =>
    ({ currentTarget: button, clientX, clientY, pointerId, type, isPrimary: true, button: 0 }) as unknown as PointerEvent
  const tap = (detail: number) => ({ detail }) as MouseEvent
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', new EventTarget())
  const choose = vi.fn()
  const scope = effectScope()
  const scrub = scope.run(() => useAgendaScrub(() => buttons.length, choose))!
  scrub.start(pointer(32, 10, 'pointerdown'))
  return { ...scrub, choose, scope, pointer, tapEvent: tap, buttons, rail, release }
}

describe('agenda date gestures', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('does not replace a normal click or small touch jitter', () => {
    const s = setup()
    s.move(s.pointer(38, 12))
    expect(s.preview.value).toBeUndefined()
    s.end(s.pointer(35, 9, 'pointerup'))
    expect(s.choose).not.toHaveBeenCalled()
    s.tap(s.tapEvent(1), 0)
    expect(s.choose.mock.calls).toEqual([[0]])
  })

  it('does not hijack scrolling, and ignores a late compatibility click on the initial day', () => {
    const s = setup()
    s.move(s.pointer(26, 38))
    s.move(s.pointer(180))
    s.end(s.pointer(190, 45, 'pointerup'))
    s.tap(s.tapEvent(1), 0)
    expect(s.choose).not.toHaveBeenCalled()
    expect(s.preview.value).toBeUndefined()
    expect(s.release).toHaveBeenCalledOnce()
  })

  it('reads geometry once, clamps both ends, and commits only on release with focus on the new date', () => {
    const s = setup()
    s.move(s.pointer(415))
    expect(s.preview.value).toBe(6)
    s.move(s.pointer(-10))
    expect(s.preview.value).toBe(0)
    s.move(s.pointer(180))
    s.end(s.pointer(10, 10, 'pointerup', 22))
    expect(s.preview.value).toBe(3)
    expect(s.choose).not.toHaveBeenCalled()
    s.end(s.pointer(225, 16, 'pointerup'))
    s.tap(s.tapEvent(1), 0)
    expect(s.choose.mock.calls).toEqual([[4]])
    expect(s.buttons[4].focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(s.rail.getBoundingClientRect).toHaveBeenCalledOnce()
    expect(s.preview.value).toBeUndefined()
  })

  it.each(['pointercancel', 'lostpointercapture', 'blur', 'visibilitychange', 'resize', 'dispose'])(
    'abandons the preview on %s and accepts assistive activation', reason => {
      const s = setup()
      s.move(s.pointer(120))
      if (reason === 'dispose') s.scope.stop()
      else if (reason === 'visibilitychange') document.dispatchEvent(new Event(reason))
      else if (reason === 'blur' || reason === 'resize') window.dispatchEvent(new Event(reason))
      else s.end(s.pointer(120, 10, reason))
      s.end(s.pointer(120, 10, 'pointerup'))
      expect(s.choose).not.toHaveBeenCalled()
      expect(s.preview.value).toBeUndefined()
      expect(s.release).toHaveBeenCalledOnce()
      expect(s.buttons[0].focus).toHaveBeenCalled()
      s.tap(s.tapEvent(0), 1)
      expect(s.choose).toHaveBeenCalledWith(1)
    })
})
