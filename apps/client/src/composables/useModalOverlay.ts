import { queuePostFlushCb, watch, type Ref } from 'vue'
import { retainOverlayBack } from '../platform/overlayBack'

// 转场和嵌套弹层共用滚动容器。最后一层关闭才解锁，返回键只交给最上层。
const layers: symbol[] = []
const locks = new WeakMap<HTMLElement, { count: number; previous: string }>()
function lockScroll(shell: HTMLElement) {
  const lock = locks.get(shell) || { count: 0, previous: shell.style.overflowY }
  lock.count += 1
  locks.set(shell, lock)
  shell.style.overflowY = 'hidden'
  return () => {
    if (--lock.count > 0) return
    shell.style.overflowY = lock.previous
    locks.delete(shell)
  }
}

const topLayer = () => layers[layers.length - 1]
const systemModalOpen = () => !!document.querySelector('.announcement-fullscreen-overlay, .notice-confirm-overlay')
const focusable = 'button, [href], input, select, textarea, [tabindex], [contenteditable="true"]'

function available(el: HTMLElement) {
  return el.isConnected && !el.matches(':disabled') &&
    !el.closest('[hidden], [inert], [aria-hidden="true"], [class*="-leave-active"]') &&
    el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible'
}

function focusInside(panel: HTMLElement, event?: KeyboardEvent) {
  const active = document.activeElement
  if (!event && panel.contains(active)) return
  const candidates = Array.from(panel.querySelectorAll<HTMLElement>(focusable))
  const canTab = (el: HTMLElement) => el.tabIndex >= 0 && available(el)
  const first = candidates.find(canTab)
  // Focus a new glass dialog's title and context before offering its close
  // action. The first Tab still reaches that action with a keyboard ring.
  let target = !event && first?.matches('.sheet-dismiss') && panel.closest('[data-sheet-entry]')
    ? undefined : first
  if (event) {
    const last = candidates.reverse().find(canTab)
    // 普通 Tab 保持浏览器的原生行为，只在边界或原焦点被移除时接管。
    const edge = event.shiftKey ? first : last
    if (edge && active instanceof HTMLElement && active !== edge &&
        active !== panel && active.tabIndex >= 0 && panel.contains(active)) return
    event.preventDefault()
    if (event.shiftKey) target = last
  }
  if (!target && !panel.hasAttribute('tabindex')) panel.tabIndex = -1
  const destination = target || panel
  destination.focus({ preventScroll: !event })
}

// 传入弹层或其内容的选择器才托管焦点，IOSSelect 等仍使用各自的键盘逻辑。
export function useModalOverlay(
  open: Ref<boolean>,
  close = () => { open.value = false },
  panelSelector?: string,
  fallbackFocus?: () => HTMLElement | null
) {
  let unlock: (() => void) | undefined
  const release = () => {
    unlock?.()
    unlock = undefined
  }
  watch(open, (visible, _, cleanup) => {
    if (!visible || typeof document === 'undefined') return
    const parent = topLayer()
    const layer = Symbol()
    layers.push(layer)
    const shell = document.querySelector<HTMLElement>('.app-shell') || document.body
    if (shell) unlock = lockScroll(shell)
    const trigger = panelSelector && document.activeElement instanceof HTMLElement ? document.activeElement : null
    let panel: HTMLElement | null = null
    if (panelSelector) {
      // 滚动锁必须同步生效，Teleport 的节点要等本轮 Vue 更新后才存在。
      queuePostFlushCb(() => {
        if (!layers.includes(layer)) return
        panel = document.querySelector(panelSelector)?.closest<HTMLElement>('[role="dialog"]') ?? null
        if (panel && topLayer() === layer && !systemModalOpen()) focusInside(panel)
      })
    }
    const onBack = (event: Event) => {
      if (event.defaultPrevented || topLayer() !== layer || systemModalOpen()) return
      event.preventDefault()
      close()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      // A dragging control gets the first Escape. A second one closes its sheet.
      if (event.key === 'Escape' && typeof HTMLElement !== 'undefined' &&
          event.target instanceof HTMLElement && event.target.closest('[data-handles-escape]')) return
      if (event.key === 'Escape') return onBack(event)
      if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return
      if (panel?.isConnected && topLayer() === layer && !systemModalOpen()) focusInside(panel, event)
    }
    window.addEventListener('hbu-overlay-back', onBack, true)
    const releaseBack = retainOverlayBack()
    window.addEventListener('keydown', onKey, true)
    cleanup(() => {
      const wasTop = topLayer() === layer
      const index = layers.indexOf(layer)
      if (index >= 0) layers.splice(index, 1)
      release()
      releaseBack()
      window.removeEventListener('hbu-overlay-back', onBack, true)
      window.removeEventListener('keydown', onKey, true)
      if (!wasTop || open.value || ((!trigger || trigger === document.body) && !fallbackFocus)) return
      queuePostFlushCb(() => {
        // 路由已切换、上层已替换或焦点已主动转移时，不抢回旧页面的焦点。
        if (topLayer() !== parent || systemModalOpen()) return
        const destination = trigger && trigger !== document.body && available(trigger) ? trigger : fallbackFocus?.()
        if (!destination || !available(destination)) return
        const active = document.activeElement
        if (active && active !== document.body && !panel?.contains(active)) return
        destination.focus({ preventScroll: true })
      })
    })
  }, { flush: 'sync', immediate: true })
  return release
}
