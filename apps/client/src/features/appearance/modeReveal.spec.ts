import { afterEach, describe, expect, it, vi } from 'vitest'
import { createModeReveal } from './modeReveal'
import { modeWave } from './modeWave'

afterEach(() => vi.unstubAllGlobals())

function setup() {
  const root = {
    dataset: { uiEffects: 'standard' },
    classList: { contains: () => true },
    style: { setProperty: vi.fn(), removeProperty: vi.fn() },
    setAttribute: vi.fn(), removeAttribute: vi.fn()
  }
  const scroller = new EventTarget()
  const source = {
    isConnected: true, closest: () => scroller,
    getBoundingClientRect: () => ({ left: 250, top: 380, width: 100, height: 40 })
  } as unknown as HTMLElement
  const skipTransition = vi.fn()
  let finish!: () => void
  const finished = new Promise<void>(resolve => { finish = resolve })
  const start = vi.fn((_update: () => void) => ({ ready: Promise.resolve(), finished, skipTransition }))
  const media = { matches: false }
  const append = vi.fn()
  const remove = vi.fn()
  const createElement = vi.fn(() => ({ setAttribute: vi.fn(), remove, getContext: () => ({ scale: vi.fn() }) }))
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    documentElement: root, startViewTransition: start, createElement, body: { append }, getAnimations: () => []
  }))
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    innerWidth: 400, innerHeight: 800, devicePixelRatio: 2, navigator: { hardwareConcurrency: 4 }, matchMedia: () => media
  }))
  return { source, scroller, root, start, finish, skipTransition, media, append, remove, reveal: createModeReveal() }
}

