import { rewind, stretchMs } from './pickerMotion'
import { searchCloseMs, searchOpenMs } from './searchSurface'
import { glassBox, sample, smooth, springAt, unit } from './springMotion'

// Match the motion to the interaction. Only a short, anchored choice list
// leaves room to see its trigger. Full editors need a stable reading position.
type Bounds = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
export function sheetAction(entry: string) {
  switch (entry) {
    case 'arrangement':
    case 'editor':
    case 'detail': return 'dialog'
    case 'choices':
    case 'arrangement-weeks': return 'select'
    case 'schedule-tools':
    case 'notification-settings': return 'drawer'
    case 'search': return 'search'
    default: return 'popover'
  }
}

export function pickerPosition(button: Bounds, count: number, grid: boolean, height: number, menuHeight = 0) {
  const gap = menuHeight ? 12 : 8
  const before = button.top - gap
  const after = height - button.top - button.height - gap
  // A value menu drops down first. Use the room above only if the list won't fit.
  const above = !grid && before > after && (!menuHeight || after < menuHeight + 12)
  const required = menuHeight ? Math.min(menuHeight + 12, 144) : 148 + count * 48
  // A measured value menu can scroll at its source. Keep the six-item
  // limit for form pickers, which also have a title, grip and cancel row.
  const compact = !grid && count > 0 && (menuHeight > 0 || count <= 6) && Math.max(before, after) >= required
  return {
    compact, above,
    top: compact ? button.top + button.height + gap : button.top,
    bottom: compact ? height - button.top + gap : height - button.top - button.height
  }
}

export function placePicker(el: HTMLElement, panel: HTMLElement, button: HTMLElement) {
  const bounds = button.getBoundingClientRect()
  const grid = !!panel.querySelector('.value-grid')
  const count = panel.querySelectorAll('.ios26-select-item').length
  const list = panel.querySelector<HTMLElement>('.ios26-select-list')
  const menuHeight = el.hasAttribute('data-value-menu') ? list?.scrollHeight : 0
  const { compact, above, top, bottom } = pickerPosition(bounds, count, grid, innerHeight, menuHeight)
  el.toggleAttribute('data-picker-up', above)
  el.toggleAttribute('data-picker-attached', compact)
  el.style.setProperty('--picker-bottom', bottom + 'px')
  el.style.setProperty('--picker-top', top + 'px')
  el.style.setProperty('--picker-right', innerWidth - bounds.right + 'px')
  el.style.setProperty('--picker-width', bounds.width + 'px')
}

type Action = ReturnType<typeof sheetAction>
type Motion = {
  options: KeyframeAnimationOptions
  animations: Animation[]
  released: string
  close: boolean
}

// Distinct timing for a popup, a tool palette and a centered dialog. Keep
// the close independent of the slower, more expressive way in.
const timings: Record<Action, readonly [number, number]> = {
  dialog: [600, 150],
  drawer: [680, 420],
  select: [560, 340],
  popover: [820, 430],
  search: [searchOpenMs, searchCloseMs]
}
export function sheetTiming(entry: string, attached: boolean) {
  return attached ? [stretchMs, stretchMs / rewind] as const : timings[sheetAction(entry)]
}

export function openDialog(panel: HTMLElement, { options, animations, released, close }: Motion) {
  // GlassDialog is already a pane. It rises in place, its source stays put.
  const frames = close ? [
    { transform: 'scale(.97)', opacity: 0 },
    { transform: released || 'scale(1)', opacity: 1 }
  ] : sample(.6, (t, end) => ({
    transform: 'scale(' + (.92 + .08 * (end ? 1 : springAt(t, 16, .6))) + ')',
    opacity: 1 - (1 - unit(t / .2)) ** 2
  }))
  animations.push(panel.animate(frames, close ? { ...options, easing: 'cubic-bezier(.68,0,.77,0)' } : options))
  const body = panel.querySelector('.glass-detail-body')
  if (body) animations.push(body.animate([
    { opacity: 0, transform: 'translateY(6px)' },
    { opacity: 1, transform: 'translateY(0)', offset: close ? .86 : .44 },
    { opacity: 1, transform: 'translateY(0)' }
  ], options))
}

