import { computed, onDeactivated, onScopeDispose, watch, type Ref, type TransitionProps } from 'vue'
import { useLiquidGlassState, useUiSettings } from '../../../utils/ui_settings'
import { openSearchFrames, observeSearchSize } from './searchSurface'
import { openDialog, openFromControl, placePicker, sheetAction, sheetTiming } from './sheetFrames'
import { showGlassPopup, usePanelGlass } from './useGlassKit'
import { attachSheetPull, takePull } from './sheetPull'
import { stretchPicker } from './pickerMotion'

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

// An attached list grows out of the near rim. Never frost over the button's label.
export function pickerEdge(button: Box, above: boolean): Box {
  const width = Math.min(button.width * .68, 112)
  return {
    left: button.left + (button.width - width) / 2,
    top: above ? button.top - 3 : button.top + button.height - 5,
    width, height: 8
  }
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
  const layers = new Map<Element, {
    dispose: () => void
    enhance: () => void
    sizing?: ReturnType<typeof observeSearchSize>
  }>()
  const lifted = new WeakMap<HTMLElement, Element>()
  const release = (el: Element) => {
    layers.get(el)?.dispose()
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
  watch(() => liquid.controls, active => { if (!active) cleanup() })

  const animate = (el: Element, close: boolean, done: () => void) => {
    const entry = el.getAttribute('data-sheet-entry') ?? ''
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
        const sizing = layers.get(el)?.sizing
        const [enter, exit] = sheetTiming(entry, el.hasAttribute('data-picker-attached'))
        const pace = enter / exit
        sizing?.shut(elapsed / pace)
        opening.animations.forEach(a => {
          a.playbackRate = -pace
          a.play()
        })
        follow(el, opening.animations, elapsed / pace, done)
      } catch {
        cancel(el)
        done()
      }
      return
    }
    cancel(el)
    const button = resolveTrigger(entry)
    const panel = el.querySelector<HTMLElement>('[role="dialog"]')
    const action = sheetAction(entry)
    const isSearch = action === 'search'
    const motionScale = settings.visualEffects === 'reduced' ? 0 : settings.motionScale
    const surface = el.querySelector<HTMLElement>('.glass-sheet-optic')
    const animated = !!motionScale && !document.hidden &&
      !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (close && panel?.hasAttribute('data-glass-popup')) {
      delete panel.dataset.open
      panel.dataset.endingStyle = ''
      el.setAttribute('data-lg-opening', 'out')
      // The kit finishes the hold when both halves have joined again.
      const hold = panel.querySelector('[data-glass-hold]')?.getAnimations() ?? []
      if (animated && hold.length) return follow(el, hold, 650, done)
      return done()
    }
    if (!close && panel && surface && el instanceof HTMLElement) {
      release(el)
      const sizing = isSearch ? observeSearchSize(el, button ?? undefined, animated ? motionScale : 0) : undefined
      const place = () => {
        if (entry === 'choices' && button) placePicker(el, panel, button)
        // Keep the frosted rim outside the optional renderer. The renderer
        // clears its own background when ready, never the live backdrop.
        const framed = surface.parentElement?.classList.contains('glass-moving-rim')
        panel.toggleAttribute('data-lg-framed', framed && !el.hasAttribute('data-picker-attached'))
      }
      place()
      const reposition = entry === 'choices' && button ? place : undefined
      if (reposition) window.addEventListener('resize', reposition)
      // Keep source content readable beneath a modal, and leave a compact
      // picker's actual control in place so the list can separate from it.
      if (button && action !== 'dialog' && !el.hasAttribute('data-picker-attached')) {
        button.setAttribute('data-sheet-lifted', '')
        lifted.set(button, el)
      }
      const detach = attachSheetPull(panel, motionScale)
      let unmount = animated && button && el.hasAttribute('data-picker-attached')
        ? showGlassPopup(button, panel) : undefined
      // Native backdrop is live immediately. A GL snapshot taken while the
      // sheet is travelling is both expensive and sampled at the wrong spot.
      const enhance = () => {
        if (!unmount && surface.isConnected) unmount = mount(surface)
      }
      const dispose = () => {
        // 连续开关时，旧面板不得提前显示已被新面板接管的入口。
        if (button && lifted.get(button) === el) {
          button.removeAttribute('data-sheet-lifted')
          lifted.delete(button)
        }
        if (reposition) window.removeEventListener('resize', reposition)
        sizing?.dispose()
        detach?.()
        unmount?.()
      }
      layers.set(el, { dispose, enhance, sizing })
      if (unmount) return done()
    }
    if (!panel?.animate || !animated) return done()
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
    const stretch = button && el.hasAttribute('data-picker-attached')
    const ms = sheetTiming(entry, !!stretch)[close ? 1 : 0]
    const duration = Math.round(ms * motionScale)
    const options: KeyframeAnimationOptions = {
      duration,
      direction: close ? 'reverse' : 'normal',
      easing: 'linear',
      fill: 'both'
    }
    const animations: Animation[] = []
    try {
      if (isSearch) {
        if (close) layers.get(el)?.sizing?.shut(duration)
        openSearchFrames(el, panel, start, options, animations, released)
      } else {
        const motion = { options, animations, released, close }
        if (action === 'dialog') openDialog(panel, motion)
        else if (stretch) {
          const edge = pickerEdge(start, fromBottom)
          stretchPicker(el, panel, button, sheetGeometry(edge, sheet, fromBottom), options, animations)
        } else openFromControl(entry, panel, start, sheet, button, motion)
        const shade = el.querySelector('.glass-sheet-shade')
        if (shade) animations.push(shade.animate([
          { opacity: 0 }, { opacity: 1, offset: close ? .88 : .38 }, { opacity: 1 }
        ], options))
      }
      follow(el, animations, duration, done)
    } catch {
      // Some older WebViews expose animate() but reject the inset keyframes.
      animations.forEach(a => a.cancel())
      el.removeAttribute('data-lg-opening')
      done()
    }
  }
  return computed<TransitionProps>(() => liquid.controls ? {
    css: false,
    onEnter: (el, done) => animate(el, false, done),
    onAfterEnter: el => layers.get(el)?.enhance(),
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
