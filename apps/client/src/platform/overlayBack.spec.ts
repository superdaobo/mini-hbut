import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const platform = vi.hoisted(() => ({
  detectRuntime: vi.fn(),
  isAndroidLike: vi.fn(),
  onBackButtonPress: vi.fn(),
  unregister: vi.fn()
}))
vi.mock('./runtime', () => platform)
vi.mock('@tauri-apps/api/app', () => platform)

const registered = () => ({ unregister: platform.unregister })
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0))

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('window', new EventTarget())
  platform.detectRuntime.mockReturnValue('tauri')
  platform.isAndroidLike.mockReturnValue(true)
  platform.onBackButtonPress.mockResolvedValue(registered())
  platform.unregister.mockResolvedValue(undefined)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  vi.restoreAllMocks()
})

describe('Android overlay back', () => {
  it('shares one native subscription across nested sheets and releases it on the last close', async () => {
    const { retainOverlayBack } = await import('./overlayBack')
    const back = vi.fn((event: Event) => event.preventDefault())
    window.addEventListener('hbu-overlay-back', back)
    const closeOuter = retainOverlayBack()
    const closeInner = retainOverlayBack()
    await vi.waitFor(() => expect(platform.onBackButtonPress).toHaveBeenCalledTimes(1))
    const fire = platform.onBackButtonPress.mock.calls[0][0]
    fire({ canGoBack: false })
    expect(back.mock.calls[0][0].defaultPrevented).toBe(true)
    closeInner()
    closeInner()
    expect(platform.unregister).not.toHaveBeenCalled()
    fire({ canGoBack: true })
    closeOuter()
    await vi.waitFor(() => expect(platform.unregister).toHaveBeenCalledTimes(1))
    fire({ canGoBack: false })
    expect(back).toHaveBeenCalledTimes(2)
  })

  it('releases a late native registration after the sheet has already closed', async () => {
    const { retainOverlayBack } = await import('./overlayBack')
    let resolve!: (listener: ReturnType<typeof registered>) => void
    platform.onBackButtonPress.mockReturnValueOnce(new Promise(done => { resolve = done }))
    const release = retainOverlayBack()
    await vi.waitFor(() => expect(platform.onBackButtonPress).toHaveBeenCalledTimes(1))
    release()
    resolve(registered())
    await vi.waitFor(() => expect(platform.unregister).toHaveBeenCalledTimes(1))
  })

  it('subscribes again when a new sheet opens before the previous release finishes', async () => {
    const { retainOverlayBack } = await import('./overlayBack')
    let resolve!: () => void
    platform.unregister.mockReturnValueOnce(new Promise<void>(done => { resolve = done }))
    const first = retainOverlayBack()
    await vi.waitFor(() => expect(platform.onBackButtonPress).toHaveBeenCalledTimes(1))
    first()
    await vi.waitFor(() => expect(platform.unregister).toHaveBeenCalledTimes(1))
    const last = retainOverlayBack()
    expect(platform.onBackButtonPress).toHaveBeenCalledTimes(1)
    resolve()
    await vi.waitFor(() => expect(platform.onBackButtonPress).toHaveBeenCalledTimes(2))
    last()
    await vi.waitFor(() => expect(platform.unregister).toHaveBeenCalledTimes(2))
  })

  it('recovers from a missing bridge on a later open', async () => {
    const { retainOverlayBack } = await import('./overlayBack')
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    platform.onBackButtonPress.mockRejectedValueOnce(new Error('unavailable'))
    const first = retainOverlayBack()
    await vi.waitFor(() => expect(warning).toHaveBeenCalledOnce())
    first()
    const last = retainOverlayBack()
    await vi.waitFor(() => expect(platform.onBackButtonPress).toHaveBeenCalledTimes(2))
    last()
    await vi.waitFor(() => expect(platform.unregister).toHaveBeenCalledOnce())
  })

  it.each([['web', true], ['capacitor', true], ['tauri', false]])(
    'leaves runtime %s / Android %s alone', async (host, android) => {
      const { retainOverlayBack } = await import('./overlayBack')
      platform.detectRuntime.mockReturnValue(host)
      platform.isAndroidLike.mockReturnValue(android)
      const release = retainOverlayBack()
      await tick()
      release()
      expect(platform.onBackButtonPress).not.toHaveBeenCalled()
    }
  )
})
