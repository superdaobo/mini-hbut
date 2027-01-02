import { glassBox, sample, smooth, springAt, unit } from './springMotion'

// Match GlassPopup's stretch, visible pull and stagger when its two shader
// programs aren't warm, and on devices that render only native backdrops.
export const stretchMs = 720
export const rewind = 26 / 11

export function pickerFrame(t: number, end = false) {
  const open = end ? 1 : springAt(t, 11)
  const bridge = 1 - springAt(t - .048, 5.6)
  const pull = bridge * smooth(open / .6)
  const part = smooth((t - .19) / .13)
  const kick = end ? 0 : Math.sin(unit((t - .25) / .32) * Math.PI) * Math.exp(-Math.max(0, t - .32) * 8)
  return {
    open, neck: (1 - part) * smooth(t / .08),
    sag: (1 - part) * pull * 6 - kick * 1.1,
    near: (1 - smooth(open / .55)) * .38 + (1 - part) * .62,
    squeeze: (1 - part) * pull - kick * .6,
    kick
  }
}

export function stretchPicker(
  el: Element, panel: HTMLElement, button: HTMLElement,
  shape: { dx: number, dy: number, insets: number[], radius: number },
  options: KeyframeAnimationOptions, animations: Animation[]
) {
  const { dx, dy, insets: [top, right, bottom, left], radius } = shape
  const { width, height } = panel.getBoundingClientRect()
  const direction = el.hasAttribute('data-picker-up') ? -1 : 1
  const frames = sample(stretchMs / 1000, pickerFrame)
  const corner = parseFloat(getComputedStyle(panel).borderTopLeftRadius) || 24
  animations.push(button.animate(frames.map(({ sag, squeeze }) => ({
    transform: 'translateY(' + direction * sag + 'px) scale(' + (1 - .034 * squeeze) + ',' + (1 + .046 * squeeze) + ')'
  })), options))

  // The far edge travels freely. Hold the near edge against the trigger
  // until the bridge narrows, then let it spring into place.
  animations.push(panel.animate(frames.map(({ open, near, kick, neck }) => {
    const start = dy * near + direction * kick * 3
    const end = (dy + top - bottom) * (1 - open)
    const w = width - (left + right) * (1 - open)
    const h = height + direction * (end - start)
    const x = (dx + (left - right) / 2) * (1 - open)
    const round = radius + (corner - radius) * smooth(open / .38) + neck * corner * .8
    return {
      ...glassBox(width, height, x, (start + end) / 2, w, h, round),
      opacity: smooth(open / .055)
    }
  }), options))

  const bridge = el.querySelector('.ios26-select-neck')
  if (bridge) animations.push(bridge.animate(frames.map(({ neck }) => ({
    transform: 'scaleX(' + neck + ')', opacity: smooth(neck * 3)
  })), options))

  // Leave even the last item time to settle, including a scrollable list.
  const rows = panel.querySelectorAll('.ios26-select-item')
  const delay = 305
  const fade = 220
  const stagger = Math.min(60, (stretchMs - delay - fade) / Math.max(1, rows.length - 1))
  rows.forEach((row, index) => {
    const at = (delay + index * stagger) / stretchMs
    animations.push(row.animate([
      { opacity: 0, transform: 'translateY(6px)' },
      { opacity: 0, transform: 'translateY(6px)', offset: at, easing: 'ease-out' },
      { opacity: 1, transform: 'translateY(0)', offset: Math.min(1, at + fade / stretchMs) },
      { opacity: 1, transform: 'translateY(0)' }
    ], options))
  })
}
