import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { HBUT_LOCATION, resolveTowerGoLocation } from '../../../utils/towergo_map'
import { CAMPUS_LOCATION_DRIFT_THRESHOLD_METERS } from '../constants'
import { fetchCampusMapDataset } from '../data/campus_map_repository'
import { searchCampusBuildings } from '../data/search'
import { CampusMapController } from '../map/campus_map_controller'
import {
  fetchWalkingRoute,
  formatWalkingDistance,
  formatWalkingDuration
} from '../services/walking_route_service'
import type { CampusBuilding, CampusMapBundle, WalkingRouteResult } from '../types'

export function useCampusMap(localOnly = false) {
  const loading = ref(false)
  const mapReady = ref(false)
  const errorKey = ref('')
  const bundle = shallowRef<CampusMapBundle | null>(null)
  const searchQuery = ref('')
  const searchResults = computed(() => searchCampusBuildings(bundle.value?.buildings || [], searchQuery.value))
  const selectedBuilding = shallowRef<CampusBuilding | null>(null)
  const locating = ref(false)
  const routeLoading = ref(false)
  const actionErrorKey = ref('')
  const routeResult = shallowRef<WalkingRouteResult | null>(null)

  const controller = new CampusMapController()
  let disposed = false
  let action: AbortController | null = null
  const resetAction = () => {
    action?.abort()
    action = null
    locating.value = false
    routeLoading.value = false
    actionErrorKey.value = ''
    routeResult.value = null
    controller.clearRoute()
  }

  const selectBuilding = (building: CampusBuilding) => {
    resetAction()
    selectedBuilding.value = building
    controller.focusBuilding(building)
  }

  const clearSelection = () => {
    resetAction()
    selectedBuilding.value = null
  }

  // 先呈现楼栋。演示会话仅使用内置目录，不加载远程 SDK，不调用定位服务。
  const loadMap = async (container: HTMLElement | null, forceRefresh = false) => {
    if (disposed || loading.value) return false
    loading.value = true
    const previous = selectedBuilding.value?.id
    clearSelection()
    errorKey.value = ''
    try {
      const data = await fetchCampusMapDataset({ forceRefresh, localOnly })
      if (disposed) return false
      bundle.value = data
      if (!localOnly) {
        if (!container) throw new Error('Missing campus map host')
        mapReady.value = false
        await controller.init(container, data.config)
        if (disposed) return false
        controller.setBuildings(data.buildings)
        controller.setMarkerClickHandler(selectBuilding)
        mapReady.value = true
      }
      const match = data.buildings.find(building => building.id === previous)
      if (match) selectBuilding(match)
      return !data.offline
    } catch {
      if (!disposed) {
        errorKey.value = 'map.loadError'
        mapReady.value = false
        controller.destroy()
      }
      return false
    } finally {
      if (!disposed) loading.value = false
    }
  }

  // 仅点击定位或步行导航时获取位置。拒绝、异常或离校时不把默认校区坐标当作用户位置。
  const refreshLocation = () => resolveTowerGoLocation({
    fallback: HBUT_LOCATION, maxDriftMeters: CAMPUS_LOCATION_DRIFT_THRESHOLD_METERS,
    maximumAge: 0, timeoutMs: 12000
  })

  const runAction = async (destination: CampusBuilding | null) => {
    if (disposed || localOnly || !mapReady.value || loading.value) return
    resetAction()
    controller.clearUserLocation()
    const request = new AbortController()
    action = request
    routeLoading.value = !!destination
    locating.value = true
    try {
      const point = await refreshLocation()
      if (request.signal.aborted) return
      locating.value = false
      if (point.source !== 'system' || point.outOfRange) {
        actionErrorKey.value = point.outOfRange ? 'map.outside' : 'map.noPosition'
        return
      }
      const from = { lat: point.latitude, lng: point.longitude }
      controller.setUserLocation(from, !destination)
      if (!destination) return
      const to = { lat: destination.lat, lng: destination.lng }
      const result = await fetchWalkingRoute(from, to, { signal: request.signal })
      if (request.signal.aborted) return
      controller.setRoutePolyline(result.polyline)
      routeResult.value = result
    } catch {
      if (request.signal.aborted) return
      actionErrorKey.value = locating.value || !destination ? 'map.noPosition' : 'map.routeError'
      controller.clearRoute()
    } finally {
      if (action === request) {
        action = null
        locating.value = false
        routeLoading.value = false
      }
    }
  }

  const locate = () => runAction(null)
  const planWalkingRoute = () => selectedBuilding.value && runAction(selectedBuilding.value)

  onScopeDispose(() => {
    disposed = true
    resetAction()
    controller.destroy()
    mapReady.value = false
  })

  return {
    loading, mapReady, errorKey, bundle, searchQuery, searchResults, selectedBuilding,
    locating, routeLoading, actionErrorKey, routeResult, loadMap, locate, selectBuilding,
    clearSelection, planWalkingRoute, formatWalkingDistance, formatWalkingDuration
  }
}