describe('appearance mode reveal', () => {
  it('keeps a live Android page under the cached picture and excludes the wave from lens sampling', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Android' })
    const { reveal, source, root, start, append, finish } = setup()
    Object.assign(root.dataset, { uiLiquid: 'on' })
    Object.assign(window.navigator, { hardwareConcurrency: 8 })
    reveal.change(source, vi.fn())
    await start.mock.calls[0][0]()
    expect(root.setAttribute).toHaveBeenCalledWith('data-mode-reveal', 'composite')
    const [mist, wave] = append.mock.calls[0]
    for (const layer of [mist, wave]) {
      expect(layer.setAttribute).toHaveBeenCalledWith('data-glass-skip', '')
    }
    finish()
    await Promise.resolve()
    expect(root.removeAttribute).toHaveBeenCalledWith('data-mode-reveal')
  })

  it('anchors the wave on the chosen segment and clears the root once finished', async () => {
    const { reveal, source, start, root, finish, append, remove } = setup()
    const commit = vi.fn()
    reveal.change(source, commit)
    expect(root.setAttribute).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
    await start.mock.calls[0][0]()
    expect(root.style.setProperty).toHaveBeenCalledWith('--mode-origin', '75% 50%')
    expect(root.setAttribute).toHaveBeenCalledWith('data-mode-reveal', 'compact')
    await start.mock.calls[0][0]()
    expect(append).toHaveBeenCalledOnce()
    finish()
    await Promise.resolve()
    expect(remove).toHaveBeenCalledTimes(2)
    expect(commit).toHaveBeenCalledOnce()
    expect(root.removeAttribute).toHaveBeenCalledWith('data-mode-reveal')
    expect(root.style.removeProperty).toHaveBeenCalledWith('--mode-origin')
  })

  it('ignores a late update after the user chooses another mode', async () => {
    const { reveal, source, start, skipTransition } = setup()
    const night = vi.fn()
    const day = vi.fn()
    reveal.change(source, night)
    reveal.change(null, day)
    await start.mock.calls[0][0]()
    expect(skipTransition).toHaveBeenCalledOnce()
    expect(night).not.toHaveBeenCalled()
    expect(day).toHaveBeenCalledOnce()
  })

  it('starts a fresh wave on an immediate reversal after the first change was applied', async () => {
    const { reveal, source, start, skipTransition, append, remove } = setup()
    const changed = vi.fn()
    reveal.change(source, changed)
    await start.mock.calls[0][0]()
    reveal.change(source, changed)
    expect(start).toHaveBeenCalledTimes(2)
    expect(skipTransition).toHaveBeenCalledOnce()
    expect(changed).toHaveBeenCalledOnce()
    await start.mock.calls[1][0]()
    expect(append).toHaveBeenCalledTimes(2)
    expect(remove).toHaveBeenCalledTimes(2)
    expect(changed).toHaveBeenCalledTimes(2)
    reveal.finish()
    expect(remove).toHaveBeenCalledTimes(4)
  })

  it('keeps the choice when leaving settings before the browser takes its snapshot', async () => {
    const { reveal, source, start, skipTransition, append } = setup()
    const commit = vi.fn()
    reveal.change(source, commit)
    reveal.finish()
    reveal.finish()
    await start.mock.calls[0][0]()
    expect(commit).toHaveBeenCalledOnce()
    expect(skipTransition).toHaveBeenCalledOnce()
    expect(append).not.toHaveBeenCalled()
  })

  it.each(['visibilitychange', 'resize', 'scroll'])('releases both layers after %s without reapplying', async event => {
    const { reveal, source, scroller, start, skipTransition, finish, remove, root } = setup()
    const commit = vi.fn()
    reveal.change(source, commit)
    await start.mock.calls[0][0]()
    const target = event === 'scroll' ? scroller : event === 'resize' ? window : document
    target.dispatchEvent(new Event(event))
    target.dispatchEvent(new Event(event))
    finish()
    await Promise.resolve()
    expect(commit).toHaveBeenCalledOnce()
    expect(skipTransition).toHaveBeenCalledOnce()
    expect(remove).toHaveBeenCalledTimes(2)
    expect(root.style.removeProperty.mock.calls).toEqual(root.style.setProperty.mock.calls.map(([key]) => [key]))
  })

  it('keeps the preference without mounting layers when capture is rejected', async () => {
    const { reveal, source, start, append, root } = setup()
    const commit = vi.fn()
    start.mockReturnValueOnce({ ready: Promise.reject(Error('skipped')), finished: Promise.resolve(), skipTransition: vi.fn() })
    reveal.change(source, commit)
    await Promise.resolve()
    await start.mock.calls[0][0]()
    expect(commit).toHaveBeenCalledOnce()
    expect(append).not.toHaveBeenCalled()
    expect(root.removeAttribute).toHaveBeenCalledOnce()
  })

  it('applies the preference synchronously without capturing a frame for equal tones or reduced effects', () => {
    const { reveal, source, root, media, start } = setup()
    const commit = vi.fn()
    reveal.change(null, commit)
    root.dataset.uiEffects = 'reduced'
    reveal.change(source, commit)
    root.dataset.uiEffects = 'standard'
    media.matches = true
    reveal.change(source, commit)
    expect(commit).toHaveBeenCalledTimes(3)
    expect(start).not.toHaveBeenCalled()
    expect(root.setAttribute).not.toHaveBeenCalled()
  })

  it('falls back and cleans up if the transition API is unavailable or fails', () => {
    const { reveal, source, root, start } = setup()
    const commit = vi.fn()
    start.mockImplementationOnce(() => { throw Error('capture unavailable') })
    reveal.change(source, commit)
    expect(root.removeAttribute).toHaveBeenCalledWith('data-mode-reveal')
    vi.stubGlobal('document', { documentElement: root })
    reveal.change(source, commit)
    expect(commit).toHaveBeenCalledTimes(2)
  })
})

describe('particle wave geometry', () => {
  it.each([[320, 640, 285, 580], [390, 844, 110, 360], [1920, 1080, 930, 24]])(
    'clears the farthest corner on a %dx%d viewport with a bounded canvas', (width, height, left, top) => {
      const box = { left, top, width: 92, height: 42 }
      const compact = modeWave(box, width, height, true, 3)
      const full = modeWave(box, width, height, false, 3)
      expect(compact.style.particleCount).toBeLessThan(full.style.particleCount)
      expect(compact.style.particleCount).toBeGreaterThan(0)
      expect(compact.density ** 2 * width * height).toBeLessThanOrEqual(360001)
      expect(full.density ** 2 * width * height).toBeLessThanOrEqual(760001)
      const { x, y, seed, end, sample, band } = compact
      expect(x).toBe(Math.min(width, left + 46))
      expect(y).toBe(top + 21)
      expect(sample(0).radius).toBeCloseTo(seed)
      expect(sample(.3).radius).toBeGreaterThan(seed)
      expect(sample(.8).radius).toBeLessThan(end)
      expect(end - band).toBeGreaterThan(Math.hypot(Math.max(x, width - x), Math.max(y, height - y)))
    }
  )
})
