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
  let height = sheet.offsetHeight
  let growth: Animation | undefined
  // 只观察结果内容的自然尺寸，避免动画写回外框高度时触发第二轮测量。
  const sizes = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
    if (el.hasAttribute('data-lg-opening')) {
      // 输入法或快捷回答可能在展开结束前就改了结果高度。
      height = sheet.offsetHeight
      return
    }
    const from = growth?.playState === 'running' ? sheet.offsetHeight : height
    growth?.cancel()
    height = sheet.offsetHeight
    if (!from || !height || Math.abs(height - from) < 2 || !sheet.animate || !motionScale ||
        document.documentElement.dataset.uiLiquidPerf === 'balanced' ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    growth = sheet.animate([{ height: from + 'px' }, { height: height + 'px' }],
      { duration: 210 * motionScale, easing: 'cubic-bezier(.2,.78,.22,1)' })
  }) : null
  sizes?.observe(body)
  return () => {
    sizes?.disconnect()
    growth?.cancel()
  }
}

// 从输入行的轮廓展开。面板始终保持自然高度，避免每帧重排并重建玻璃画布。
export function openSearchFrames(el: Element, panel: HTMLElement, start: DOMRect, options: KeyframeAnimationOptions, animations: Animation[], released: string) {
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
  const open = 'inset(0px 0px 0px 0px round 28px)'
  animations.push(panel.animate([
    { transform, clipPath: origin },
    ...released ? [] : [{ transform: 'translate3d(0,' + (up ? -2 : 2) + 'px,0)', clipPath: open, offset: .84 }],
    { transform: released || 'translate3d(0,0,0)', clipPath: 'inset(-40px -40px -40px -40px round 68px)' }
  ], options))
  animations.push(body.animate([
    { opacity: 0, transform: 'translateY(' + (up ? 10 : -10) + 'px)' },
    { opacity: 0, offset: .1 },
    { opacity: 1, transform: 'translateY(0)' }
  ], options))
  const dismiss = row.querySelector('.home-search-dismiss')
  if (dismiss) animations.push(dismiss.animate([
    { opacity: 0, transform: 'scale(.7)' },
    { opacity: 1, transform: 'scale(1)' }
  ], options))
  animations.push(shade.animate([{ opacity: 0 }, { opacity: 1 }], options))
}
