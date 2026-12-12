import { effectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCampusMap } from './composables/useCampusMap'
import type { CampusBuilding } from './types'

const mock = vi.hoisted(() => ({
  dataset: vi.fn(), locate: vi.fn(), walk: vi.fn(),
  controller: {
    init: vi.fn(), setMarkerClickHandler: vi.fn(), setBuildings: vi.fn(), destroy: vi.fn(),
    setUserLocation: vi.fn(), clearUserLocation: vi.fn(), focusBuilding: vi.fn(), clearRoute: vi.fn(),
    setRoutePolyline: vi.fn()
  }
}))
vi.mock('../../utils/towergo_map', () => ({ HBUT_LOCATION: {}, resolveTowerGoLocation: mock.locate }))
vi.mock('./data/campus_map_repository', () => ({ fetchCampusMapDataset: mock.dataset }))
vi.mock('./map/campus_map_controller', () => ({ CampusMapController: class { constructor() { return mock.controller } } }))
vi.mock('./services/walking_route_service', () => ({
  fetchWalkingRoute: mock.walk, formatWalkingDistance: vi.fn(), formatWalkingDuration: vi.fn()
}))

const a: CampusBuilding = { id: 'a', name: 'A', category: 'teaching', lat: 1, lng: 2 }
const b: CampusBuilding = { ...a, id: 'b', name: 'B', lat: 3 }
const position = { source: 'system', latitude: 8, longitude: 9 }
const container = {} as HTMLElement
const waitFor = <T>() => {
  let finish!: (value: T) => void
  const promise = new Promise<T>(resolve => { finish = resolve })
  return { promise, finish }
}
let scope: ReturnType<typeof effectScope>
const load = async (demo = false) => {
  const map = scope.run(() => useCampusMap(demo))!
  await map.loadMap(container)
  map.selectBuilding(a)
  return map
}

describe('campus map needs an explicit action to locate', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mock.dataset.mockResolvedValue({ buildings: [a, b], config: {} })
    mock.locate.mockResolvedValue(position)
    mock.walk.mockResolvedValue({ polyline: [a, b] })
    scope = effectScope()
  })
  afterEach(() => scope.stop())

  it('opens, searches and refreshes without location or a bogus campus marker', async () => {
    const map = await load()
    map.searchQuery.value = 'B'
    expect(map.searchResults.value).toEqual([b])
    await map.loadMap(container, true)
    expect(mock.locate).not.toHaveBeenCalled()
    expect(mock.controller.setUserLocation).not.toHaveBeenCalled()
    expect(map.selectedBuilding.value?.id).toBe('a')
    await map.locate()
    expect(mock.controller.setUserLocation).toHaveBeenCalledWith({ lat: 8, lng: 9 }, true)
    expect(mock.walk).not.toHaveBeenCalled()
  })

  it('does not initialize the map SDK or allow location in the demo directory', async () => {
    const map = await load(true)
    expect(mock.dataset).toHaveBeenCalledWith({ localOnly: true, forceRefresh: false })
    expect(mock.controller.init).not.toHaveBeenCalled()
    await map.locate()
    await map.planWalkingRoute()
    expect(mock.locate).not.toHaveBeenCalled()
    expect(mock.walk).not.toHaveBeenCalled()
  })

  it.each([{ source: 'fallback' }, { ...position, outOfRange: true }])('rejects an unsuitable starting point', async point => {
    mock.locate.mockResolvedValue(point)
    const map = await load()
    await map.planWalkingRoute()
    expect(mock.walk).not.toHaveBeenCalled()
    expect(mock.controller.setUserLocation).not.toHaveBeenCalled()
    expect(map.routeLoading.value).toBe(false)
    expect(map.actionErrorKey.value).toBeTruthy()
  })

  it('cancels the route before the geolocation callback when selection changes', async () => {
    const pending = waitFor<typeof position>()
    mock.locate.mockReturnValueOnce(pending.promise)
    const map = await load()
    const task = map.planWalkingRoute()
    map.selectBuilding(b)
    pending.finish(position)
    await task
    expect(mock.walk).not.toHaveBeenCalled()
    expect(mock.controller.setUserLocation).not.toHaveBeenCalled()
    expect(map.locating.value).toBe(false)
  })

  it('never paints an old route or clears the busy flag for a newer request', async () => {
    const first = waitFor<unknown>()
    const next = waitFor<unknown>()
    mock.walk.mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise)
    const map = await load()
    const old = map.planWalkingRoute()
    await Promise.resolve()
    map.selectBuilding(b)
    const current = map.planWalkingRoute()
    first.finish({ polyline: [a] })
    await old
    expect(mock.walk.mock.calls[0][2].signal.aborted).toBe(true)
    expect(map.routeLoading.value).toBe(true)
    expect(map.routeResult.value).toBeNull()
    next.finish({ polyline: [b] })
    await current
    expect(mock.controller.setRoutePolyline.mock.calls).toEqual([[[b]]])
    expect(map.routeLoading.value).toBe(false)
  })

  it('does not create a map after the page has been closed', async () => {
    const data = waitFor<unknown>()
    mock.dataset.mockReturnValueOnce(data.promise)
    const map = scope.run(() => useCampusMap())!
    const task = map.loadMap(container)
    scope.stop()
    data.finish({ buildings: [a] })
    await task
    expect(mock.controller.init).not.toHaveBeenCalled()
    expect(map.bundle.value).toBeNull()
  })
})
