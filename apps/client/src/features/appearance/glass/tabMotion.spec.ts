import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTabMotion } from './tabMotion'

afterEach(() => vi.unstubAllGlobals())

function setup() {
  class Tab extends EventTarget {
    isConnected = true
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
  vi.stubGlobal('getComputedStyle', () => ({
    getPropertyValue: (name: string) => name === '--ui-duration-normal' ? '.24s' : name === '--ui-motion-scale' ? '1' : 'ease-out'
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
    const { tab, element, next, leave, enter, cancelLeave, cancelEnter } = setup()
    const stale = vi.fn()
    const current = vi.fn()
    const incoming = next as unknown as HTMLElement
    leave(element, stale)
    expect(tab.animate).not.toHaveBeenCalled()
    enter(incoming, vi.fn())
    const old = tab.animate.mock.results[0].value
    cancelLeave(element)
    cancelEnter(incoming)
    expect(tab.inert).toBe(false)
    leave(element, current)
    enter(incoming, vi.fn())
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

  it('moves both pages together without overlaying text or exposing excluded pages', () => {
    const { tab, element, next, enter, leave, cancelLeave, cancelEnter } = setup()
    tab.attributes.add('data-glass-skip')
    const incoming = next as unknown as HTMLElement
    leave(element, vi.fn())
    enter(incoming, vi.fn())
    const [exit, opts] = tab.animate.mock.calls[0]
    const [arrival, timing] = next.animate.mock.calls[0]
    expect(exit).toEqual([{ transform: 'translate3d(0px,0,0)' }, { transform: 'translate3d(-390px,0,0)' }])
    expect(arrival).toEqual([{ transform: 'translate3d(390px,0,0)' }, { transform: 'translate3d(0px,0,0)' }])
    expect(opts).toEqual(timing)
    expect(timing.duration).toBe(240)
    expect(timing.easing).toBe('ease-out')
    cancelLeave(element)
    cancelEnter(incoming)
    expect(tab.attributes.has('data-glass-skip')).toBe(true)
  })

  it('releases a pending page when the user supersedes the async route', () => {
    const { element, tab, next, leave, cancelLeave } = setup()
    const done = vi.fn()
    leave(element, done)
    leave(next as unknown as HTMLElement, vi.fn())
    expect(done).toHaveBeenCalledOnce()
    expect(tab.inert).toBe(false)
    cancelLeave(next as unknown as HTMLElement)
  })
})
