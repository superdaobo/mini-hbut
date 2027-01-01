import { nextTick, onDeactivated, onScopeDispose, useTemplateRef, type Ref } from 'vue'
import { useLiquidGlassState, useUiSettings } from '../../utils/ui_settings'
import { sample, smooth } from '../appearance/glass/springMotion'

function agendaAnchor(root: HTMLElement) {
  if (!root.closest('[data-home-layout="glance"]')) return
  const row = root.querySelector<HTMLElement>('.agenda-moment, [data-agenda-current]')
  if (!row) return
  const title = row.querySelector<HTMLElement>('.moment-title, .row-info strong')
  const time = row.querySelector<HTMLElement>('.moment-time strong, .row-time span')
  if (!time || !title) return
  const fields = [time, title].map(node => {
    const rect = node.getBoundingClientRect()
    const { fontSize, color } = getComputedStyle(node)
    return { node, rect, size: parseFloat(fontSize), color }
  })
  // A wrapped title cannot turn into a single line without reflowing.
  if (fields.some(f => !f.rect.width || f.rect.height > f.size * 1.65)) return
  return { row, fields }
}

type Anchor = NonNullable<ReturnType<typeof agendaAnchor>>

function connectCourse(before: Anchor, after: Anchor, expanding: boolean, duration: number, running: Animation[]) {
  // Keep the same time and title in sight. Shrink the large time first so
  // the name can move beside it without crossing the numerals. Reverse
  // that order when restoring the larger heading.
  after.fields.forEach(({ node, rect, size, color }, index) => {
    const from = before.fields[index]
    const dx = from.rect.left - rect.left
    const dy = from.rect.top - rect.top + (from.rect.height - rect.height) / 2
    const frames = sample(.45, t => {
      const progress = t / .45
      const move = smooth(progress)
      const shrink = index ? move : expanding ? smooth(progress / .72) : smooth((progress - .28) / .72)
      const x = dx * (1 - move)
      const travel = index ? move : expanding ? smooth((progress - .28) / .72) : smooth(progress / .72)
      const y = dy * (1 - travel)
      const scale = 1 + (from.size / size - 1) * (1 - shrink)
      return {
        transformOrigin: 'left center',
        transform: 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')'
      }
    })
    running.push(node.animate(frames, { duration }))
    running.push(node.animate([{ color: from.color }, { color }], { duration }))
  })
  const supporting = after.row.closest('.agenda-hero') ?? after.row
  const others = supporting.querySelectorAll('.agenda-previous, .moment-place, .moment-phase, .moment-end, .moment-track, .agenda-gap, .row-time small, .row-info > small, .row-state, :scope > i')
  others.forEach(el => running.push(el.animate([{ opacity: 0 }, { opacity: 1 }],
    { duration: duration * .7, delay: duration * .32, fill: 'backwards' })))
}

// Only animate an explicit disclosure. Data refreshes and midnight rollover
// must not move focus, animate stale rows or keep a measured height.
export function useAgendaDisclosure(expanded: Ref<boolean>) {
  const region = useTemplateRef<HTMLElement>('agenda')
  const settings = useUiSettings()
  const liquid = useLiquidGlassState()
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
    const glass = liquid.controls
    const motion = current && typeof root.animate === 'function' && !document.hidden && settings.motionScale && settings.visualEffects !== 'reduced' &&
      !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const before = motion && glass && !running.length ? agendaAnchor(root) : undefined
    const focused = root.querySelector('.agenda-link[aria-expanded]') === document.activeElement
    reset()
    const id = sequence
    expanded.value = next
    await nextTick()
    if (id !== sequence || !root.isConnected || expanded.value !== next) return
    if (focused) root.querySelector<HTMLElement>('.agenda-link[aria-expanded]')?.focus({ preventScroll: true })

    if (!motion) return
    const target = root.getBoundingClientRect().height
    // GlassAccordion's pill morph holds the first edge, then makes room
    // for its answer. This panel can shrink when today's list replaces a
    // large course. Let its height change independently from the text.
    const scale = settings.motionScale
    const duration = (glass ? 450 : next ? 325 : 285) * scale
    const easing = glass ? 'cubic-bezier(.645,.045,.355,1)' : 'cubic-bezier(.22,.8,.24,1)'
    const after = before && agendaAnchor(root)
    const linked = after && before && Math.abs(before.fields[0].rect.top - after.fields[0].rect.top) < 155
    if (linked) connectCourse(before, after, next, duration, running)
    if (Math.abs(target - current) > 1) {
      running.push(root.animate([
        { height: current + 'px', overflow: 'hidden' },
        { height: target + 'px', overflow: 'hidden' }
      ], { duration, easing }))
    }
    const items = root.querySelectorAll<HTMLElement>('.agenda-hero, .agenda-row, .agenda-foot')
    items.forEach((el, index) => {
      if (linked && el.contains(after.row)) return
      const step = Math.min(index, 4)
      // Reveal neighbouring rows only after the shared time has cleared
      // their line. Also let a growing footer reach its full height first.
      const wait = linked ? 330 + 20 * step : 14 + 36 * step
      const delay = glass ? (step ? wait * scale : 0) : step * duration * .075
      const offset = glass ? (next ? 16 : -12) : (next ? 15 : -10)
      running.push(el.animate([
        { opacity: glass && !step ? .26 : 0, transform: 'translateY(' + offset + 'px)' },
        { opacity: 1, transform: 'translateY(0)' }
      ], {
        duration: glass ? (step && !linked ? 400 : 300) * scale : duration * .78,
        easing: glass ? 'ease-out' : easing, delay, fill: 'backwards'
      }))
    })
    await Promise.allSettled(running.map(animation => animation.finished))
    if (sequence === id) running = []
  }
}
