import { afterEach, describe, expect, it, vi } from 'vitest'
import { observeGlassScroll } from './glassScroll'
import { observeDockScene } from './dockScene'

class Box extends EventTarget {
  isConnected = true
  scrollHeight = 800
  clientHeight = 600
  scrollTop = 0
  toggleAttribute = vi.fn()
  removeAttribute = vi.fn()
  constructor(readonly selector: string) { super() }
  matches(rule: string) { return rule.split(', ').includes(this.selector) }
  closest(rule: string) { return this.matches(rule) ? this : null }
  querySelector() { return null }
  get node() { return this as unknown as HTMLElement }
}

function setup(android = true) {
  vi.useFakeTimers()
  const shell = new Box('.app-shell')
  const dock = new Box('.kit-dock')
  vi.stubGlobal('navigator', { userAgent: android ? 'Android' : 'Desktop' })
  vi.stubGlobal('window', Object.assign(shell, { setTimeout }))
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
  vi.stubGlobal('Element', Box)
  vi.stubGlobal('HTMLElement', Box)
  class Observer { observe() {} disconnect() {} }
  vi.stubGlobal('ResizeObserver', Observer)
  vi.stubGlobal('MutationObserver', Observer)
  vi.stubGlobal('requestAnimationFrame', (draw: () => void) => setTimeout(draw, 16))
  vi.stubGlobal('cancelAnimationFrame', clearTimeout)
  return { shell, dock }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('liquid glass scroll snapshots', () => {
  it('keeps the native scroll edge live and samples the dock once at rest', () => {
    const { shell, dock } = setup()
    const sample = vi.fn()
    dock.addEventListener('scroll', sample)
    const stop = observeDockScene(shell.node, dock.node)
    for (let i = 0; i <= 20; i++) {
      shell.scrollTop = 10 * i
      shell.dispatchEvent(new Event('scroll'))
      vi.advanceTimersByTime(17)
    }
    expect(shell.toggleAttribute).toHaveBeenCalledWith('data-dock-underlap', true)
    expect(shell.toggleAttribute).toHaveBeenLastCalledWith('data-dock-underlap', false)
    expect(sample).not.toHaveBeenCalled()
    vi.advanceTimersByTime(130)
    expect(sample).toHaveBeenCalledOnce()
    stop()
  })

  it('delivers the latest scroll before a press and discards pending work on unmount', () => {
    const { shell } = setup()
    const host = new Box('.control')
    const draw = vi.fn()
    const raw = vi.fn()
    shell.addEventListener('scroll', raw)
    const stop = observeGlassScroll(host.node, draw)
    const last = new Event('scroll')
    shell.dispatchEvent(new Event('scroll'))
    shell.dispatchEvent(last)
    expect(raw).toHaveBeenCalledTimes(2)
    expect(draw).not.toHaveBeenCalled()
    host.dispatchEvent(new Event('pointerdown'))
    expect(draw).toHaveBeenCalledWith(last)
    shell.dispatchEvent(new Event('scroll'))
    stop()
    vi.advanceTimersByTime(180)
    expect(draw).toHaveBeenCalledOnce()
  })

  it('does not forward a second copy to the dock or refresh a hidden view', () => {
    const { shell, dock } = setup()
    const draw = vi.fn()
    const stop = observeGlassScroll(dock.node, draw)
    shell.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(180)
    expect(draw).not.toHaveBeenCalled()
    stop()
    dock.addEventListener('scroll', draw)
    const dispose = observeDockScene(shell.node, dock.node)
    vi.advanceTimersByTime(20)
    Object.assign(document, { hidden: true })
    vi.advanceTimersByTime(180)
    expect(draw).not.toHaveBeenCalled()
    dispose()
  })

  it('leaves desktop updates immediate', () => {
    const { shell } = setup(false)
    const draw = vi.fn()
    const stop = observeGlassScroll(new Box('.control').node, draw)
    shell.dispatchEvent(new Event('scroll'))
    expect(draw).toHaveBeenCalledOnce()
    stop()
  })
})
