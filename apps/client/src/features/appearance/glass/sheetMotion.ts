import { computed, onDeactivated, onScopeDispose, watch, type Ref, type TransitionProps } from 'vue'
import { useLiquidGlassState, useUiSettings } from '../../../utils/ui_settings'
import { openSearchFrames, observeSearchSize } from './searchSurface'
import { usePanelGlass } from './useGlassKit'
import { attachSheetPull, takePull } from './sheetPull'

type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max))

// Reveal a full-size sheet through the control's changing outline. In particular,
// do not squash a keyboard, table, forecast or long search result into a tiny button.
export function sheetGeometry(start: Box, sheet: Box, fromBottom: boolean) {
  const width = Math.min(start.width, sheet.width)
  const height = Math.min(start.height, sheet.height)
  const x = clamp(start.left - sheet.left, sheet.width - width)
  const y = fromBottom ? sheet.height - height : 0
  const dx = start.left - sheet.left - x + (start.width - width) / 2
  const dy = start.top - sheet.top - y + (start.height - height) / 2
  const insets = [y, sheet.width - width - x, sheet.height - height - y, x]
  return { dx, dy, insets, radius: Math.min(width, height) / 2 }
}

const anchors: Record<string, string> = {
  search: '.home-search-pill, .pocket-search',
  weather: '.home-weather-pill',
  notices: '.home-bell:not(.home-scan)',
  editor: '.home-edit-shortcuts, .pocket-add'
}

export function useHomeSheetMotion(dashboard: Ref<HTMLElement | null>) {
  return useSheetMotion(entry => {
    const selector = anchors[entry]
    if (!selector || !dashboard.value) return null
    const buttons = Array.from(dashboard.value.querySelectorAll<HTMLElement>(selector))
    return buttons.find(el => el === document.activeElement) ?? buttons.find(el => el.getClientRects().length) ?? null
  })
}

