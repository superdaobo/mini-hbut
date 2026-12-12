import { describe, expect, it, vi } from 'vitest'
import type { BackgroundCheckConfig, BackgroundCheckContext, BackgroundCheckState } from '../../platform/types'
import { createBackgroundSync, type BackgroundSession } from './backgroundSync'

const online: BackgroundSession = { studentId: 'a', session: 'online', demo: false, teacher: false }
const logout: BackgroundSession = { ...online, studentId: '', session: 'unknown' }
const result = (enabled: boolean): BackgroundCheckState => ({
  supported: true, enabled,
  scheduler: { status: enabled ? 'ready' : 'disabled', kind: 'android-workmanager' },
  auth: { status: 'unknown' }, updatedAt: 'now', lastAttemptAt: null, lastSuccessAt: null, lastResult: 'unknown'
})

function fixture() {
  const prefs = {
    enableBackground: true, enableGradeNotice: true, enableExamReminder: false,
    enableSchoolInbox: true, intervalMinutes: 30, other: 'never forwarded'
  }
  const bridge = {
    getBackgroundCheckState: vi.fn(async () => result(true)),
    syncBackgroundCheckContext: vi.fn(async (_context: BackgroundCheckContext) => true),
    setBackgroundCheckConfig: vi.fn(async (config: BackgroundCheckConfig) => result(config.enabled)),
    clearBackgroundCheckContext: vi.fn(async () => true)
  }
  const read = vi.fn(() => prefs)
  const publish = vi.fn()
  const api = createBackgroundSync(bridge, read, publish)
  return { ...api, prefs, bridge, publish, read }
}

describe('mobile background session lifecycle', () => {
  it('only binds verified accounts; redundant auth and network changes keep the schedule', async () => {
    const { sync, bridge } = fixture()
    await sync({ ...online, session: 'cached_offline' })
    await sync({ ...online, session: 'recovering' })
    expect(bridge.syncBackgroundCheckContext).not.toHaveBeenCalled()
    await sync(online)
    await sync({ ...online, session: 'cached_offline' })
    await sync(online)
    const config = {
      schemaVersion: 1, enabled: true, checkGradeChanges: true, checkExamChanges: false,
      checkSchoolInbox: true, intervalMinutes: 30
    }
    expect(bridge.syncBackgroundCheckContext).toHaveBeenCalledWith({ studentId: 'a', config })
    expect(bridge.setBackgroundCheckConfig).toHaveBeenCalledExactlyOnceWith(config)
    expect(bridge.clearBackgroundCheckContext).not.toHaveBeenCalled()
  })

  it.each([logout, { ...online, demo: true }, { ...online, teacher: true },
    { ...online, session: 'needs_login' as const }, { ...online, studentId: 'b', session: 'cached_offline' as const }
  ])('cleans up when switching away to %j', async session => {
    const { sync, bridge } = fixture()
    await sync(online)
    await sync(session)
    expect(bridge.syncBackgroundCheckContext).toHaveBeenCalledTimes(1)
    expect(bridge.setBackgroundCheckConfig).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }))
    expect(bridge.clearBackgroundCheckContext).toHaveBeenCalledOnce()
  })

  it('never enables after logout overtakes an in-flight bind', async () => {
    const { sync, bridge, publish } = fixture()
    let finish!: (value: boolean) => void
    bridge.syncBackgroundCheckContext.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const old = sync(online)
    await Promise.resolve()
    const current = sync(logout)
    finish(true)
    await Promise.all([old, current])
    expect(bridge.setBackgroundCheckConfig).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ enabled: false }))
    expect(bridge.clearBackgroundCheckContext).toHaveBeenCalledOnce()
    expect(publish).toHaveBeenCalledExactlyOnceWith(result(false))
  })

  it('serializes opt-out behind an in-flight enable and ignores stale acknowledgements', async () => {
    const { sync, bridge, prefs, publish } = fixture()
    let finish!: (value: BackgroundCheckState) => void
    bridge.setBackgroundCheckConfig.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const old = sync(online)
    await vi.waitFor(() => expect(bridge.setBackgroundCheckConfig).toHaveBeenCalledOnce())
    prefs.enableBackground = false
    const current = sync(online, true)
    finish(result(true))
    await Promise.all([old, current])
    expect(bridge.setBackgroundCheckConfig.mock.calls.map(([config]) => config.enabled)).toEqual([true, false])
    expect(publish).toHaveBeenCalledExactlyOnceWith(result(false))
  })

  it('keeps logout in the queue even for an immediate login with the same id', async () => {
    const { sync, bridge } = fixture()
    await sync(online)
    await Promise.all([sync(logout), sync(online)])
    expect(bridge.setBackgroundCheckConfig.mock.calls.map(([config]) => config.enabled)).toEqual([true, false, true])
    expect(bridge.clearBackgroundCheckContext).toHaveBeenCalledOnce()
  })

  it('retries failed cleanup and never enables without a confirmed account', async () => {
    const { sync, bridge, publish } = fixture()
    bridge.syncBackgroundCheckContext.mockResolvedValueOnce(false)
    bridge.setBackgroundCheckConfig.mockRejectedValueOnce(new Error('fixture'))
    await sync(online)
    expect(bridge.clearBackgroundCheckContext).toHaveBeenCalledOnce()
    expect(publish).toHaveBeenLastCalledWith(null)
    await sync(online)
    expect(publish).toHaveBeenLastCalledWith(result(true))
    bridge.clearBackgroundCheckContext.mockRejectedValueOnce(new Error('unavailable'))
    await sync(logout)
    await sync(logout)
    expect(bridge.clearBackgroundCheckContext).toHaveBeenCalledTimes(3)
  })

  it('requires at least one feature and opt-in even if previous settings were enabled', async () => {
    const { sync, bridge, prefs, read } = fixture()
    await sync(online)
    prefs.enableGradeNotice = prefs.enableSchoolInbox = false
    await sync(online, true)
    prefs.enableSchoolInbox = true
    read.mockImplementationOnce(() => { throw new Error('storage unavailable') })
    await sync(online, true)
    expect(bridge.setBackgroundCheckConfig.mock.calls.map(([config]) => config.enabled)).toEqual([true, false])
  })

  it('prevents a late state read from overwriting logout; unmount is not logout', async () => {
    const { sync, bridge, publish, refresh, dispose } = fixture()
    await sync(online)
    let finish!: (value: BackgroundCheckState) => void
    bridge.getBackgroundCheckState.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const read = refresh()
    await Promise.resolve()
    await sync(logout)
    finish(result(true))
    await read
    expect(publish).toHaveBeenLastCalledWith(result(false))
    await sync(online)
    dispose()
    await sync(logout)
    expect(bridge.clearBackgroundCheckContext).toHaveBeenCalledOnce()
  })
})
