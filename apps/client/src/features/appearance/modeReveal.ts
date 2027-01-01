import { nextTick } from 'vue'

// 只为用户主动切换的明暗变化拍一次旧画面。连点、返回或挂起时，
// 浏览器仍可能异步调用旧的更新函数，不能让它覆盖最后一次选择。
export function createModeReveal() {
  let stop: ((keep: boolean) => void) | undefined

  function change(origin: HTMLElement | null, commit: () => void) {
    if (stop) {
      stop(false)
      commit()
      return
    }
    const root = document.documentElement
    if (!origin?.isConnected || document.hidden || !document.startViewTransition ||
        root.dataset.uiEffects === 'reduced' ||
        window.matchMedia?.('(prefers-reduced-motion: reduce), (forced-colors: active)').matches) {
      commit()
      return
    }

    const box = origin.getBoundingClientRect()
    const percent = (value: number, size: number) => Math.max(0, Math.min(100, 100 * value / size)) + '%'
    const x = percent(box.left + box.width / 2, window.innerWidth)
    const y = percent(box.top + box.height / 2, window.innerHeight)
    let transition: ViewTransition | undefined
    let applied = false
    const update = () => {
      if (stop !== cancel || applied) return
      applied = true
      commit()
      return nextTick()
    }
    const clean = () => {
      if (stop !== cancel) return
      stop = undefined
      root.removeAttribute('data-mode-reveal')
      root.style.removeProperty('--mode-origin')
    }
    const cancel = (keep: boolean) => {
      if (keep) update()
      transition?.skipTransition()
      clean()
    }
    stop = cancel
    root.style.setProperty('--mode-origin', x + ' ' + y)
    root.setAttribute('data-mode-reveal', '')
    try {
      transition = document.startViewTransition(update)
      // 某些 WebView 会因页面失焦跳过截图，设置仍应生效。
      transition.ready.catch(() => {})
      transition.finished.then(clean, () => { if (stop === cancel) cancel(true) })
    } catch {
      cancel(true)
    }
  }

  return { change, finish: () => stop?.(true) }
}
