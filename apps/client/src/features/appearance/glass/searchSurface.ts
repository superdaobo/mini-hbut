import { sample, smooth, springAt, unit } from './springMotion'

type Bounds = Pick<DOMRect, 'top' | 'bottom' | 'height'>

// 以触点为锚，向留白较多的一侧展开。单手模式始终让输入框靠近键盘。
export function searchOrigin(trigger: Bounds | null, height: number, pocket: boolean) {
  const visible = !!trigger && trigger.height > 0 && trigger.bottom > 0 && trigger.top < height
  const center = visible ? trigger.top + trigger.height / 2 : 0
  const up = pocket || center >= height / 2
  return { up, y: pocket ? height : center }
}

export const searchOpenMs = 760
export const searchCloseMs = 335

// GlassSearch's SEARCH springs. Contracting the result list is more heavily
// damped than growing it. Compress its long tail for a mobile keyboard.
export function searchProgress(progress: number, opening: boolean) {
  const [mass, stiffness, damping] = opening ? [7, 586, 132] : [4, 307, 132]
  const speed = Math.sqrt(stiffness / mass)
  const ratio = damping / (2 * Math.sqrt(stiffness * mass))
  const time = opening ? searchOpenMs / 1000 : 1.73
  return springAt(unit(progress) * time, speed, ratio) / springAt(time, speed, ratio)
}

// The face can reverse or retarget independently of the row. A new keystroke
// starts at the visible edge, even during the very first opening. Measuring
// only on content/viewport changes keeps the caret and optical texture still.
export function observeSearchSize(el: HTMLElement, button: HTMLElement | undefined, motionScale: number) {
  const sheet = el.querySelector<HTMLElement>('.home-search-sheet')
  const face = sheet?.querySelector<HTMLElement>('.home-search-optic')
  const body = sheet?.querySelector<HTMLElement>('.home-search-content')
  if (!sheet || !face || !body) return
  const grip = sheet.querySelector<HTMLElement>('.glass-sheet-grip')
  const trigger = button?.getBoundingClientRect()
  const { up, y } = searchOrigin(trigger ?? null, innerHeight, el.classList.contains('is-pocket'))
  el.dataset.searchEdge = up ? 'bottom' : 'top'
  el.style.setProperty('--search-anchor', y + 'px')
  if (!motionScale || !face.animate) return

  const pillHeight = trigger?.height || 48
  let height = sheet.offsetHeight
  let origin = pillHeight
  let target = height
  let running: Animation[] = []
  const current = () => {
    const phase = running[0]?.effect?.getComputedTiming().progress ?? 1
    return origin + (target - origin) * searchProgress(phase, target >= origin)
  }
  const stop = () => {
    running.forEach(a => a.cancel())
    running = []
  }
  const move = (from: number, to: number, duration: number) => {
    stop()
    origin = from
    target = to
    if (!height || !duration || Math.abs(to - from) < 1) return
    const samples = sample(duration / 1000, t => {
      const progress = searchProgress(t * 1000 / duration, to >= from)
      return from + (to - from) * progress
    })
    const timing: KeyframeAnimationOptions = { duration, fill: to === height ? 'none' : 'both', easing: 'linear' }
    try {
      running.push(face.animate(samples.map(value => {
        const ratio = value / height
        return {
          transform: 'scaleY(' + ratio + ')',
          borderRadius: '28px / ' + Math.min(height / 2, 28 / ratio) + 'px'
        }
      }), timing))
      // When an upward-facing field grows, bring the head of the list with
      // its moving top. Otherwise the last results appear before the first,
      // and the grabber floats outside the glass until the animation ends.
      if (up && grip) running.push(grip.animate(samples.map(value => ({
        transform: 'translateY(' + (height - value) + 'px)'
      })), timing))
      running.push(body.animate(samples.map(value => {
        const delta = Math.max(0, height - value) + 'px'
        return {
          transform: up ? 'translateY(' + delta + ')' : 'none',
          clipPath: 'inset(0 0 ' + delta + ' round 24px)'
        }
      }), timing))
    } catch {
      stop()
    }
  }
  move(pillHeight, height, searchOpenMs * motionScale)
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
    const next = sheet.offsetHeight
    if (!next || next === height || el.dataset.lgOpening === 'out') return
    const start = current()
    height = next
    move(start, next, (next > start ? searchOpenMs : searchCloseMs) * motionScale)
  })
  sizes?.observe(sheet)
  return {
    shut(duration: number) {
      sizes?.disconnect()
      move(current(), pillHeight, duration)
    },
    dispose() {
      sizes?.disconnect()
      stop()
    }
  }
}

// The field and the glass share an origin, never a scale. Keep text and
// composition at their natural size while the results unfold from the field.
export function openSearchFrames(
  el: Element, panel: HTMLElement, start: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  options: KeyframeAnimationOptions, animations: Animation[], released: string
) {
  const up = el.getAttribute('data-search-edge') === 'bottom'
  const row = panel.querySelector<HTMLElement>('.home-search-field')!
  const body = panel.querySelector<HTMLElement>('.home-search-content')!
  const shade = el.querySelector<HTMLElement>('.glass-sheet-shade')!
  const end = row.getBoundingClientRect()
  const dx = start.left + (start.width - end.width) / 2 - end.left
  const dy = start.top + (start.height - end.height) / 2 - end.top
  const returning = options.direction === 'reverse'
  const frames = sample(searchOpenMs / 1000, (t, last) => ({
    p: last ? 1 : springAt(t, 15, .83),
    body: smooth((t - .06) / .28), grip: smooth((t - (up ? .28 : .08)) / .2),
    cancel: last ? 1 : springAt(t, 17, .69)
  }))
  const translate = (f: number) => 'translate3d(' + dx * f + 'px,' + dy * f + 'px,0)'
  const shift = returning ? [{ transform: translate(1) }, { transform: released || translate(0) }]
    : frames.map(({ p }) => ({ transform: translate(1 - p) }))
  animations.push(panel.animate(shift, returning ? { ...options, easing: 'cubic-bezier(.66,0,.9,.56)' } : options))
  animations.push(body.animate(frames.map(f => ({ opacity: f.body })), options))
  const grip = panel.querySelector<HTMLElement>('.glass-sheet-grip')
  if (grip) animations.push(grip.animate(frames.map(f => ({ opacity: f.grip })), options))
  const dismiss = row.querySelector('.home-search-dismiss')
  if (dismiss) animations.push(dismiss.animate(frames.map(f => ({
    opacity: unit(f.cancel), transform: 'scale(' + (.48 + f.cancel * .52) + ')'
  })), options))
  animations.push(shade.animate([{ opacity: 0 }, { opacity: 1, offset: .55 }, { opacity: 1 }], options))
}
