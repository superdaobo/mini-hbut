import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createWidgetWriter } from './widgetAppearance'

const bridge = {
  writeWidgetThemeMode: vi.fn(async (_value: string) => {}),
  writeWidgetThemeColor: vi.fn(async (_value: string) => {})
}
const syncWidgetThemeColor = createWidgetWriter(bridge.writeWidgetThemeColor)
const syncWidgetThemeMode = createWidgetWriter(bridge.writeWidgetThemeMode)

const setPlatform = (userAgent: string, native: boolean) => {
  vi.stubGlobal('navigator', { userAgent })
  vi.stubGlobal('window', native ? { __TAURI_INTERNALS__: { invoke: vi.fn() } } : {})
}

describe('native widget appearance', () => {
  beforeEach(() => setPlatform('Android', true))
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('skips desktop and mobile website bridges', async () => {
    for (const [ua, packaged] of [['Android', false], ['X11', true]] as const) {
      setPlatform(ua, packaged)
      await syncWidgetThemeColor('#ddbbaa')
      await syncWidgetThemeMode('light')
    }
    expect(bridge.writeWidgetThemeColor).not.toHaveBeenCalled()
    expect(bridge.writeWidgetThemeMode).not.toHaveBeenCalled()
  })

  it('keeps the latest pending color, even after a failed write', async () => {
    let release!: () => void
    const first = new Promise<void>(resolve => { release = resolve })
    bridge.writeWidgetThemeColor.mockImplementationOnce(async () => {
      await first
      throw new Error('bridge disconnected')
    })
    const initial = syncWidgetThemeColor('#101010')
    await syncWidgetThemeColor('#202020')
    await syncWidgetThemeColor('#303030')
    await syncWidgetThemeMode('dark')
    expect(bridge.writeWidgetThemeMode).toHaveBeenCalledWith('dark')
    expect(bridge.writeWidgetThemeColor).toHaveBeenCalledTimes(1)
    release()
    await initial
    expect(bridge.writeWidgetThemeColor.mock.calls).toEqual([['#101010'], ['#303030']])
  })
})
