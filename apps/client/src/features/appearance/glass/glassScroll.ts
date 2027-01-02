import { isAndroidLike } from '../../../platform/runtime'

export const snapshotDelay = 96

// The native scroll layer and the glass gesture still run at display rate.
// Only defer invalidating the kit's cached DOM picture, never the DOM event.
export function observeGlassScroll(host: HTMLElement, repaint: (event: Event) => void) {
  let pending: Event | undefined
  let timer = 0
  const flush = () => {
    clearTimeout(timer)
    const event = pending
    pending = undefined
    if (event && host.isConnected && !document.hidden) repaint(event)
  }
  const scroll = (event: Event) => {
    const box = event.target
    if (box instanceof Element && box.matches('.app-shell, .schedule-view .grid-body')) {
      // The fixed dock has its own forwarding path in observeDockScene.
      if (host.closest('.kit-dock')) return
      clearTimeout(timer)
      pending = event
      timer = window.setTimeout(flush, snapshotDelay)
    } else repaint(event)
  }

  const android = isAndroidLike()
  const listener = android ? scroll : repaint
  window.addEventListener('scroll', listener, { passive: true, capture: true })
  if (android) host.addEventListener('pointerdown', flush, { capture: true, passive: true })
  return () => {
    clearTimeout(timer)
    window.removeEventListener('scroll', listener, true)
    if (android) host.removeEventListener('pointerdown', flush, true)
  }
}
