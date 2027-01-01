import { afterEach, describe, expect, it, vi } from 'vitest'
import { createModeReveal } from './modeReveal'

afterEach(() => vi.unstubAllGlobals())

function setup() {
  const root = {
    dataset: { uiEffects: 'standard' },
    style: { setProperty: vi.fn(), removeProperty: vi.fn() },
    setAttribute: vi.fn(), removeAttribute: vi.fn()
  }
  const source = {
    isConnected: true,
    getBoundingClientRect: () => ({ left: 250, top: 380, width: 100, height: 40 })
  } as HTMLElement
  const skipTransition = vi.fn()
  let finish!: () => void
  const finished = new Promise<void>(resolve => { finish = resolve })
  const start = vi.fn((_update: () => void) => ({ ready: Promise.resolve(), finished, skipTransition }))
  const media = { matches: false }
  vi.stubGlobal('document', { documentElement: root, startViewTransition: start })
  vi.stubGlobal('window', { innerWidth: 400, innerHeight: 800, matchMedia: () => media })
  return { source, root, start, finish, skipTransition, media, reveal: createModeReveal() }
}

describe('appearance mode reveal', () => {
  it('anchors the wave on the chosen segment and clears the root once finished', async () => {
    const { reveal, source, start, root, finish } = setup()
    const commit = vi.fn()
    reveal.change(source, commit)
    expect(root.style.setProperty).toHaveBeenCalledWith('--mode-origin', '75% 50%')
    expect(commit).not.toHaveBeenCalled()
    await start.mock.calls[0][0]()
    finish()
    await Promise.resolve()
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

  it('keeps the choice when leaving settings before the browser takes its snapshot', async () => {
    const { reveal, source, start, skipTransition } = setup()
    const commit = vi.fn()
    reveal.change(source, commit)
    reveal.finish()
    reveal.finish()
    await start.mock.calls[0][0]()
    expect(commit).toHaveBeenCalledOnce()
    expect(skipTransition).toHaveBeenCalledOnce()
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
