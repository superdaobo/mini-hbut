import { nextTick, onScopeDispose, ref, watch, type Ref } from 'vue'

const travel = 22
const flick = { window: 80, speed: .11 }
type Point = { x: number, time: number }

export function useSwitchGesture(
  input: Readonly<Ref<HTMLInputElement | null>>,
  props: { readonly checked: boolean; readonly disabled?: boolean },
  onChange: (checked: boolean) => void
) {
  const position = ref<number | null>(null)
  let press: { id: number, x: number, y: number, dragging: boolean, trail: Point[] } | null = null
  let suppressClick = false

  function pressStart(event: PointerEvent) {
    if (props.disabled || press || !event.isPrimary || event.button !== 0) return
    suppressClick = false
    // 旧版 WebView 无法捕获触点时，仍保留原生点击与键盘操作。
    if (!input.value?.setPointerCapture) return
    try { input.value.setPointerCapture(event.pointerId) } catch { return }
    press = {
      id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false,
      trail: [{ x: event.clientX, time: event.timeStamp }]
    }
    position.value = Number(props.checked)
    window.addEventListener('blur', cancel)
  }

  function move(event: PointerEvent) {
    if (!press || event.pointerId !== press.id) return
    const dx = event.clientX - press.x
    const dy = event.clientY - press.y
    // 纵向手势继续交给列表滚动，横向拖动按滑块实际行程跟手。
    if (!press.dragging && Math.abs(dy) > Math.max(4, Math.abs(dx))) return cancel()
    if (Math.abs(dy) > 40) return cancel()
    const trail = press.trail
    trail.push({ x: event.clientX, time: event.timeStamp })
    while (trail.length > 2 && event.timeStamp - trail[0].time > flick.window) trail.shift()
    if (Math.abs(dx) > 4) press.dragging = true
    if (press.dragging) position.value = Math.max(0, Math.min(1, Number(props.checked) + dx / travel))
  }

  function reset() {
    const id = press?.id
    press = null
    position.value = null
    window.removeEventListener('blur', cancel)
    if (id != null && input.value?.hasPointerCapture(id)) input.value.releasePointerCapture(id)
  }

  function cancel() {
    if (!press) return
    suppressClick = true
    reset()
  }

  function loseContact(event: PointerEvent) {
    if (press?.id === event.pointerId) cancel()
  }

  function release(event: PointerEvent) {
    if (!press || event.pointerId !== press.id) return
    move(event)
    if (!press) return
    const first = press.trail[0]
    const elapsed = event.timeStamp - first.time
    const speed = elapsed > 0 && elapsed <= flick.window * 2 ? (event.clientX - first.x) / elapsed : 0
    const next = Math.abs(speed) >= flick.speed ? speed > 0 : (position.value ?? 0) >= 0.5
    suppressClick = press.dragging
    reset()
    if (suppressClick && next !== props.checked) onChange(next)
  }

  function syncInput() {
    // 受控值由上层保存结果决定，撤销浏览器在 click 派发前执行的默认反转。
    nextTick(() => { if (input.value) input.value.checked = props.checked })
  }

  function click(event: MouseEvent) {
    if (suppressClick && event.detail > 0) {
      event.preventDefault()
      syncInput()
    }
    suppressClick = false
  }

  function change() {
    if (input.value && !props.disabled) onChange(input.value.checked)
    syncInput()
  }

  function keydown(event: KeyboardEvent) {
    if (press && event.key === 'Escape') {
      event.preventDefault()
      cancel()
    } else if (event.key === 'Enter' && !event.repeat) {
      event.preventDefault()
      input.value?.click()
    }
  }

  watch(() => [props.disabled, props.checked], cancel)
  onScopeDispose(cancel)

  return {
    position, cancel,
    events: {
      pointerdown: pressStart, pointermove: move, pointerup: release,
      pointercancel: loseContact, lostpointercapture: loseContact,
      click, change, keydown
    }
  }
}
