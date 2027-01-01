import { onScopeDispose } from 'vue'
import { usePanelGlass } from './useGlassKit'

type Bounds = Pick<DOMRect, 'top' | 'bottom' | 'height'>

// 以触点为锚，向留白较多的一侧展开。单手模式始终让输入框靠近键盘。
export function searchOrigin(trigger: Bounds | null, height: number, pocket: boolean) {
  const visible = !!trigger && trigger.height > 0 && trigger.bottom > 0 && trigger.top < height
  const center = visible ? trigger.top + trigger.height / 2 : 0
  const up = pocket || center >= height / 2
  return { up, y: pocket ? height : center }
}

export function useSearchSurface() {
  const mount = usePanelGlass()
  let current: Element | null = null
  let release: (() => void) | undefined
  const hide = (el: Element | null) => {
    if (el !== current) return
    release?.()
    release = undefined
    current = null
  }
  onScopeDispose(() => hide(current))
  const show = (el: Element, button: HTMLElement | undefined, motionScale: number) => {
    const surface = el.querySelector<HTMLElement>('.home-search-optic')
    const sheet = el.querySelector<HTMLElement>('.home-search-sheet')
    const body = el.querySelector<HTMLElement>('.home-search-results')
    if (!(el instanceof HTMLElement) || !surface || !sheet || !body) return
    hide(current)
    current = el
    const { up, y } = searchOrigin(button?.getBoundingClientRect() ?? null, innerHeight, el.classList.contains('is-pocket'))
    el.dataset.searchEdge = up ? 'bottom' : 'top'
    el.style.setProperty('--search-anchor', y + 'px')
    button?.setAttribute('data-search-lifted', '')
    const dispose = mount(surface)
    let height = sheet.offsetHeight
    let growth: Animation | undefined
    // 只观察结果内容的自然尺寸，避免动画写回外框高度时触发第二轮测量。
    const sizes = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      if (el.hasAttribute('data-lg-opening')) return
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
    release = () => {
      sizes?.disconnect()
      growth?.cancel()
      button?.removeAttribute('data-search-lifted')
      dispose()
    }
  }
  return { show, hide }
}

// 搜索框的高度和阴影同时展开，不缩放文字。只有结果和周围的景深需要淡入。
export function openSearchFrames(el: Element, panel: HTMLElement, start: DOMRect, options: KeyframeAnimationOptions, animations: Animation[]) {
  const up = el.getAttribute('data-search-edge') === 'bottom'
  const row = panel.querySelector<HTMLElement>('.home-search-field')!
  const body = panel.querySelector<HTMLElement>('.home-search-content')!
  const shade = el.querySelector<HTMLElement>('.home-search-shade')!
  const end = row.getBoundingClientRect()
  const dx = start.left + (start.width - end.width) / 2 - end.left
  const dy = start.top + (start.height - end.height) / 2 - end.top
  const transform = 'translate3d(' + dx + 'px,' + dy + 'px,0)'
  const height = panel.offsetHeight + 'px'
  const narrow = start.width < end.width * .7
  const inset = narrow ? (end.width - start.width) / 2 : 0
  animations.push(panel.animate([
    { height: end.height + 'px', transform, clipPath: 'inset(-40px ' + inset + 'px round 28px)' },
    { height, transform: 'translate3d(0,' + (up ? -2 : 2) + 'px,0)', clipPath: 'inset(-40px round 28px)', offset: .85 },
    { height, transform: 'translate3d(0,0,0)', clipPath: 'inset(-40px round 28px)' }
  ], options))
  animations.push(body.animate([
    { opacity: 0, transform: 'translateY(' + (up ? 10 : -10) + 'px)' },
    { opacity: 1, transform: 'translateY(0)' }
  ], options))
  animations.push(shade.animate([{ opacity: 0 }, { opacity: 1 }], options))
}
