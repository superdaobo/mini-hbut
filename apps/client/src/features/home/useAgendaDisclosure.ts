import { nextTick, onDeactivated, onScopeDispose, useTemplateRef, type Ref } from 'vue'
import { useUiSettings } from '../../utils/ui_settings'

// Only animate an explicit disclosure. Data refreshes and midnight rollover
// must not move focus, animate stale rows or keep a measured height.
export function useAgendaDisclosure(expanded: Ref<boolean>) {
  const region = useTemplateRef<HTMLElement>('agenda')
  const settings = useUiSettings()
  let running: Animation[] = []
  let sequence = 0
  function reset() {
    sequence++
    running.forEach(animation => animation.cancel())
    running = []
  }
  onDeactivated(reset)
  onScopeDispose(reset)

  return async (next: boolean) => {
    const root = region.value
    if (!root || expanded.value === next) return
    const current = root.getBoundingClientRect().height
    const focused = root.querySelector('.agenda-link[aria-expanded]') === document.activeElement
    reset()
    const id = sequence
    expanded.value = next
    await nextTick()
    if (id !== sequence || !root.isConnected || expanded.value !== next) return
    if (focused) root.querySelector<HTMLElement>('.agenda-link[aria-expanded]')?.focus({ preventScroll: true })

    if (!current || !root.animate || document.hidden || !settings.motionScale ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const target = root.getBoundingClientRect().height
    const duration = (next ? 325 : 285) * settings.motionScale
    const easing = 'cubic-bezier(.22,.8,.24,1)'
    if (Math.abs(target - current) > 1) {
      running.push(root.animate([
        { height: current + 'px', overflow: 'hidden' },
        { height: target + 'px', overflow: 'hidden' }
      ], { duration, easing }))
    }
    const items = root.querySelectorAll<HTMLElement>('.agenda-hero, .agenda-row, .agenda-foot')
    items.forEach((el, index) => {
      const delay = Math.min(index, 4) * duration * .075
      running.push(el.animate([
        { opacity: 0, transform: 'translateY(' + (next ? 15 : -10) + 'px)' },
        { opacity: 1, transform: 'translateY(0)' }
      ], { duration: duration * .78, delay, easing, fill: 'backwards' }))
    })
    await Promise.allSettled(running.map(animation => animation.finished))
    if (sequence === id) running = []
  }
}
