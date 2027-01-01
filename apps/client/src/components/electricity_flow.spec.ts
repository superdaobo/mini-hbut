import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRenderer, h, nextTick, proxyRefs, ref, ssrContextKey, type SetupContext } from 'vue'
import { clearImmediate, setImmediate } from 'node:timers'
import ElectricityView from './ElectricityView.vue'
import { TEST_ACCOUNT } from '../utils/test_account'
import { readDorm, saveDorm } from '../utils/dorm_selection'

const { demo, lookup, balance, dataset, widget, prepare, external, makeQr } = vi.hoisted(() => ({
  demo: { active: false }, lookup: vi.fn(), balance: vi.fn(), dataset: vi.fn(),
  widget: vi.fn(), prepare: vi.fn(), external: vi.fn(), makeQr: vi.fn()
}))
vi.mock('../platform/native', () => ({ invokeNative: lookup, isTauriRuntime: () => true, isNativeHostRuntime: () => true }))
vi.mock('../utils/api.js', () => ({ fetchWithCache: balance, isSessionInvalidError: () => false }))
vi.mock('../utils/static_resource_cache.js', () => ({ fetchDormitoryDataset: dataset }))
vi.mock('../utils/test_account.js', async importOriginal => ({
  ...await importOriginal<typeof import('../utils/test_account.js')>(), isTestAccountSession: () => demo.active
}))
vi.mock('../utils/widget_bridge', () => ({ writeElectricityToWidget: widget }))
vi.mock('../utils/one_code_open.js', () => ({ prepareOneCodeAppOpen: prepare }))
vi.mock('../utils/external_link', () => ({ openExternal: external }))
vi.mock('../utils/qrcode.js', () => ({ qrToDataURL: makeQr }))
vi.mock('../utils/app_settings', () => ({ useAppSettings: () => ({ retry: { electricity: 1 }, retryDelayMs: 50 }) }))
vi.mock('../utils/toast', () => ({ showToast: vi.fn() }))
vi.mock('../utils/axios_adapter.js', () => ({ default: { post: vi.fn() } }))
vi.mock('./templates', () => ({ TPageHeader: {}, TEmptyState: {} }))

type View = {
  selectedRoomValue: string
  selectedAreaValue: string
  selectedPath: string[]
  balanceData: unknown
  acBalanceData: unknown
  offline: boolean
  fetchBalance: (options?: { forceNetwork: boolean }) => Promise<void>
  usageStats: unknown
  usageTab: string
  usageError: string
  activePoints: { value: number }[]
  switchUsageTab: (tab: 'week' | 'month') => void
  refreshReadings: () => void
  activeMeter: string
  forecast: { days: number } | null
  switchMeter: (kind: 'light' | 'ac') => void
  payQr: string
  showPayQr: boolean
  loadUsageStats: () => Promise<void>
  togglePayQr: () => Promise<void>
  openElectricityPay: () => Promise<void>
}
const renderer = createRenderer<Record<string, unknown>, Record<string, unknown>>({
  createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
  setText() {}, setElementText() {}, insert() {}, remove() {}, patchProp() {},
  parentNode: () => null, nextSibling: () => null
})
const flush = async () => {
  await new Promise<void>(resolve => setImmediate(resolve))
  await nextTick()
}
function delayed<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

const path = ['a', 'b', '1', 'r']
const dual = ['a', 'b', 'merged_2_1_2', 'light']
const dualRoom = () => {
  dataset.mockResolvedValue({ data: { data: [
    { value: 'a', children: [{ value: 'b', children: [
      { value: '1', label: '照明2层', children: [{ value: 'light', label: '201房间' }] },
      { value: '2', label: '空调2层', children: [{ value: 'air', label: '1201房间' }] }
    ] }] }
  ] } })
  saveDorm('A', dual, '201', 'air')
}
const tree = { data: { data: [
  { value: 'a', children: [{ value: 'b', children: [
    { value: 1, children: [{ value: 'r' }, { value: 's' }] }
  ] }] }, { value: 'new' }
] } }
const dispose = new Set<() => void>()
async function mount(sid: string) {
  const id = ref(sid)
  let view!: View
  const component = ElectricityView as unknown as { setup: (props: object, ctx: SetupContext) => object }
  const wrapper = {
    ...component,
    setup(props: object, ctx: SetupContext) {
      view = proxyRefs(component.setup(props, ctx)) as View
      return () => null
    }
  }
  const app = renderer.createApp({ render: () => h(wrapper, { studentId: id.value }) })
  app.provide(ssrContextKey, {})
  app.mount({})
  const close = () => { if (dispose.delete(close)) app.unmount() }
  dispose.add(close)
  await flush()
  return { view, id, close }
}

