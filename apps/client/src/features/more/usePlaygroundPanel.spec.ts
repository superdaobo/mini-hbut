import { effectScope, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePlaygroundPanel } from './usePlaygroundPanel'
import { isOfficialPanel } from './panelPoints'

const mocks = vi.hoisted(() => ({ wallet: vi.fn(), daily: vi.fn(), bootstrap: vi.fn() }))
vi.mock('../../utils/game_center/points', () => ({
  fetchPointsWallet: mocks.wallet, fetchPointsDailyTasks: mocks.daily
}))
vi.mock('../../utils/identity_silent_session', () => ({
  triggerSilentIdentityBootstrap: mocks.bootstrap
}))

const origin = 'https://hbut.6661111.xyz'
const src = origin + '/modules/main/more_panel/1.4.16-beta.741/site/index.html?identity_mode=host'
const account = ref('')
const source = ref(src)
const record = vi.fn()
let scope = effectScope()
const mount = () => scope.run(() => usePlaygroundPanel({
  account: () => account.value, source: () => source.value, apiBase: () => 'https://example.invalid', record
}))!
const wallet = { level: 3, coinBalance: 9, privateField: 'never-forward' }
const expected = { status: 'ok', wallet: { level: 3, coin_balance: 9 }, tasks: { completed: 1, total: 2 } }
const flush = async () => { for (let n = 0; n < 12; n++) await Promise.resolve() }

beforeEach(() => {
  vi.resetAllMocks()
  scope = effectScope()
  source.value = src
  account.value = '2026000001'
  mocks.wallet.mockResolvedValue(wallet)
  mocks.daily.mockResolvedValue({ tasks: [{ completed: true }, { completed: false }] })
})
afterEach(() => { scope.stop() })

describe('游乐场面板身份兼容', () => {
  it('旧面板只发尺寸消息时接管，重复消息不会重复加载，结果只有脱敏字段', async () => {
    const panel = mount()
    expect(panel.useLocalPanel(origin, undefined)).toBe(true)
    expect(panel.useLocalPanel(origin, undefined)).toBe(false)
    panel.refresh()
    await flush()
    expect(panel.snapshot.value).toEqual(expected)
    expect(mocks.wallet).toHaveBeenCalledExactlyOnceWith({ apiBase: 'https://example.invalid' })
    expect(mocks.daily).toHaveBeenCalledTimes(1)
    expect(source.value).toBe(src)
    expect(record).toHaveBeenCalledExactlyOnceWith('ok', account.value)
  })

  it('新版主动声明协议或先请求积分时保留远程面板，并发共用同一个读取', async () => {
    const panel = mount()
    expect(panel.useLocalPanel(origin, 'host')).toBe(false)
    const response = panel.request()
    expect(panel.useLocalPanel(origin, undefined)).toBe(false)
    expect(await Promise.all([response, panel.request()])).toEqual([expected, expected])
    expect(panel.local.value).toBe(false)
    expect(mocks.wallet).toHaveBeenCalledTimes(1)
  })

  it('游客不读积分，在线确认后原地补齐，退出清空', async () => {
    account.value = ''
    const panel = mount()
    panel.useLocalPanel(origin, undefined)
    await flush()
    expect(panel.snapshot.value?.status).toBe('login_required')
    expect(mocks.daily).not.toHaveBeenCalled()
    expect(mocks.wallet).not.toHaveBeenCalled()
    expect(mocks.bootstrap).not.toHaveBeenCalled()
    account.value = '2026000001'
    await flush()
    expect(panel.snapshot.value).toEqual(expected)
    account.value = ''
    expect(panel.snapshot.value).toBeNull()
    await flush()
    expect(panel.snapshot.value?.status).toBe('login_required')
    expect(mocks.wallet).toHaveBeenCalledTimes(1)
  })

  it('教务已确认但缺积分身份时只补一次，失败后允许手动恢复', async () => {
    mocks.wallet.mockRejectedValueOnce({ code: 'LOCAL_AUTH_MISSING' })
    mocks.bootstrap.mockResolvedValueOnce(false)
    const panel = mount()
    panel.useLocalPanel(origin, undefined)
    await flush()
    expect(mocks.bootstrap).toHaveBeenCalledExactlyOnceWith(account.value, 'more-panel')
    expect(panel.snapshot.value).toEqual({ status: 'auth_unavailable' })
    panel.refresh()
    await flush()
    expect(panel.snapshot.value).toEqual(expected)
  })

  it('补认证成功后重取两项，单个任务请求失败仍显示钱包', async () => {
    mocks.wallet.mockRejectedValueOnce({ code: 'LOCAL_AUTH_MISSING' })
    mocks.daily.mockRejectedValue(new Error())
    mocks.bootstrap.mockResolvedValue(true)
    expect(await mount().request()).toEqual({ ...expected, tasks: null })
    expect(mocks.bootstrap).toHaveBeenCalledTimes(1)
    expect(mocks.wallet).toHaveBeenCalledTimes(2)
  })

  it.each([[401, 'auth_unavailable'], [403, 'auth_unavailable'], [404, 'feature_disabled'], [500, 'network_error']])(
    '服务返回 %i 不触发重复认证', async (httpStatus, status) => {
      mocks.wallet.mockRejectedValue({ httpStatus })
      expect(await mount().request()).toEqual({ status })
      expect(mocks.bootstrap).not.toHaveBeenCalled()
    })

  it.each(['switch', 'frame', 'close'])('%s 后丢弃迟到的授权，不能对新账号重试', async change => {
    let finish!: (ok: boolean) => void
    mocks.bootstrap.mockImplementation(() => new Promise<boolean>(resolve => { finish = resolve }))
    mocks.wallet.mockRejectedValueOnce({ code: 'LOCAL_AUTH_MISSING' })
    const panel = mount()
    const reply = panel.request()
    await flush()
    if (change === 'switch') {
      account.value = '2026000002'
      account.value = '2026000001'
    } else if (change === 'frame') source.value = src + '&next=1'
    else scope.stop()
    finish(true)
    expect(await reply).toBeNull()
    expect(mocks.wallet).toHaveBeenCalledTimes(1)
    expect(record).not.toHaveBeenCalled()
  })

  it('拒绝来源、路径、来源端口不符的面板', () => {
    expect(isOfficialPanel(src, origin)).toBe(true)
    expect(isOfficialPanel(src.replace('more_panel', 'other'), origin)).toBe(false)
    expect(isOfficialPanel(src.replace('/modules/', '/other/modules/'), origin)).toBe(false)
    expect(isOfficialPanel(src, origin + ':8080')).toBe(false)
    expect(isOfficialPanel(src, 'null')).toBe(false)
    expect(isOfficialPanel(src.replace(origin, 'https://example.invalid'), 'https://example.invalid')).toBe(false)
    expect(mount().useLocalPanel('https://example.invalid', undefined)).toBe(false)
    expect(mocks.wallet).not.toHaveBeenCalled()
  })
})
