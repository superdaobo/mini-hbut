import { watch, type Ref } from 'vue'

/**
 * A keyboard can cover a fixed overlay without resizing the layout viewport.
 * Keep the backdrop full-screen and expose the visible limits to the dialog
 * only while its element exists. Never chase the user's pinch zoom.
 */
export function useVisualViewportInsets(target: Ref<HTMLElement | null>) {
  watch(target, (node, _old, cleanup) => {
    if (!node || typeof window === 'undefined') return
    const viewport = window.visualViewport
    if (!viewport) return
    let frame = 0
    const update = () => {
      frame = 0
      const height = document.documentElement.clientHeight || window.innerHeight
      const visible = viewport.height
      const follow = visible > 0 && visible <= height && Math.abs(viewport.scale - 1) < .01
      const top = follow ? Math.max(0, Math.round(viewport.offsetTop)) : 0
      const bottom = follow ? Math.max(0, Math.round(height - visible) - top) : 0
      node.style.setProperty('--viewport-inset-top', top + 'px')
      node.style.setProperty('--viewport-inset-bottom', bottom + 'px')
    }
    const queue = () => {
      if (!frame) frame = window.requestAnimationFrame(update)
    }
    update()
    viewport.addEventListener('resize', queue)
    viewport.addEventListener('scroll', queue)
    window.addEventListener('resize', queue)
    cleanup(() => {
      viewport.removeEventListener('resize', queue)
      viewport.removeEventListener('scroll', queue)
      window.removeEventListener('resize', queue)
      if (frame) window.cancelAnimationFrame(frame)
      node.style.removeProperty('--viewport-inset-top')
      node.style.removeProperty('--viewport-inset-bottom')
    })
  }, { flush: 'post', immediate: true })
}