// Popover: a slight weight on the control before it gives up its outline.
// The long side leads. The short side catches up and bounces, then the
// glass drops into place. Tall sheets extend from the trigger edge by edge.
export function surfaceFrame(action: Action, t: number, close: boolean, end: boolean) {
  const pop = action === 'popover'
  if (close || end) {
    // Clear the fixed text before the moving edges can pass underneath it.
    const progress = end ? 1 : pop ? springAt(t - .058, 18) : springAt(t - .08, 20)
    const p = close ? 1 - progress : 1
    const round = smooth((p - .10) / (pop ? .75 : .48))
    return { lead: p, cross: p, lift: 0, round, ink: close ? 1 - smooth(t / .08) : 1 }
  }
  if (pop) {
    const elapsed = t - .085
    const lead = springAt(elapsed, 30)
    const calm = springAt(elapsed, 12)
    return {
      lead, cross: springAt(elapsed, 16, .58),
      lift: lead * (1 - springAt(t - .2, 9)),
      round: smooth((calm - .24) / .35), ink: smooth((t - .275) / .19)
    }
  }
  const pace = springAt(t, Math.PI * 2 / .94, .82)
  return {
    // Let only the short edge flex. A second spring on the centre would
    // take the entire sheet past its destination and pull it back again.
    lead: springAt(t, 24), cross: springAt(t, 16, .83), lift: 0,
    round: smooth((pace - .10) / .25), ink: smooth((t - .25) / .18)
  }
}

export function openFromControl(
  entry: string, panel: HTMLElement, start: Bounds, sheet: Bounds, button: HTMLElement | null,
  { options, animations, released, close }: Motion
) {
  const action = sheetAction(entry)
  const pop = action === 'popover'
  const { width, height } = sheet
  const dx = start.left - sheet.left + (start.width - width) / 2
  const dy = start.top - sheet.top + (start.height - height) / 2
  const tall = height - start.height > width - start.width
  const corner = parseFloat(getComputedStyle(panel).borderTopLeftRadius) || 28
  const drop = Math.max(0, Math.min(60, sheet.top * .6, height * .1))
  const seconds = timings[action][close ? 1 : 0] / 1000
  const maxWidth = Math.max(width, innerWidth - 12)
  const maxHeight = Math.max(height, innerHeight - 12)
  const rim = panel.querySelector<HTMLElement>('.glass-moving-rim')
  const sequence = sample(seconds, (t, end) => {
    const frame = surfaceFrame(action, t, close, end)
    const alongX = tall ? frame.cross : frame.lead
    const alongY = tall ? frame.lead : frame.cross
    const w = Math.min(maxWidth, width + (start.width - width) * (1 - alongX))
    const h = Math.min(maxHeight, height + (start.height - height) * (1 - alongY))
    const r = corner + (Math.min(w, h) / 2 - corner) * (1 - frame.round)
    // Each centre coordinate must follow the same progress as its dimension.
    // Only the lightweight popover travels as a whole over its button.
    const x = dx * (1 - unit(pop ? frame.lead : alongX))
    const y = dy * (1 - unit(pop ? frame.lead : alongY)) - drop * frame.lift
    const box = glassBox(width, height, x, y, w, h, r)
    if (!rim && close && !t && released) box.transform = released
    return { t, box, ink: frame.ink, y }
  })
  if (close) sequence.reverse()
  const under = button && pop && !close
  // Transfer the press before showing the content. Never leave a second
  // readable icon behind the live glass at the end of the transfer.
  if (under) animations.push(button.animate([
    { opacity: 1, transform: 'translateY(0)' },
    { opacity: 1, transform: 'translateY(4px)', offset: .09 },
    { opacity: 0, transform: 'translateY(2px)', offset: .16 },
    { opacity: 0 }
  ], options))
  if (rim && released) animations.push(panel.animate([
    { transform: 'none' }, { transform: 'none', offset: .46 }, { transform: released }
  ], options))
  animations.push((rim ?? panel).animate(sequence.map(({ t, box }) => ({
    ...box, opacity: under ? smooth((t - .05) / .065) : close ? 1 - smooth((t / seconds - .8) * 5) : 1
  })), options))
  // A forecast floats with its popover. Keep a large sheet's title, text
  // and controls at their final coordinates, including during a reversal.
  const contents = sequence.map(({ ink, y }) => pop && rim
    ? { opacity: ink, transform: 'translateY(' + y + 'px)' }
    : { opacity: ink })
  for (const part of panel.children) {
    if (part === rim || part.matches('.glass-sheet-optic, canvas')) continue
    animations.push(part.animate(contents, options))
  }
}
