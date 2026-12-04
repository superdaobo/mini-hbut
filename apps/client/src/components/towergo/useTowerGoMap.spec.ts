import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useTowerGoMap } from './useTowerGoMap'

const mocks = vi.hoisted(() => ({
  loadMap: vi.fn(),
  locate: vi.fn(),
  service: vi.fn(),
  vehicles: vi.fn(),
  fence: vi.fn(),
  parking: vi.fn(),
  save: vi.fn()
}))

vi.mock('vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue')>()),
  onBeforeUnmount: vi.fn()
}))

vi.mock('../../utils/tencent_map_loader', () => ({
  loadTencentMap: mocks.loadMap,
  resetTencentMapLoader: vi.fn(),
  toTencentLatLng: vi.fn()
}))

vi.mock('../../utils/towergo_api', () => ({
  TOWERGO_CONFIG: { qqMapKey: 'fixture' },
  towerGoStorage: { get: vi.fn(), set: mocks.save },
  towerGoApi: {
    fence: {
      serviceByLocation: mocks.service,
      nearFence: mocks.fence,
      nearParkingNum: mocks.parking
    },
    rent: { getNearBike: mocks.vehicles }
  }
}))

vi.mock('../../utils/towergo_map', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/towergo_map')>()),
  resolveTowerGoLocation: mocks.locate
}))

vi.mock('../../utils/debug_logger', () => ({ pushDebugLog: vi.fn() }))

const point = { name: 'fixture', latitude: 30.49, longitude: 114.33, source: 'system' }
const serviceResult = { ok: true, data: { id: 'fixture-service' } }
class FixtureWorker {}

const createRuntime = (width = 400) => {
  const container = ref<HTMLElement | null>({
    isConnected: true,
    offsetWidth: width,
    offsetHeight: 600
  } as HTMLElement)
  return useTowerGoMap(container)
}

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

const flushPromises = async () => {
  for (let step = 0; step < 6; step += 1) await Promise.resolve()
}

describe('小塔出行的异步任务随视图结束', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.stubGlobal('window', {
      setTimeout, clearTimeout, setInterval, clearInterval,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
      Worker: FixtureWorker
    })
    mocks.loadMap.mockRejectedValue(new Error('fixture: map script unavailable'))
    mocks.locate.mockResolvedValue(point)
    mocks.service.mockResolvedValue(serviceResult)
    mocks.vehicles.mockResolvedValue({ ok: true, data: [] })
    mocks.fence.mockResolvedValue({ ok: true, data: [] })
    mocks.parking.mockResolvedValue({ ok: true, data: {} })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('连续退出十次后，迟到的定位不发请求也不重启轮询', async () => {
    for (let index = 0; index < 10; index += 1) {
      const location = deferred<typeof point>()
      mocks.locate.mockReturnValueOnce(location.promise)
      const runtime = createRuntime()
      const start = runtime.startTowerGoRuntime()
      await flushPromises()
      expect(mocks.locate).toHaveBeenCalledTimes(index + 1)
      runtime.teardownTowerGoRuntime()
      location.resolve(point)
      await start
    }

    await vi.advanceTimersByTimeAsync(180_000)
    expect(mocks.service).not.toHaveBeenCalled()
    expect(mocks.vehicles).not.toHaveBeenCalled()
    expect(mocks.fence).not.toHaveBeenCalled()
    expect(mocks.parking).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    expect(window.Worker).toBe(FixtureWorker)
  })

  it('SDK 晚到时不创建已脱离页面的地图', async () => {
    const constructMap = vi.fn()
    const sdk = deferred<{ Map: typeof constructMap }>()
    mocks.loadMap.mockReturnValueOnce(sdk.promise)
    const runtime = createRuntime()
    const start = runtime.startTowerGoRuntime()
    expect(mocks.loadMap).toHaveBeenCalledTimes(1)
    runtime.teardownTowerGoRuntime()
    sdk.resolve({ Map: constructMap })
    await start

    expect(constructMap).not.toHaveBeenCalled()
    expect(mocks.locate).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('退出时取消容器布局重试并结束启动流程', async () => {
    const runtime = createRuntime(0)
    const start = runtime.startTowerGoRuntime()
    expect(vi.getTimerCount()).toBe(1)
    runtime.teardownTowerGoRuntime()
    await start

    expect(vi.getTimerCount()).toBe(0)
    expect(mocks.loadMap).not.toHaveBeenCalled()
    expect(mocks.locate).not.toHaveBeenCalled()
  })

  it('取消在途服务区请求，迟到的响应不会触发车辆、围栏或停车点查询', async () => {
    const service = deferred<typeof serviceResult>()
    mocks.service.mockReturnValueOnce(service.promise)
    const runtime = createRuntime()
    const start = runtime.startTowerGoRuntime()
    await flushPromises()
    expect(mocks.service).toHaveBeenCalledTimes(1)
    const { signal } = mocks.service.mock.calls[0][2] as { signal: AbortSignal }
    expect(signal.aborted).toBe(false)
    runtime.teardownTowerGoRuntime()
    expect(signal.aborted).toBe(true)
    service.resolve(serviceResult)
    await start

    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.vehicles).not.toHaveBeenCalled()
    expect(mocks.fence).not.toHaveBeenCalled()
    expect(mocks.parking).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('地图实例共用一个 Worker 补丁，最后一个实例退出后恢复', async () => {
    const first = createRuntime()
    const second = createRuntime()
    try {
      await first.startTowerGoRuntime()
      const patched = window.Worker
      expect(patched).not.toBe(FixtureWorker)
      await second.startTowerGoRuntime()
      expect(window.Worker).toBe(patched)
      expect(vi.getTimerCount()).toBe(2)
      first.teardownTowerGoRuntime()
      expect(window.Worker).toBe(patched)
      expect(vi.getTimerCount()).toBe(1)
    } finally {
      first.teardownTowerGoRuntime()
      second.teardownTowerGoRuntime()
    }
    expect(window.Worker).toBe(FixtureWorker)
    expect(vi.getTimerCount()).toBe(0)
  })
})
