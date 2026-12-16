import { effectScope, nextTick, shallowRef } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { transformPhotoMap, usePhotoMapViewport } from './usePhotoMapViewport'

const landscape = { width: 360, height: 600, imageWidth: 360, imageHeight: 240 }
const portrait = { width: 360, height: 600, imageWidth: 300, imageHeight: 600 }
const center = { x: 0, y: 0 }
const start = { ...center, scale: 1 }

describe('照片地图边界与焦点', () => {
  it('横图缩放到两倍仍不足一屏高，不能拖离垂直中心', () => {
    const moved = transformPhotoMap(start, landscape, 2, center, { x: -900, y: 900 })
    expect(moved).toEqual({ x: -180, y: 0, scale: 2 })
  })

  it('竖图上下左右均止于真实图边，旋转后按新尺寸重新限制', () => {
    const top = transformPhotoMap(start, portrait, 3, center, { x: 9999, y: 9999 })
    expect(top).toEqual({ x: 270, y: 600, scale: 3 })
    const bottom = transformPhotoMap(top, portrait, 3, center, { x: -9999, y: -9999 })
    expect(bottom).toEqual({ x: -270, y: -600, scale: 3 })
    const rotated = { width: 600, height: 360, imageWidth: 180, imageHeight: 360 }
    const resized = transformPhotoMap(bottom, rotated, 3)
    expect(resized.x).toBeCloseTo(0)
    expect(resized.y).toBe(-360)
  })

  it('焦点下的图像位置不随缩放漂移，中点移动会一起平移', () => {
    const from = { x: -35, y: 70 }
    const to = { x: -15, y: 90 }
    const zoomed = transformPhotoMap(start, portrait, 2, from)
    expect(zoomed).toEqual({ scale: 2, x: 35, y: -70 })
    expect(transformPhotoMap(zoomed, portrait, 3, from, to)).toEqual({ scale: 3, x: 90, y: -120 })
  })

  it('缩放限制在 1–6 倍，缩回原图时复位', () => {
    const max = transformPhotoMap(start, portrait, 12, { x: -40, y: -20 })
    expect(max.scale).toBe(6)
    expect(transformPhotoMap(max, portrait, 0.2)).toEqual(start)
  })
})

describe('照片地图手势', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('每帧合并多次捏合，抬起一指可接着平移，关闭时取消未绘制的帧', async () => {
    const schedule = vi.fn(() => 1)
    const cancel = vi.fn()
    vi.stubGlobal('requestAnimationFrame', schedule)
    vi.stubGlobal('cancelAnimationFrame', cancel)
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    const style = vi.fn(() => ({ width: '300px', height: '600px' }))
    vi.stubGlobal('getComputedStyle', style)
    const scope = effectScope()
    const viewport = shallowRef<HTMLElement | null>(null)
    const image = shallowRef<HTMLImageElement | null>(null)
    const map = scope.run(() => usePhotoMapViewport(viewport, image))!
    viewport.value = {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 360, height: 600 }),
      setPointerCapture: vi.fn()
    } as unknown as HTMLElement
    image.value = {} as HTMLImageElement
    await nextTick()
    const pointer = (pointerId: number, clientX: number, clientY = 300) =>
      ({ button: 0, pointerId, clientX, clientY }) as PointerEvent
    map.onPointerDown(pointer(1, 130))
    map.onPointerDown(pointer(2, 230))
    map.onPointerDown(pointer(3, 320))
    map.onPointerMove(pointer(1, 100))
    map.onPointerMove(pointer(1, 80))
    map.onPointerMove(pointer(2, 280))
    expect(schedule).toHaveBeenCalledTimes(1)
    expect(map.zoomText.value).toBe('100%')
    map.onPointerUp(pointer(2, 280))
    expect(map.zoomText.value).toBe('200%')
    map.onPointerMove(pointer(1, 100, 330))
    map.onPointerUp(pointer(1, 100, 330))
    expect(map.imageTransform.value).toContain('translate3d(20px, 30px, 0)')
    expect(style).toHaveBeenCalledTimes(1)
    map.zoomBy(0.2)
    expect(map.animateZoom.value).toBe(true)
    map.onWheel({ deltaY: -1, clientX: 200, clientY: 300 } as WheelEvent)
    expect(map.animateZoom.value).toBe(false)
    cancel.mockClear()
    scope.stop()
    expect(cancel).toHaveBeenCalledOnce()
    expect(map.zoomText.value).toBe('100%')
  })
})
