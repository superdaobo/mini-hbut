import { computed, ref, shallowRef, watch, type Ref } from 'vue'

type Point = { x: number; y: number }
type View = Point & { scale: number }
type Dimensions = { width: number; height: number; imageWidth: number; imageHeight: number }

const center = { x: 0, y: 0 }
const initialView = { ...center, scale: 1 }
const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(value, limit))

/** 焦点相对视口中心。某一轴未铺满时保持居中，铺满后最多拖到实际图边。 */
export function transformPhotoMap(
  view: View, size: Dimensions, targetScale: number, from: Point = center, to: Point = from
): View {
  const scale = Math.min(6, Math.max(1, targetScale))
  const ratio = scale / view.scale
  return {
    scale,
    x: clamp(to.x - (from.x - view.x) * ratio, Math.max(0, (size.imageWidth * scale - size.width) / 2)),
    y: clamp(to.y - (from.y - view.y) * ratio, Math.max(0, (size.imageHeight * scale - size.height) / 2))
  }
}

export function usePhotoMapViewport(
  viewportRef: Readonly<Ref<HTMLElement | null>>,
  imageRef: Readonly<Ref<HTMLImageElement | null>>
) {
  const view = shallowRef(initialView)
  const animateZoom = ref(false)
  const zoomText = computed(() => `${Math.round(view.value.scale * 100)}%`)
  const imageTransform = computed(() => {
    const { x, y, scale } = view.value
    return `translate(-50%, -50%) translate3d(${x}px, ${y}px, 0) scale(${scale})`
  })

  let size: Dimensions = { width: 0, height: 0, imageWidth: 0, imageHeight: 0 }
  let origin = center
  const pointers = new Map<number, Point>()
  let frame: number | undefined
  let wheelView: View | undefined

  const sample = () => {
    const [a, b] = pointers.values()
    if (!b) return { focus: a ?? center, distance: 0 }
    return {
      focus: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      distance: Math.hypot(a.x - b.x, a.y - b.y)
    }
  }
  let previous = sample()

  // 同一帧内两根手指可能各发多次 move，只对最终的中点和距离计算一次变换。
  const draw = () => {
    frame = undefined
    if (wheelView) {
      view.value = wheelView
      wheelView = undefined
      return
    }
    const next = sample()
    const ratio = previous.distance && next.distance ? next.distance / previous.distance : 1
    view.value = transformPhotoMap(view.value, size, view.value.scale * ratio, previous.focus, next.focus)
    previous = next
  }
  const scheduleDraw = () => {
    if (frame === undefined) frame = requestAnimationFrame(draw)
  }
  const finishFrame = () => {
    if (frame === undefined) return
    cancelAnimationFrame(frame)
    draw()
  }

  const resetView = () => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
    wheelView = undefined
    pointers.clear()
    animateZoom.value = true
    view.value = initialView
  }

  const measure = () => {
    const viewport = viewportRef.value
    const image = imageRef.value
    if (!viewport || !image) return
    const rect = viewport.getBoundingClientRect()
    origin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    // 读未缩放的 CSS 布局尺寸，保留小数像素。手势移动时不再触发布局读取。
    const style = getComputedStyle(image)
    size = {
      width: rect.width, height: rect.height,
      imageWidth: parseFloat(style.width) || 0, imageHeight: parseFloat(style.height) || 0
    }
    animateZoom.value = false
    finishFrame()
    view.value = transformPhotoMap(view.value, size, view.value.scale)
  }

  watch([viewportRef, imageRef], ([viewport, image], _, cleanup) => {
    if (!viewport || !image) return
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(viewport)
    observer?.observe(image)
    if (!observer) window.addEventListener('resize', measure)
    cleanup(() => {
      observer?.disconnect()
      if (!observer) window.removeEventListener('resize', measure)
      resetView()
    })
  }, { flush: 'post' })

  const zoomBy = (delta: number) => {
    finishFrame()
    animateZoom.value = true
    view.value = transformPhotoMap(view.value, size, view.value.scale + delta)
  }

  const point = (event: MouseEvent) => ({ x: event.clientX - origin.x, y: event.clientY - origin.y })
  const onWheel = (event: WheelEvent) => {
    if (pointers.size || !event.deltaY) return
    animateZoom.value = false
    const current = wheelView ?? view.value
    wheelView = transformPhotoMap(current, size, current.scale - Math.sign(event.deltaY) * 0.2, point(event))
    scheduleDraw()
  }

  const onPointerDown = (event: PointerEvent) => {
    if (pointers.size >= 2 || event.button !== 0) return
    finishFrame()
    animateZoom.value = false
    viewportRef.value?.setPointerCapture(event.pointerId)
    pointers.set(event.pointerId, point(event))
    previous = sample()
  }
  const onPointerMove = (event: PointerEvent) => {
    if (!pointers.has(event.pointerId)) return
    pointers.set(event.pointerId, point(event))
    scheduleDraw()
  }
  const onPointerUp = (event: PointerEvent) => {
    if (!pointers.has(event.pointerId)) return
    finishFrame()
    pointers.delete(event.pointerId)
    previous = sample()
  }

  return {
    animateZoom, imageTransform, zoomText, measure, resetView, zoomBy,
    onWheel, onPointerDown, onPointerMove, onPointerUp
  }
}
