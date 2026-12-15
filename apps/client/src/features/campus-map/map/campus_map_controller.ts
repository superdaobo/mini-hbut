import { loadTencentMap, toTencentLatLng } from '../../../utils/tencent_map_loader'
import { TOWERGO_CONFIG } from '../../../utils/towergo_api'
import type { CampusBuilding, CampusMapConfig, MapLatLng } from '../types'
import {
  buildCampusBuildingMarkerStyles,
  campusBuildingStyleId,
  campusUserLocationStyleId
} from './campus_map_markers'
import { CAMPUS_MAP_CONTAINER_CLASS, injectCampusMapStyles } from './map_style'

type TMapInstance = {
  Map: new (container: HTMLElement, options: Record<string, unknown>) => TMapMap
  LatLng: new (lat: number, lng: number) => unknown
  LatLngBounds: new (sw: unknown, ne: unknown) => unknown
  MultiMarker: new (options: Record<string, unknown>) => TMapLayer
  MultiPolyline: new (options: Record<string, unknown>) => TMapLayer
  MultiPolygon: new (options: Record<string, unknown>) => TMapLayer
  MarkerStyle: new (options: Record<string, unknown>) => unknown
  PolylineStyle: new (options: Record<string, unknown>) => unknown
  [key: string]: unknown
}

type TMapMap = {
  setCenter: (center: unknown) => void
  setZoom: (zoom: number) => void
  fitBounds: (bounds: unknown, options?: Record<string, unknown>) => void
  destroy?: () => void
}

type TMapLayer = {
  setGeometries?: (geometries: unknown[]) => void
  setStyles?: (styles: Record<string, unknown>) => void
  on?: (event: string, handler: (event: unknown) => void) => void
  setMap?: (map: TMapMap | null) => void
}

export type CampusMapMarkerClickHandler = (building: CampusBuilding) => void

export class CampusMapController {
  private map: TMapMap | null = null
  private TMap: TMapInstance | null = null
  private buildingLayer: TMapLayer | null = null
  private routeLayer: TMapLayer | null = null
  private userLayer: TMapLayer | null = null
  private buildings: CampusBuilding[] = []
  private onMarkerClick: CampusMapMarkerClickHandler | null = null
  private revision = 0

  async init(container: HTMLElement, config: CampusMapConfig) {
    this.destroy()
    const revision = this.revision
    if (!container.offsetWidth || !container.offsetHeight) {
      throw new Error('地图容器尺寸无效')
    }
    injectCampusMapStyles()
    container.classList.add(CAMPUS_MAP_CONTAINER_CLASS)

    const sdk = await loadTencentMap(TOWERGO_CONFIG.qqMapKey)
    // 页面可能在 SDK 返回前被关闭或刷新，旧请求不能复活已销毁的图层。
    if (revision !== this.revision) return
    this.TMap = sdk as TMapInstance
    const center = toTencentLatLng(this.TMap, config.center)
    this.map = new this.TMap.Map(container, {
      center,
      zoom: config.default_zoom,
      viewMode: '2D',
      baseMap: { type: 'vector' }
    })

    if (config.bounds) {
      const bounds = new this.TMap.LatLngBounds(
        toTencentLatLng(this.TMap, config.bounds.sw),
        toTencentLatLng(this.TMap, config.bounds.ne)
      )
      this.map.fitBounds(bounds, { padding: 48 })
    }
  }

  destroy() {
    this.revision += 1
    this.onMarkerClick = null
    this.buildingLayer?.setMap?.(null)
    this.routeLayer?.setMap?.(null)
    this.userLayer?.setMap?.(null)
    this.buildingLayer = null
    this.routeLayer = null
    this.userLayer = null
    this.map?.destroy?.()
    this.map = null
    this.TMap = null
  }

  setMarkerClickHandler(handler: CampusMapMarkerClickHandler | null) {
    this.onMarkerClick = handler
  }

  setBuildings(buildings: CampusBuilding[]) {
    this.buildings = buildings
    if (!this.map || !this.TMap) return

    // 腾讯 GL MultiMarker 必须带 styles + styleId，否则 pin 常不可见
    const styles = buildCampusBuildingMarkerStyles(this.TMap, buildings)
    const geometries = buildings
      .filter((building) => Number.isFinite(building.lat) && Number.isFinite(building.lng))
      .map((building) => ({
        id: building.id,
        styleId: campusBuildingStyleId(building),
        position: toTencentLatLng(this.TMap!, { lat: building.lat, lng: building.lng }),
        properties: { title: building.name, category: building.category }
      }))

    if (!this.buildingLayer) {
      this.buildingLayer = new this.TMap.MultiMarker({
        map: this.map,
        styles,
        geometries,
        zIndex: 120
      })
      this.buildingLayer.on?.('click', (event: unknown) => {
        const geometry =
          event && typeof event === 'object'
            ? (event as { geometry?: { id?: string } }).geometry
            : undefined
        const id = geometry?.id
        const target = this.buildings.find((item) => item.id === id)
        if (target) this.onMarkerClick?.(target)
      })
      return
    }
    this.buildingLayer.setStyles?.(styles)
    this.buildingLayer.setGeometries?.(geometries)
  }

  focusBuilding(building: CampusBuilding, zoom = 18) {
    if (!this.map || !this.TMap) return
    this.map.setCenter(toTencentLatLng(this.TMap, { lat: building.lat, lng: building.lng }))
    this.map.setZoom(zoom)
  }

  clearUserLocation() {
    this.userLayer?.setGeometries?.([])
  }

  setUserLocation(point: MapLatLng, center = false) {
    if (!this.map || !this.TMap) return
    if (center) this.map.setCenter(toTencentLatLng(this.TMap, point))
    const styles = buildCampusBuildingMarkerStyles(this.TMap, [])
    const geometry = {
      id: 'user-location',
      styleId: campusUserLocationStyleId(),
      position: toTencentLatLng(this.TMap, point),
      properties: { title: '我的位置' }
    }
    if (!this.userLayer) {
      this.userLayer = new this.TMap.MultiMarker({
        map: this.map,
        styles,
        geometries: [geometry],
        zIndex: 40
      })
      return
    }
    this.userLayer.setStyles?.(styles)
    this.userLayer.setGeometries?.([geometry])
  }

  setRoutePolyline(points: MapLatLng[]) {
    if (!this.map || !this.TMap) return
    if (!points.length) {
      this.routeLayer?.setGeometries?.([])
      return
    }
    const paths = points.map((point) => toTencentLatLng(this.TMap!, point))
    const geometry = { id: 'walking-route', styleId: 'route', paths }
    const styles = {
      route: {
        color: '#6366f1',
        width: 6,
        borderColor: '#ffffff',
        borderWidth: 2,
        lineCap: 'round'
      }
    }
    if (!this.routeLayer) {
      this.routeLayer = new this.TMap.MultiPolyline({
        map: this.map,
        geometries: [geometry],
        styles
      })
      return
    }
    this.routeLayer.setStyles?.(styles)
    this.routeLayer.setGeometries?.([geometry])
  }

  clearRoute() {
    this.routeLayer?.setGeometries?.([])
  }
}
