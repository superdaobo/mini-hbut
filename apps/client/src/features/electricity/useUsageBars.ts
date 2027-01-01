import { ref, watch, type ComputedRef } from 'vue'

/** Tap or scrub a visible week. Longer histories keep native horizontal scrolling. */
export function useUsageBars(points: ComputedRef<readonly unknown[]>) {
  const selected = ref(-1)
  const chart = ref<HTMLElement | null>(null)
  let press: { id: number; x: number; y: number; left: number; width: number; moved: boolean } | null = null

  function start(event: PointerEvent) {
    const el = chart.value
    if (!event.isPrimary || event.button !== 0 || !el?.classList.contains('ibar-week') || !el.setPointerCapture) return
    const { left, width } = el.getBoundingClientRect()
    if (width <= 0 || el.scrollWidth > el.clientWidth + 1) return
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, left, width, moved: false }
  }

  function move(event: PointerEvent) {
    const el = chart.value
    if (!el || press?.id !== event.pointerId) return
    if (event.pointerType === 'mouse' && !event.buttons) return end(event)
    if (!press.moved) {
      const dx = Math.abs(event.clientX - press.x)
      if (Math.abs(event.clientY - press.y) > Math.max(4, dx)) return end(event)
      if (dx < 4) return
      // Capturing on the list *after* horizontal intent preserves normal
      // button clicks, without a click on the first bar after a drag.
      try { el.setPointerCapture(event.pointerId) } catch { return end(event) }
      press.moved = true
    }
    const count = points.value.length
    const index = Math.floor((event.clientX - press.left) / press.width * count)
    selected.value = Math.min(count - 1, Math.max(0, index))
  }

  function end(event: PointerEvent) {
    // Moving capture from the touch's original button to the list also
    // bubbles a lostpointercapture from that button, before the next move.
    if (event.type === 'lostpointercapture' && event.target !== chart.value) return
    if (press?.id === event.pointerId) press = null
  }

  function navigate(event: KeyboardEvent, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const last = points.value.length - 1
    switch (event.key) {
      case 'ArrowRight': selected.value = Math.min(last, index + 1); break
      case 'ArrowLeft': selected.value = Math.max(0, index - 1); break
      case 'Home': selected.value = 0; break
      case 'End': selected.value = last; break
      default: return
    }
    event.preventDefault()
    const bar = chart.value?.querySelectorAll<HTMLButtonElement>('[role="option"]')[selected.value]
    bar?.focus({ preventScroll: true })
    bar?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  watch(points, () => {
    selected.value = -1
    press = null
  }, { flush: 'sync' })
  watch(points, () => {
    // #737 Scroll new monthly histories to their most recent reading.
    if (chart.value) chart.value.scrollLeft = chart.value.scrollWidth
  }, { flush: 'post' })

  return { chart, selected, start, move, end, navigate }
}
