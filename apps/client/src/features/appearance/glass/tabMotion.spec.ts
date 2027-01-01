import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTabMotion } from './tabMotion'

afterEach(() => vi.unstubAllGlobals())

function setup() {
  class Tab extends EventTarget {
    opacity = 1
    inert = false
    attributes = new Set<string>()
    style = { setProperty: vi.fn(), removeProperty: vi.fn() }
    getBoundingClientRect = () => ({ top: 8, left: 0, width: 390 })
    setAttribute = (name: string) => this.attributes.add(name)
    hasAttribute = (name: string) => this.attributes.has(name)
    removeAttribute = (name: string) => this.attributes.delete(name)
    animate = vi.fn((_frames: Keyframe[], _options: KeyframeAnimationOptions) => {
      let finish!: () => void
      const finished = new Promise<void>(resolve => { finish = resolve })
      return { finished, finish, cancel: vi.fn() }
    })
  }
  vi.stubGlobal('HTMLElement', Tab)
  vi.stubGlobal('document', { hidden: false })
  vi.stubGlobal('window', {})
  vi.stubGlobal('getComputedStyle', (el: Tab) => ({
    opacity: String(el.opacity),
    getPropertyValue: (name: string) => name === '--ui-duration-normal' ? '.24s' : '1'
  }))
  const tab = new Tab()
  const hooks = createTabMotion(() => 'forward')
  const enter = hooks.onEnter
  const leave = hooks.onLeave
  const cancelEnter = hooks.onEnterCancelled
  const cancelLeave = hooks.onLeaveCancelled
  if (typeof enter !== 'function' || typeof leave !== 'function' ||
      typeof cancelEnter !== 'function' || typeof cancelLeave !== 'function') throw Error('Missing hooks')
  return { tab, element: tab as unknown as HTMLElement, next: new Tab(), enter, leave, cancelEnter, cancelLeave }
}

describe('liquid tab hand-off', () => {
  it('ignores a stale finish when the same KeepAlive page leaves again', async () => {
    const { tab, element, leave, cancelLeave } = setup()
    const stale = vi.fn()
    const current = vi.fn()
    leave(element, stale)
    const old = tab.animate.mock.results[0].value
    cancelLeave(element)
    expect(tab.inert).toBe(false)
    leave(element, current)
    old.finish()
    await Promise.resolve()
    expect(stale).not.toHaveBeenCalled()
    expect(current).not.toHaveBeenCalled()
    expect(tab.inert).toBe(true)
    expect(tab.attributes.has('data-glass-skip')).toBe(true)
    tab.animate.mock.results[1].value.finish()
    await Promise.resolve()
    expect(current).toHaveBeenCalledTimes(1)
    expect(tab.inert).toBe(false)
    expect(tab.attributes.size).toBe(0)
  })

  it('hands off the visible portion without exposing a page excluded from snapshots', () => {
    const { tab, element, next, enter, cancelEnter, leave, cancelLeave } = setup()
    tab.attributes.add('data-glass-skip')
    enter(element, vi.fn())
    tab.opacity = .25
    cancelEnter(element)
    leave(element, vi.fn())
    enter(next as unknown as HTMLElement, vi.fn())
    expect(tab.animate.mock.calls[1][0][0].opacity).toBe(.25)
    expect(next.animate.mock.calls[0][0][0].opacity).toBe(.75)
    expect(next.animate.mock.calls[0][1].duration).toBe(240)
    cancelLeave(element)
    expect(tab.attributes.has('data-glass-skip')).toBe(true)
  })
})