beforeEach(() => {
  vi.resetAllMocks()
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value)
  })
  vi.stubGlobal('requestAnimationFrame', setImmediate)
  vi.stubGlobal('cancelAnimationFrame', clearImmediate)
  demo.active = false
  dataset.mockResolvedValue(tree)
  balance.mockResolvedValue({ data: { success: true, quantity: 42 }, timestamp: Date.now() })
  widget.mockResolvedValue(undefined)
  lookup.mockResolvedValue({ success: true, quantity: 9, points: [] })
  prepare.mockResolvedValue({ openUrl: 'https://example.invalid/once' })
  makeQr.mockResolvedValue('image')
})
afterEach(() => {
  for (const close of dispose) close()
  vi.unstubAllGlobals()
})

describe('electricity screen lifecycle', () => {
  it('switches trends on demand, uses the actual secondary layer and never binds it', async () => {
    dualRoom()
    const first = delayed<object>()
    lookup.mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ success: true, quantity: 12, room_verify: 'air' })
    const { view } = await mount('A')
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(lookup).toHaveBeenCalledWith('electricity_usage_stats',
      expect.objectContaining({ roomVerify: 'light', roomPath: ['a', 'b', '1', 'light'], localSnapshot: true }))
    view.switchMeter('ac')
    await flush()
    expect(lookup).toHaveBeenLastCalledWith('electricity_usage_stats',
      expect.objectContaining({
        roomVerify: 'air', roomPath: ['a', 'b', '2', 'air'], roomLabel: expect.stringContaining('1201房间'), updateBinding: false
      }))
    first.resolve({ success: true, room_verify: 'light', quantity: 6 })
    await flush()
    expect(view.usageStats).toMatchObject({ room_verify: 'air', quantity: 12 })
    view.switchMeter('light')
    await flush()
    expect(view.usageStats).toMatchObject({ room_verify: 'light', quantity: 6 })
    expect(lookup).toHaveBeenCalledTimes(2)
    expect(readDorm('A')?.path).toEqual(dual)
  })

  it('uses a matching local snapshot without another balance lookup when the trend is missing', async () => {
    saveDorm('A', path)
    lookup.mockResolvedValueOnce({ success: false, points: [] })
    const { view } = await mount('A')
    expect(view.usageStats).toMatchObject({ quantity: '42' })
    expect(view.forecast).toBeNull()
    expect(balance).toHaveBeenCalledTimes(1)
  })

  it('shows a month-only history immediately and keeps a measured zero on the next meter', async () => {
    dualRoom()
    lookup.mockResolvedValueOnce({
      success: true, room_verify: 'light', points: [{ value: null }],
      month_points: [{ label: '2026.11', value: '2.8' }]
    }).mockResolvedValueOnce({
      success: true, room_verify: 'air', points: [{ value: 0 }], month_points: [{ label: 'bad', value: 1 }]
    })
    const { view } = await mount('A')
    expect(view.usageTab).toBe('month')
    expect(view.activePoints.map(p => p.value)).toEqual([2.8])
    view.switchUsageTab('week')
    expect(view.usageTab).toBe('month')
    view.switchMeter('ac')
    await flush()
    expect(view.usageTab).toBe('week')
    expect(view.activePoints.map(p => p.value)).toEqual([0])
    expect(view.usageError).toBe('')
    view.switchMeter('light')
    expect(view.usageTab).toBe('month')
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('separates a failed lookup from a balance, retries read-only and keeps the last successful graph', async () => {
    saveDorm('A', path)
    lookup.mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ success: true, points: [{ value: 2 }] })
      .mockResolvedValueOnce({ success: false, points: [{ value: 99 }] })
    const { view } = await mount('A')
    expect(view.usageError).toBeTruthy()
    expect(view.usageStats).toMatchObject({ quantity: '42' })
    await view.loadUsageStats()
    expect(view.usageError).toBe('')
    expect(view.activePoints.map(p => p.value)).toEqual([2])
    await view.loadUsageStats()
    expect(view.usageError).toBeTruthy()
    expect(view.activePoints.map(p => p.value)).toEqual([2])
    expect(balance).toHaveBeenCalledTimes(1)
    expect(lookup.mock.calls.map(([, args]) => args.updateBinding)).toEqual([false, false, false])
  })

  it('rejects unrelated readings, accepts a resolved alias and never forecasts from it', async () => {
    saveDorm('A', path)
    const sample = { success: true, room_verify: 'different', points: [{ value: 3 }] }
    lookup.mockResolvedValueOnce(sample)
      .mockResolvedValueOnce({ ...sample, source: 'bound', room_verify: 'r' })
      .mockResolvedValueOnce({ ...sample, source: 'selected', requested_room_verify: 'r' })
    const { view } = await mount('A')
    expect(view.activePoints).toEqual([])
    expect(view.usageError).toBeTruthy()
    await view.loadUsageStats()
    expect(view.activePoints).toEqual([])
    await view.loadUsageStats()
    expect(view.activePoints.map(p => p.value)).toEqual([3])
    expect(view.forecast).toBeNull()
  })

  it('keeps the selected period when both series are available and coalesces a pending retry', async () => {
    saveDorm('A', path)
    const history = { success: true, points: [{ value: 0 }], month_points: [{ label: '2026.10', value: 8 }] }
    const wait = delayed<object>()
    lookup.mockResolvedValueOnce(history).mockReturnValueOnce(wait.promise)
    const { view } = await mount('A')
    expect(view.usageTab).toBe('week')
    view.switchUsageTab('month')
    expect(view.usageTab).toBe('month')
    view.refreshReadings()
    void view.loadUsageStats()
    expect(view.activePoints.map(p => p.value)).toEqual([8])
    expect(lookup).toHaveBeenCalledTimes(2)
    wait.resolve(history)
    await flush()
    expect(view.usageTab).toBe('month')
    expect(balance).toHaveBeenCalledTimes(2)
  })

  it('combines only the corresponding meter balance and confirmed day series', async () => {
    dualRoom()
    const series = [1, 2, 3].map(i => {
      const d = new Date()
      d.setDate(d.getDate() - i)
      return { date: [d.getFullYear(),d.getMonth()+1,d.getDate()].join('-'), value: 4 }
    })
    lookup.mockResolvedValue({ success: true, source: 'selected', room_verify: 'light', meter_verified: true, points: series })
    const { view } = await mount('A')
    expect(view.forecast?.days).toBe(10.5)
    view.switchMeter('ac')
    await flush()
    expect(view.forecast).toBeNull()
  })

  it('starts both meter reads together, publishes one combined widget and preserves a real zero', async () => {
    dualRoom()
    const first = delayed<object>()
    const second = delayed<object>()
    balance.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const { view } = await mount('A')
    expect(balance.mock.calls.map(call => call[0])).toEqual(['electricity:A:a-b-1-light', 'electricity:A:a-b-2-air'])
    second.resolve({ data: { success: true, quantity: '0.00' }, timestamp: Date.now() })
    await flush()
    expect(view.acBalanceData).toMatchObject({ quantity: '0.00' })
    expect(widget).not.toHaveBeenCalled()
    first.resolve({ data: { success: true, quantity: 64 }, timestamp: Date.now() })
    await flush()
    expect(widget).toHaveBeenCalledTimes(1)
    expect(widget).toHaveBeenCalledWith(expect.objectContaining({ quantity: 64, acQuantity: 0, isLow: true }))
  })

  it('keeps an offline secondary meter marked and does not publish it as a fresh widget reading', async () => {
    dualRoom()
    balance.mockResolvedValueOnce({ data: { success: true, quantity: 61 }, timestamp: Date.now() })
      .mockResolvedValueOnce({ data: { success: true, quantity: 0, offline: true }, stale: true, timestamp: 5 })
    const { view } = await mount('A')
    expect(view.offline).toBe(true)
    expect(view.acBalanceData).toMatchObject({ quantity: 0 })
    expect(widget).not.toHaveBeenCalledWith(expect.objectContaining({ acQuantity: 0 }))
  })

  it('aborts the cache write for a superseded request and releases it on unmount', async () => {
    const pending = delayed<object>()
    balance.mockReturnValue(pending.promise)
    saveDorm('A', path)
    const { view, close } = await mount('A')
    const before = balance.mock.calls[0][2].signal as AbortSignal
    expect(before.aborted).toBe(false)
    view.selectedRoomValue = 's'
    expect(before.aborted).toBe(true)
    const next = balance.mock.calls[1][2].signal as AbortSignal
    expect(next.aborted).toBe(false)
    close()
    expect(next.aborted).toBe(true)
    pending.resolve({ data: { success: true, quantity: 7 } })
    await flush()
    expect(widget).not.toHaveBeenCalled()
  })

  it('restores once, only changes the binding on direct room selection and keeps retries read-only', async () => {
    saveDorm('A', path)
    const { view } = await mount('A')
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(lookup).toHaveBeenLastCalledWith('electricity_usage_stats',
      expect.objectContaining({ roomVerify: 'r', studentId: 'A', updateBinding: false }))
    view.selectedRoomValue = 's'
    await flush()
    expect(lookup).toHaveBeenCalledTimes(2)
    expect(lookup).toHaveBeenLastCalledWith('electricity_usage_stats',
      expect.objectContaining({ roomVerify: 's', updateBinding: true }))
    expect(readDorm('A')?.path[3]).toBe('s')
    await view.loadUsageStats()
    expect(lookup).toHaveBeenLastCalledWith('electricity_usage_stats',
      expect.objectContaining({ roomVerify: 's', updateBinding: false }))
  })

  it('discards an older reading even when its request finishes after the next room', async () => {
    const first = delayed<object>()
    balance.mockReturnValueOnce(first.promise)
    saveDorm('A', path)
    const { view } = await mount('A')
    view.selectedRoomValue = 's'
    await flush()
    first.resolve({ data: { success: true, quantity: 4 } })
    await flush()
    expect(view.balanceData).toMatchObject({ quantity: 42 })
    expect(widget).toHaveBeenCalledTimes(1)
    expect(widget).toHaveBeenCalledWith(expect.objectContaining({ room: 'a / b / 1 / s', quantity: 42 }))
  })

  it('keeps browser and QR tickets separate and forgets a hidden QR', async () => {
    const { view } = await mount('A')
    await view.openElectricityPay()
    expect(external).toHaveBeenCalledTimes(1)
    expect(makeQr).not.toHaveBeenCalled()
    await view.togglePayQr()
    expect(view.payQr).toBe('image')
    expect(prepare).toHaveBeenCalledTimes(2)
    await view.togglePayQr()
    expect(view.payQr).toBe('')
  })

  it('does not double-load the demo room, open official payments or update a real widget', async () => {
    demo.active = true
    const { view } = await mount(TEST_ACCOUNT.studentId)
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(view.selectedPath).toEqual(['a', 'b', '1', 's'])
    expect(widget).not.toHaveBeenCalled()
    await view.openElectricityPay()
    await view.togglePayQr()
    expect(prepare).not.toHaveBeenCalled()
  })

  it('ignores the previous dataset, trend and balance if the account changes', async () => {
    const old = delayed<typeof tree>()
    dataset.mockReturnValueOnce(old.promise)
    saveDorm('A', path)
    const { view, id } = await mount('A')
    id.value = 'B'
    await flush()
    old.resolve(tree)
    await flush()
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(lookup).toHaveBeenCalledWith('electricity_usage_stats', expect.objectContaining({ studentId: 'B', roomVerify: null }))
    expect(view.selectedPath).toEqual([])
    expect(balance).not.toHaveBeenCalled()
    expect(widget).not.toHaveBeenCalled()
  })

  it('rejects a pending QR, balance and trend on partial selection', async () => {
    const usage = delayed<object>()
    const reading = delayed<object>()
    const qr = delayed<string>()
    lookup.mockReturnValueOnce(usage.promise)
    balance.mockReturnValueOnce(reading.promise)
    makeQr.mockReturnValueOnce(qr.promise)
    saveDorm('A', path)
    const { view } = await mount('A')
    const paying = view.togglePayQr()
    await flush()
    expect(makeQr).toHaveBeenCalledTimes(1)
    view.selectedAreaValue = 'new'
    qr.resolve('stale')
    usage.resolve({ success: true, quantity: 33 })
    reading.resolve({ data: { success: true, quantity: 33 } })
    await paying
    await flush()
    expect(view.usageStats).toBeNull()
    expect(view.balanceData).toBeNull()
    expect(widget).not.toHaveBeenCalled()
    expect(view.payQr).toBe('')
    expect(view.showPayQr).toBe(false)
  })

  it('never launches a late payment link after leaving the page', async () => {
    const pending = delayed<object>()
    prepare.mockReturnValue(pending.promise)
    const { view, close } = await mount('A')
    const opening = view.openElectricityPay()
    close()
    pending.resolve({ openUrl: 'https://example.invalid/late' })
    await opening
    expect(external).not.toHaveBeenCalled()
    expect(makeQr).not.toHaveBeenCalled()
  })
})
