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
  const gap = 8
  const before = button.top - gap
  const after = height - button.top - button.height - gap
  // A value menu drops down first. Use the room above only if the list won't fit.
  const above = !grid && before > after && (!menuHeight || after < menuHeight + 12)
  const required = menuHeight ? Math.min(menuHeight + 12, 144) : 148 + count * 48
  const compact = !grid && count > 0 && count <= 6 && Math.max(before, after) >= required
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

// Move the frame separately from the text. A short stagger is useful in a
// picker, but a long scroller or grid should be available as a single group.
function reveal(parts: NodeListOf<Element>, options: KeyframeAnimationOptions, animations: Animation[], y: number, step = 0) {
  parts.forEach((part, i) => {
    const order = y > 0 ? parts.length - 1 - i : i
    const hold = step ? .34 + order * step : .12
    animations.push(part.animate([
      { opacity: 0, transform: 'translateY(' + y + 'px)' },
      { opacity: 0, offset: hold },
      { opacity: 1, transform: 'translateY(0)' }
    ], options))
  })
}

type MotionOptions = {
  options: KeyframeAnimationOptions
  animations: Animation[]
  released: string
  close: boolean
}

export function openDialog(panel: HTMLElement, { options, animations, released }: MotionOptions) {
  // Leave the originating row in place behind the centered modal.
  animations.push(panel.animate([
    { transform: 'scale(.925)', opacity: 0 },
    ...released ? [] : [{ transform: 'scale(1.012)', opacity: 1, offset: .78 }],
    { transform: released || 'scale(1)', opacity: 1 }
  ], options))
  reveal(panel.querySelectorAll(':scope > header, :scope > .glass-detail-body, :scope > footer'), options, animations, 5)
}

interface Outline {
  dx: number
  dy: number
  insets: number[]
  radius: number
}

export function openFromControl(
  el: Element, panel: HTMLElement, shape: Outline, { options, animations, released, close }: MotionOptions
) {
  const action = sheetAction(el.getAttribute('data-sheet-entry') || '')
  const { dx, dy, insets, radius } = shape
  const corner = getComputedStyle(panel).borderTopLeftRadius
  const full = 'inset(0px 0px 0px 0px round ' + corner + ')'
  const collapsed = 'inset(' + insets.map(n => n + 'px').join(' ') + ' round ' + Math.min(radius, 28) + 'px)'
  const translate = (x: number, y: number) => 'translate3d(' + x + 'px,' + y + 'px,0)'
  const frames: Keyframe[] = [{ clipPath: collapsed, transform: translate(dx, dy) }]
  const up = el.hasAttribute('data-picker-up')
  const attached = el.hasAttribute('data-picker-attached')
  if (attached) {
    // The near edge stays connected to the control while the far edge
    // stretches away. Release the near edge and settle on the chosen side.
    const opening = insets.map((n, i) => n * (i % 2 ? .15 : .52) + 'px')
    frames.push({ clipPath: 'inset(' + opening.join(' ') + ' round 24px)', transform: translate(dx * .25, dy * .58), offset: .34 })
    const neck = el.querySelector('.ios26-select-neck')
    if (neck) animations.push(neck.animate([
      { opacity: 0, transform: 'scaleX(.55)' },
      { opacity: 1, transform: 'scaleX(1)', offset: .21 },
      { opacity: 1, transform: 'scaleX(.72)', offset: .47 },
      { opacity: 0, transform: 'scaleX(.08)', offset: .72 },
      { opacity: 0, transform: 'scaleX(0)' }
    ], options))
  }
  if (!released && !close) {
    const recoil = action === 'drawer' ? 2 : action === 'select' ? (up ? -4 : 4) : (dy < 0 ? 4 : -4)
    frames.push({ clipPath: full, transform: translate(0, recoil), offset: .8 })
  }
  frames.push({ clipPath: full, transform: released || translate(0, 0) })
  animations.push(panel.animate(frames, options))

  if (action === 'select') {
    if (attached) {
      const items = panel.querySelectorAll('.ios26-select-item')
      reveal(items, options, animations, up ? 6 : -6, .48 / items.length)
    } else {
      reveal(panel.querySelectorAll('.ios26-select-list, .week-picker-grid'), options, animations, up ? 6 : -6)
    }
  } else if (action === 'popover') {
    reveal(panel.querySelectorAll(':scope > .weather-scroll, :scope > .home-notice-list, :scope > .home-notice-head'), options, animations, -6)
  }
}
