// The upstream tracks listen for pointercancel. A window losing focus or an
// Escape on a desktop WebView need not dispatch that event. Cancel only the
// pointer that actually started on this track, never a later keyboard click.
type Gesture = { move: (event: PointerEvent) => void, finish: (end?: PointerEvent) => boolean }
type Begin = (start: PointerEvent, bounds: DOMRect) => Gesture | void
export function trackGesture(host: HTMLElement, begin?: Begin) {
  let gesture: Gesture | undefined
  let pointer: PointerEvent | null = null
  let cancelled = false
  let bounds: DOMRect
  const move = (event: PointerEvent) => {
    if (event.pointerId === pointer?.pointerId) gesture?.move(event)
  }
  const finish = (end?: PointerEvent) => {
    pointer = null
    window.removeEventListener('pointermove', move, true)
    window.removeEventListener('pointerup', release, true)
    window.removeEventListener('pointercancel', release, true)
    window.removeEventListener('keydown', key, true)
    window.removeEventListener('blur', cancel)
    document.removeEventListener('visibilitychange', visibility)
    const active = gesture
    gesture = undefined
    if (active?.finish(end)) cancelled = true
  }
  const cancel = () => {
    if (!pointer) return
    const { pointerId, pointerType } = pointer
    cancelled = true
    finish()
    host.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId, pointerType, isPrimary: true }))
  }
  const visibility = () => { if (document.hidden) cancel() }
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault()
      cancel()
    }
  }
  const release = (event: PointerEvent) => {
    if (pointer?.pointerId !== event.pointerId) return
    if (event.type === 'pointerup' &&
        (event.clientY < bounds.top - 22 || event.clientY > bounds.bottom + 22)) {
      cancel()
      return
    }
    if (event.type === 'pointercancel') cancelled = true
    finish(event.type === 'pointerup' ? event : undefined)
  }
  const down = (event: PointerEvent) => {
    if (event.button !== 0 || !event.isPrimary || pointer) return
    pointer = event
    bounds = host.getBoundingClientRect()
    cancelled = false
    gesture = begin?.(event, bounds) || undefined
    if (gesture) window.addEventListener('pointermove', move, { capture: true, passive: true })
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', release, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', visibility)
  }
  const ignoreClick = (event: MouseEvent) => {
    if (!cancelled || !event.isTrusted || event.detail === 0) return
    cancelled = false
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  host.addEventListener('pointerdown', down, true)
  host.addEventListener('click', ignoreClick, true)
  return () => {
    finish()
    host.removeEventListener('pointerdown', down, true)
    host.removeEventListener('click', ignoreClick, true)
  }
}
