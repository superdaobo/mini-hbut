import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  direct: vi.fn(() => true),
  allowed: vi.fn(() => true),
  consent: vi.fn(() => true),
  demo: vi.fn(() => false),
  website: vi.fn(() => false),
  tauri: vi.fn(() => true),
  invoke: vi.fn(),
  confirm: vi.fn(async () => null),
  toast: vi.fn()
}))

vi.mock('../config/app_store_policy', () => ({
  allowsInAppGithubUpdater: mocks.direct,
  isHotUpdateAllowed: mocks.allowed
}))
vi.mock('../platform/native', () => ({
  invokeNative: mocks.invoke, signalShellRendered: mocks.confirm, isTauriRuntime: mocks.tauri
}))
vi.mock('./privacy_consent', () => ({ isBackgroundNetworkAllowed: mocks.consent }))
vi.mock('./test_account.js', () => ({ isTestAccountSession: mocks.demo }))
vi.mock('./website_demo_boot.js', () => ({ isWebsiteDemoBuild: mocks.website }))
vi.mock('./toast', () => ({ showToast: mocks.toast }))
vi.mock('./app_i18n', () => ({ t: (key: string) => key }))

const ready = { active: null, pending: 3, failed: null, revoked: false, unavailable: false }

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.stubEnv('VITE_DIRECT_HOTFIX', '1')
  vi.stubGlobal('document', { visibilityState: 'visible' })
  mocks.invoke.mockResolvedValue(ready)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('主界面补丁', () => {
  it.each([
    ['direct', false], ['allowed', false], ['consent', false],
    ['demo', true], ['website', true], ['tauri', false]
  ] as const)('门禁 %s 不通过时，手动和后台都不联网', async (name, value) => {
    mocks[name].mockReturnValue(value)
    const api = await import('./shell_hotfix')
    api.autoCheckShellHotfix()
    expect(await api.checkShellHotfix(true)).toBeNull()
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('未开启直发补丁的包不调用原生补丁接口', async () => {
    vi.stubEnv('VITE_DIRECT_HOTFIX', '')
    const api = await import('./shell_hotfix')
    api.confirmAfterFirstPaint()
    expect(await api.checkShellHotfix(true)).toBeNull()
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('并发合并，恢复前台限频，手动检查可立即重试', async () => {
    vi.useFakeTimers()
    const api = await import('./shell_hotfix')
    const a = api.checkShellHotfix()
    const b = api.checkShellHotfix(true)
    expect(await Promise.all([a, b])).toEqual([ready, ready])
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('shell_hotfix', { action: 'check' })
    expect(await api.checkShellHotfix()).toBeNull()
    mocks.invoke.mockRejectedValueOnce(new Error('offline'))
    expect(await api.checkShellHotfix(true)).toBeNull()
    vi.advanceTimersByTime(15 * 60 * 1000)
    expect(await api.checkShellHotfix()).toEqual(ready)
    expect(mocks.invoke).toHaveBeenCalledTimes(3)
  })

  it('同一补丁最多提醒一次，未切换到前台不下载', async () => {
    const api = await import('./shell_hotfix')
    vi.stubGlobal('document', { visibilityState: 'hidden' })
    api.autoCheckShellHotfix()
    expect(mocks.invoke).not.toHaveBeenCalled()
    vi.stubGlobal('document', { visibilityState: 'visible' })
    api.autoCheckShellHotfix()
    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(1))
    vi.spyOn(Date, 'now').mockReturnValueOnce(Date.now() + 3600000)
    api.autoCheckShellHotfix()
    await api.checkShellHotfix()
    expect(mocks.invoke).toHaveBeenCalledTimes(2)
    expect(mocks.toast).toHaveBeenCalledTimes(1)
    vi.restoreAllMocks()
  })

  it('区分已应用、待重启、撤回、回退和离线，不影响整包检查', async () => {
    const { shellMessage } = await import('./shell_hotfix')
    const saved = { ...ready, pending: null, active: 2 }
    expect(shellMessage(null)).toBe('')
    expect(shellMessage(ready)).toBe('update.hotfix.pending')
    expect(shellMessage(saved)).toBe('update.hotfix.active')
    expect(shellMessage({ ...saved, revoked: true })).toBe('update.hotfix.revoked')
    expect(shellMessage({ ...saved, failed: 4 })).toBe('update.hotfix.failed')
    expect(shellMessage({ ...saved, unavailable: true })).toBe('update.hotfix.unavailable')
  })

  it.each([
    '#native-splash', '.splash-root', '.view-error-boundary'
  ])('等待遮罩 %s 和空视图消失，连续两帧正常才确认', async blocker => {
    const api = await import('./shell_hotfix')
    const frames: Array<() => void> = []
    vi.stubGlobal('window', {
      requestAnimationFrame: (cb: () => void) => frames.push(cb),
      setTimeout: (cb: () => void) => frames.push(cb)
    })
    let blocked = false
    const view = { childElementCount: 0, getBoundingClientRect: () => ({ height: 120 }) }
    vi.stubGlobal('document', {
      querySelector(selector: string) {
        if (selector.includes('.view-transition-root')) return { firstElementChild: view }
        return blocked && selector.includes(blocker) ? {} : null
      }
    })
    const tick = (covered: boolean) => {
      blocked = covered
      frames.shift()?.()
    }
    mocks.consent.mockReturnValue(false)
    api.confirmAfterFirstPaint()
    tick(false)
    tick(false)
    expect(mocks.confirm).not.toHaveBeenCalled()
    view.childElementCount = 1
    tick(true)
    tick(true)
    expect(mocks.confirm).not.toHaveBeenCalled()
    tick(false)
    tick(true)
    expect(mocks.confirm).not.toHaveBeenCalled()
    tick(false)
    expect(mocks.confirm).not.toHaveBeenCalled()
    tick(false)
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
})
