type Bounds = Pick<DOMRect, 'top' | 'bottom' | 'height'>

// 以触点为锚，向留白较多的一侧展开。单手模式始终让输入框靠近键盘。
export function searchOrigin(trigger: Bounds | null, height: number, pocket: boolean) {
  const visible = !!trigger && trigger.height > 0 && trigger.bottom > 0 && trigger.top < height
  const center = visible ? trigger.top + trigger.height / 2 : 0
  const up = pocket || center >= height / 2
  return { up, y: pocket ? height : center }
}

export function observeSearchSize(el: HTMLElement, button: HTMLElement | undefined, motionScale: number) {
  const sheet = el.querySelector<HTMLElement>('.home-search-sheet')
  const body = el.querySelector<HTMLElement>('.home-search-results')
  if (!sheet || !body) return
  const { up, y } = searchOrigin(button?.getBoundingClientRect() ?? null, innerHeight, el.classList.contains('is-pocket'))
  el.dataset.searchEdge = up ? 'bottom' : 'top'
  el.style.setProperty('--search-anchor', y + 'px')
  const face = sheet.querySelector<HTMLElement>('.home-search-optic')
  if (!face || typeof ResizeObserver === 'undefined') return
  let height = sheet.offsetHeight
  let origin = height
  let growth: Animation | undefined
  let reveal: Animation | undefined
  const stop = () => {
    growth?.cancel()
    reveal?.cancel()
    growth = reveal = undefined
  }
  const sizes = new ResizeObserver(() => {
    const next = sheet.offsetHeight
    if (next === height) return
    // 连续输入时从玻璃边缘的当前位置接续。画布和排版只取本次结果的自然尺寸，
    // 文字与输入行不缩放，也不在每一帧重建 WebGL 纹理。
    const progress = growth?.effect?.getComputedTiming().progress ?? 1
    origin += (height - origin) * progress
    stop()
    height = next
    if (el.hasAttribute('data-lg-opening') || !origin || !height || Math.abs(height - origin) < 2 ||
        !face.animate || !motionScale || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const timing = { duration: 210 * motionScale, easing: 'cubic-bezier(.2,.78,.22,1)' }
    growth = face.animate([{ transform: 'scaleY(' + origin / height + ')' }, { transform: 'none' }], timing)
    const delta = Math.max(0, height - origin)
    const inset = up ? delta + 'px 0 0' : '0 0 ' + delta + 'px'
    reveal = body.animate([
      { clipPath: 'inset(' + inset + ')', opacity: .65 },
      { clipPath: 'inset(0px)', opacity: 1 }
    ], timing)
  })
  sizes.observe(body)
  return () => {
    sizes.disconnect()
    stop()
  }
}

// 从输入行的轮廓展开。面板始终保持自然高度，避免每帧重排并重建玻璃画布。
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
  const transform = 'translate3d(' + dx + 'px,' + dy + 'px,0)'
  const inset = Math.max(0, (end.width - start.width) / 2)
  const edge = Math.max(0, (end.height - start.height) / 2)
  const near = edge + 'px'
  const far = 'calc(100% - ' + (end.height - edge) + 'px)'
  const origin = 'inset(' + [up ? far : near, inset + 'px', up ? near : far, inset + 'px'].join(' ') + ' round 28px)'
  // Blur and clip the glass itself, never a descendant of an already
  // clipped panel. The keyboard and caret stay on an unscaled input row.
  const face = panel.querySelector<HTMLElement>('.home-search-optic')!
  const grip = panel.querySelector<HTMLElement>('.glass-sheet-grip')
  const final = released || 'translate3d(0,0,0)'
  const radius = up ? '28px 28px 0 0' : '0 0 28px 28px'
  const closed = up ? '100% 0 0' : '0 0 100%'
  animations.push(panel.animate([
    { transform },
    ...released ? [] : [{ transform: 'translate3d(0,' + (up ? -2 : 2) + 'px,0)', offset: .84 }],
    { transform: final }
  ], options))
  animations.push(face.animate([
    { clipPath: origin },
    { clipPath: 'inset(0px round 28px)', offset: .84 },
    { clipPath: 'inset(-40px round 68px)' }
  ], options))
  animations.push(body.animate([
    { opacity: 0, clipPath: 'inset(' + closed + ' round ' + radius + ')' },
    { opacity: 0, offset: .25 },
    { opacity: 1, clipPath: 'inset(0px round ' + radius + ')', offset: .84 },
    { opacity: 1, clipPath: 'inset(0px round ' + radius + ')' }
  ], options))
  if (grip) animations.push(grip.animate([
    { opacity: 0 }, { opacity: 0, offset: up ? .84 : .35 }, { opacity: 1 }
  ], options))
  const dismiss = row.querySelector('.home-search-dismiss')
  if (dismiss) animations.push(dismiss.animate([
    { opacity: 0, transform: 'scale(.7)' },
    { opacity: 1, transform: 'scale(1)' }
  ], options))
  animations.push(shade.animate([{ opacity: 0 }, { opacity: 1 }], options))
}
