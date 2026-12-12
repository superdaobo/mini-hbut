import { onScopeDispose, ref } from 'vue'

type Drag = {
  pointerId: number
  button: HTMLButtonElement
  previous?: HTMLButtonElement | null
  x: number
  y: number
  left: number
  width: number
}

const threshold = 8

/** A tap remains a native button click. Only a deliberate horizontal move previews a different date. */
export function useAgendaScrub(count: () => number, choose: (index: number) => void) {
  const preview = ref<number>()
  let drag: Drag | undefined
  let ignoreClick = false

  function reset(focus?: HTMLButtonElement | null) {
    if (!drag) return
    const { button, pointerId } = drag
    drag = undefined
    preview.value = undefined
    window.removeEventListener('blur', cancel)
    window.removeEventListener('resize', cancel)
    window.removeEventListener('keydown', escape)
    document.removeEventListener('visibilitychange', cancel)
    if (button.hasPointerCapture?.(pointerId)) button.releasePointerCapture(pointerId)
    if (focus && button.parentElement?.contains(document.activeElement)) {
      focus.focus({ preventScroll: true })
    }
  }

  function cancel() {
    if (drag) ignoreClick = true
    reset(drag?.previous)
  }

  function escape(event: KeyboardEvent) {
    if (event.key === 'Escape') cancel()
  }

  function start(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || drag) return
    ignoreClick = false
    const button = event.currentTarget as HTMLButtonElement
    const rail = button.parentElement
    if (!rail || !button.setPointerCapture || count() < 2) return
    const { left, width } = rail.getBoundingClientRect()
    if (width <= 0) return
    try {
      // Capture on the button so native clicks still reach it without any synthetic tap.
      button.setPointerCapture(event.pointerId)
    } catch {
      return
    }
    drag = {
      button, pointerId: event.pointerId, x: event.clientX, y: event.clientY, left, width,
      previous: rail.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
    }
    window.addEventListener('blur', cancel)
    window.addEventListener('resize', cancel)
    window.addEventListener('keydown', escape)
    document.addEventListener('visibilitychange', cancel)
  }

  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return
    if (preview.value === undefined) {
      const dx = Math.abs(event.clientX - drag.x)
      const dy = Math.abs(event.clientY - drag.y)
      if (Math.max(dx, dy) < threshold) return
      if (dy >= dx) return cancel()
      ignoreClick = true
    }
    const size = count()
    if (!size) return cancel()
    const index = Math.floor((event.clientX - drag.left) / drag.width * size)
    preview.value = Math.max(0, Math.min(size - 1, index))
  }

  function end(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return
    if (event.type !== 'pointerup') return cancel()
    move(event)
    const index = preview.value
    reset(index === undefined ? undefined : drag?.button.parentElement?.querySelectorAll('button')[index])
    if (index !== undefined) choose(index)
  }

  function tap(event: MouseEvent, index: number) {
    // Some WebViews emit click on the starting button after pointerup.
    // Assistive-technology and keyboard activation always have detail 0.
    if (!ignoreClick || event.detail === 0) choose(index)
    ignoreClick = false
  }

  function navigate(event: KeyboardEvent, index: number) {
    if (event.altKey || event.metaKey || event.ctrlKey || drag) return
    const last = count() - 1
    let next: number
    switch (event.key) {
      case 'ArrowLeft': next = Math.max(0, index - 1); break
      case 'ArrowRight': next = Math.min(last, index + 1); break
      case 'Home': next = 0; break
      case 'End': next = last; break
      default: return
    }
    event.preventDefault()
    const button = event.currentTarget as HTMLButtonElement
    button.parentElement?.querySelectorAll('button')[next]?.focus({ preventScroll: true })
    choose(next)
  }

  onScopeDispose(cancel)
  return { preview, start, move, end, tap, navigate, cancel }
}
