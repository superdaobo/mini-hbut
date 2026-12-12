import { meterCacheKey, meterReading } from '../domain/electricity'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { computed, ref, watch } from 'vue'
import { describe, expect, it, vi } from 'vitest'

const source = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')
const section = (text: string, from: string, to: string) => {
  const start = text.indexOf(from)
  const end = text.indexOf(to, start + from.length)
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  return text.slice(start, end)
}
const deferred = () => {
  let resolve!: (value: unknown) => void
  const promise = new Promise(resolvePromise => { resolve = resolvePromise })
  return { resolve, promise }
}
const t = (key: string) => key
const execute = (script: string, result: string, context: object) =>
  runInNewContext(`${script}\n;(${result})`, context)

describe('请求归属回归测试', () => {
  it('旧宿舍余额不会覆盖新房间，也不会写小组件', async () => {
    const first = deferred()
    const second = deferred()
    const selectedPath = ref(['area', 'building', 'floor', 'A'])
    const balanceData = ref(null)
    const writeElectricityToWidget = vi.fn().mockResolvedValue(undefined)
    const fetchBalance = execute(section(source('ElectricityView.vue'), 'let balanceRequest =', 'const handleBack ='), 'fetchBalance', {
      watch, onBeforeUnmount: () => {}, props: { studentId: 'fixture' }, selectedPath, balanceData,
      acBalanceData: ref(null), isDualBilling: ref(false), offline: ref(false), syncTime: ref(''),
      loading: ref(false), errorMsg: ref(''), currentArea: ref({ label: '校' }), currentBuilding: ref({ label: '楼' }),
      currentLevel: ref({ label: '层', children: [{ value: 'A', label: '房A' }, { value: 'B', label: '房B' }] }),
      parseLayerIds: () => ({}), meterCacheKey, meterReading, writeElectricityToWidget, t,
      fetchWithCache: (key: string) => key.endsWith('-A') ? first.promise : second.promise
    })
    const a = fetchBalance()
    selectedPath.value = ['area', 'building', 'floor', 'B']
    const b = fetchBalance()
    second.resolve({ data: { success: true, quantity: 77 } })
    await b
    first.resolve({ data: { success: true, quantity: 4 } })
    await a
    expect(balanceData.value).toMatchObject({ quantity: 77 })
    expect(writeElectricityToWidget).toHaveBeenCalledTimes(1)
    expect(writeElectricityToWidget).toHaveBeenCalledWith(expect.objectContaining({ room: '校 / 楼 / 层 / 房B', quantity: 77 }))
  })

  it('体育预约只使用当前日期的时段，并拒绝重叠选择', async () => {
    const first = deferred()
    const second = deferred()
    const invokeNative = vi.fn((command: string, request: { selectDate?: string }) => command === 'sports_venue_detail'
      ? (request.selectDate === 'A' ? first.promise : second.promise)
      : Promise.resolve({ data: { orderId: 'fixture-order' } }))
    const placeDetailList = ref<any[]>([])
    const cart = ref([])
    const showToast = vi.fn()
    const { onPickDate, toggleSlot, submitReserve } = execute(
      'let detailRequest = 0\n' + section(source('SportsVenueView.vue'), 'const loadDetail =', 'const loadOrders ='),
      '({ onPickDate, toggleSlot, submitReserve })', {
        detailLoading: ref(false), detailReady: ref(false), acting: ref(false), selectedStadium: ref({ id: 7 }),
        placeDetailList, cart, selectDate: ref(''), token: ref('fixture'), roleId: ref(''), half: ref(0),
        weekList: ref([]), costDesc: ref(''), enablePay: ref('1'), followNum: ref(0), pendingOrder: ref(null), tab: ref('detail'),
        totalPriceFen: ref(300), error: ref(''), showToast, t, invokeNative, loadOrders: async () => {}
      }
    )
    const a = onPickDate('A')
    const b = onPickDate('B')
    const fixture = (day: string) => ({ data: { placeDetailList: [{
      place: { id: 1, name: 'fixture' }, placeList: ['08:00', '08:30', '09:00'].map(time => ({
        dateStr: time, startTime: `${day} ${time}`, endTime: `${day} 10:00`, status: 0, price: 300
      }))
    }] } })
    second.resolve(fixture('B')); await b
    first.resolve(fixture('A')); await a
    const place = placeDetailList.value[0]
    toggleSlot(place, place.placeList[0], 0)
    toggleSlot(place, place.placeList[1], 1)
    expect(cart.value).toHaveLength(1)
    expect(showToast).toHaveBeenCalledWith('venue.toast.slotOverlap')
    await submitReserve()
    expect(invokeNative).toHaveBeenLastCalledWith('sports_venue_reserve', expect.objectContaining({
      payload: expect.objectContaining({ reserveDate: 'B', detailList: [expect.objectContaining({ startDateTime: 'B 08:00' })] })
    }))
  })

  it('前一间房的迟到配置不会替换此次预约的时段 ID', async () => {
    const first = deferred()
    const second = deferred()
    const intervalSlots = ref<{ id: string }[]>([])
    const reservations: string[] = []
    const text = source('library-reserve/ReserveRoomPanel.vue')
    const { loadRoomSetting, confirmSubmit } = execute(
      'let roomSelection = 0, settingRequest = 0\n' +
      section(text, 'const loadRoomSetting =', '/** 清空已选') + section(text, 'const confirmSubmit =', 'onMounted('),
      '({ loadRoomSetting, confirmSubmit })', {
        intervalSlots, props: { app: 'seminar_room' }, settingError: ref(''), settingLoading: ref(false),
        occupancyLoading: ref(false), occupancyKnown: computed(() => Boolean(intervalSlots.value.length)),
        confirmVisible: ref(true), submitting: ref(false), selectedRoom: ref({ itemId: 2 }),
        selectedCell: ref({ date: '2026-12-03', start: '08:00', end: '09:00' }),
        roomForm: ref({ fields: [] }), formValues: ref({}), toFormData: () => ({}), weekdayKeyOfDate: () => 4,
        normalizeRoomIntervalSlots: (slots: unknown) => slots, resolveRoomIntervalIds: (slots: { id: string }[]) => slots.map(x => x.id),
        showToast: () => {}, resetCellSelection: () => {}, t, loadRooms: async () => {}, loadRoomOccupancy: async () => {},
        invokeNative: (command: string, { req }: { req: { item_id?: number; extra?: { reserveUsers: string } } }) => {
          if (command === 'library_reserve_item_setting') return req.item_id === 1 ? first.promise : second.promise
          reservations.push(req.extra!.reserveUsers)
          return Promise.resolve({})
        }
      }
    )
    const a = loadRoomSetting(1)
    const b = loadRoomSetting(2)
    second.resolve({ intervals: [{ id: 'B-slot' }] }); await b
    first.resolve({ intervals: [{ id: 'A-slot' }] }); await a
    await confirmSubmit()
    expect(JSON.parse(reservations[0])[0]).toMatchObject({ itemId: 2, intervalIds: '["B-slot"]' })
  })
})