export function useSheetMotion(resolveTrigger: (entry: string) => HTMLElement | null) {
  const liquid = useLiquidGlassState()
  const settings = useUiSettings()
  const mount = usePanelGlass()
  const layers = new Map<Element, () => void>()
  const lifted = new WeakMap<HTMLElement, Element>()
  const release = (el: Element) => {
    layers.get(el)?.()
    layers.delete(el)
  }
  const runs = new Map<Element, { animations: Animation[], done: () => void, timer: number }>()
  const cancel = (el: Element) => {
    const run = runs.get(el)
    if (run) {
      window.clearTimeout(run.timer)
      run.animations.forEach(a => a.cancel())
    }
    runs.delete(el)
    el.removeAttribute('data-lg-opening')
  }
  const follow = (el: Element, animations: Animation[], duration: number, done: () => void) => {
    const finish = () => {
      if (runs.get(el) !== run) return
      cancel(el)
      done()
    }
    // A WebView can suspend an individual effect during a route change.
    // Never let an invisible Teleport block the screen waiting for that effect.
    const run = { animations, done, timer: window.setTimeout(finish, duration + 150) }
    runs.set(el, run)
    Promise.all(animations.map(a => a.finished)).then(finish, finish)
  }
  const cleanup = () => {
    // 选中搜索结果会同时切页和关闭弹层。取消绘制后仍要交还 Vue 的
    // 过渡回调，否则离场节点会留在 body 上，挡住下一页的点击。
    runs.forEach((run, el) => {
      cancel(el)
      run.done()
    })
    layers.forEach((_, el) => release(el))
  }
  onScopeDispose(cleanup)
  onDeactivated(cleanup)
  watch(() => liquid.active, active => { if (!active) cleanup() })

  const animate = (el: Element, close: boolean, done: () => void) => {
    const opening = runs.get(el)
    if (close && opening && !document.hidden) {
      // An immediate Escape or back gesture should turn the animation around
      // from the current frame, without first showing the fully open panel.
      const elapsed = Number(opening.animations[0]?.currentTime)
      // reverse() at time zero can rewind to the fully expanded keyframe.
      if (!(elapsed > 0)) {
        cancel(el)
        return done()
      }
      window.clearTimeout(opening.timer)
      el.setAttribute('data-lg-opening', 'out')
      try {
        opening.animations.forEach(a => a.reverse())
        follow(el, opening.animations, elapsed, done)
      } catch {
        cancel(el)
        done()
      }
      return
    }
    cancel(el)
    const entry = el.getAttribute('data-sheet-entry') ?? ''
    const button = resolveTrigger(entry)
    const panel = el.querySelector<HTMLElement>('[role="dialog"]')
    const isSearch = entry === 'search'
    const surface = el.querySelector<HTMLElement>('.glass-sheet-optic')
    if (!close && panel && surface && el instanceof HTMLElement) {
      release(el)
      const sizing = isSearch ? observeSearchSize(el, button ?? undefined, settings.motionScale) : undefined
      if (entry === 'choices' && button) {
        const bounds = button.getBoundingClientRect()
        const above = bounds.top + bounds.height / 2 > innerHeight / 2 && !panel.querySelector('.value-grid')
        el.toggleAttribute('data-picker-up', above)
        el.style.setProperty('--picker-bottom', innerHeight - bounds.bottom + 'px')
        el.style.setProperty('--picker-top', bounds.top + 'px')
        el.style.setProperty('--picker-right', innerWidth - bounds.right + 'px')
      }
      // 课程卡片是详情的背景，不能在展开第一帧把整块课表挖空。
      if (button && entry !== 'detail') {
        button.setAttribute('data-sheet-lifted', '')
        lifted.set(button, el)
      }
      const dispose = mount(surface)
      const detach = attachSheetPull(panel, settings.motionScale)
      layers.set(el, () => {
        // 连续开关时，旧面板不得提前显示已被新面板接管的入口。
        if (button && lifted.get(button) === el) {
          button.removeAttribute('data-sheet-lifted')
          lifted.delete(button)
        }
        sizing?.()
        detach?.()
        dispose()
      })
    }
    if (!panel?.animate || !settings.motionScale || document.hidden ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return done()
    el.setAttribute('data-lg-opening', close ? 'out' : 'in')
    const released = close ? takePull(panel) : ''
    const sheet = panel.getBoundingClientRect()
    if (!sheet.width || !sheet.height) {
      cancel(el)
      return done()
    }
    // 快捷键或路由跳转时，入口可能已经滚出屏幕。从输入行或面板近端展开，
    // 避免从视口外飞入，也保留低功耗模式下的过渡。
    const anchor = button?.isConnected ? button.getBoundingClientRect() : null
    const start = anchor?.width && anchor.height && anchor.bottom > 0 && anchor.top < innerHeight
      ? anchor
      : panel.querySelector<HTMLElement>('.home-search-field')?.getBoundingClientRect()
        ?? { left: sheet.left, top: sheet.top + 8, width: sheet.width, height: Math.min(sheet.height, 54) }
    const fromBottom = el.classList.contains('is-pocket') || el.hasAttribute('data-picker-up')
    const { dx, dy, insets, radius } = sheetGeometry(start, sheet, fromBottom)
    const corner = getComputedStyle(panel).borderTopLeftRadius
    const open = 'inset(0px 0px 0px 0px round ' + corner + ')'
    const origin = 'inset(' + insets.map(n => n + 'px').join(' ') + ' round ' + Math.min(radius, 28) + 'px)'
    const duration = Math.round((close ? 215 : 345) * settings.motionScale)
    const options: KeyframeAnimationOptions = {
      duration,
      direction: close ? 'reverse' : 'normal',
      easing: close ? 'cubic-bezier(.68,0,.76,.32)' : 'cubic-bezier(.26,.84,.3,1)',
      fill: 'both'
    }
    const animations: Animation[] = []
    try {
      if (isSearch) {
        openSearchFrames(el, panel, start, options, animations, released)
      } else {
        animations.push(panel.animate([
          { clipPath: origin, transform: 'translate3d(' + dx + 'px,' + dy + 'px,0)' },
          ...released ? [] : [{ clipPath: open, transform: 'translate3d(0,' + (dy < 0 ? 2 : -2) + 'px,0)', offset: .84 }],
          { clipPath: open, transform: released || 'translate3d(0,0,0)' }
        ], options))
        // 整个遮罩做透明度过渡会隔断内部玻璃的背景取样。只淡入景深与内容。
        const shade = el.querySelector('.glass-sheet-shade')
        if (shade) animations.push(shade.animate([{ opacity: 0 }, { opacity: 1 }], options))
        if (entry === 'detail') {
          const face = panel.querySelector('.glass-sheet-optic')
          if (face) animations.push(face.animate([{ opacity: 0 }, { opacity: 1, offset: .4 }, { opacity: 1 }], options))
          panel.querySelectorAll('header, .glass-detail-body, footer').forEach(part => {
            animations.push(part.animate([
              { opacity: 0, transform: 'translateY(7px)' },
              { opacity: 0, offset: .12 },
              { opacity: 1, transform: 'translateY(0)' }
            ], options))
          })
        }
      }
      follow(el, animations, duration, done)
    } catch {
      // Some older WebViews expose animate() but reject the inset keyframes.
      animations.forEach(a => a.cancel())
      el.removeAttribute('data-lg-opening')
      done()
    }
  }
  return computed<TransitionProps>(() => liquid.active ? {
    css: false,
    onEnter: (el, done) => animate(el, false, done),
    onLeave: (el, done) => animate(el, true, done),
    onAfterLeave: release,
    onEnterCancelled(el) {
      // Vue calls onLeave synchronously for a reversal. Clean up if it
      // simply discarded the entering component (e.g. a route change).
      const entering = runs.get(el)
      queueMicrotask(() => {
        if (runs.get(el) === entering && el.getAttribute('data-lg-opening') === 'in') {
          cancel(el)
          release(el)
        }
      })
    },
    onLeaveCancelled: cancel
  } : {})
}
