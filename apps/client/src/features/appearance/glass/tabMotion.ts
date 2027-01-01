import type { TransitionProps } from 'vue'

// Only the four cached tabs share a stage. Keep a single cancellable animation
// per element. A delayed CSS completion from a previous visit must never finish
// a new leave on the same KeepAlive node.
export function createTabMotion(direction: () => string): TransitionProps {
  const running = new WeakMap<HTMLElement, Animation>()
  const interrupted = new WeakMap<HTMLElement, { opacity: number, rect: DOMRect }>()
  const excluded = new WeakSet<HTMLElement>()
  let departing: HTMLElement | undefined

  function clear(el: HTMLElement) {
    const animation = running.get(el)
    running.delete(el)
    animation?.cancel()
    el.removeAttribute('data-tab-enter')
    if (!el.hasAttribute('data-tab-exit')) return
    if (el === departing) departing = undefined
    el.removeAttribute('data-tab-exit')
    if (excluded.delete(el)) el.removeAttribute('data-glass-skip')
    el.inert = false
    for (const key of ['top', 'left', 'width']) el.style.removeProperty('--tab-exit-' + key)
  }

  function play(el: Element, entering: boolean, done: () => void) {
    if (!(el instanceof HTMLElement) || !el.animate || document.hidden ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return done()
    const style = getComputedStyle(el)
    const dir = direction()
    const directed = dir === 'back' || dir === 'forward'
    const sign = dir === 'back' ? -1 : 1
    const scale = Number(style.getPropertyValue('--ui-motion-scale') || 1)
    const time = style.getPropertyValue('--ui-duration-normal').trim()
    const duration = directed ? parseFloat(time) * (time.endsWith('ms') ? 1 : 1000) : 160
    const previous = interrupted.get(el)
    interrupted.delete(el)
    if (entering) {
      el.setAttribute('data-tab-enter', '')
    } else {
      // 固定在离场时的可见位置，新页回顶不能把旧页也拖回顶部。
      const rect = previous?.rect ?? el.getBoundingClientRect()
      el.style.setProperty('--tab-exit-top', rect.top + 'px')
      el.style.setProperty('--tab-exit-left', rect.left + 'px')
      el.style.setProperty('--tab-exit-width', rect.width + 'px')
      el.setAttribute('data-tab-exit', '')
      // 新页的工具栏不能把上一页的日期、周次等烘进自己的折射快照。
      if (!el.hasAttribute('data-glass-skip')) {
        el.setAttribute('data-glass-skip', '')
        excluded.add(el)
      }
      el.inert = true
      departing = el
    }
    // 上一页仍在淡入或异步页很晚才挂载时，接住已淡出的部分。
    const remaining = entering && departing ? Number(getComputedStyle(departing).opacity) : 0
    const frames = entering
      ? [{ opacity: 1 - remaining, transform: 'translateY(' + (directed ? sign * 14 : 4) + 'px)' },
         { opacity: 1, transform: 'none' }]
      : [{ opacity: previous?.opacity ?? 1, transform: 'none' },
         { opacity: 0, transform: 'translateY(' + (directed ? sign * -6 : 4) + 'px)' }]
    const finish = () => {
      clear(el)
      done()
      // 随页面移动的玻璃已到达终点。通知此页的图层按最终位置重采样一次。
      if (entering && el.isConnected) el.dispatchEvent(new Event('scroll'))
    }
    try {
      const animation = el.animate(frames, {
        duration: duration * scale, fill: 'both',
        easing: entering ? (directed ? style.getPropertyValue('--ui-ease-out').trim() : 'ease') : 'ease-in'
      })
      running.set(el, animation)
      const settle = () => { if (running.get(el) === animation) finish() }
      animation.finished.then(settle, settle)
    } catch {
      finish()
    }
  }

  return {
    css: false,
    onEnter: (el, done) => play(el, true, done),
    onLeave: (el, done) => play(el, false, done),
    onEnterCancelled(el) {
      if (!(el instanceof HTMLElement)) return
      interrupted.set(el, { opacity: Number(getComputedStyle(el).opacity), rect: el.getBoundingClientRect() })
      clear(el)
    },
    onLeaveCancelled(el) { if (el instanceof HTMLElement) clear(el) }
  }
}
