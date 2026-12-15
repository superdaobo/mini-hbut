// 光线只跟随正在按下的控件。普通浏览、页面滚动和指针悬停不采样位置。
export function attachPressLight() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return () => {}
  let clear = () => {}

  const start = (event: PointerEvent) => {
    if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return
    const { uiAppearance, uiLiquid, uiLiquidPerf } = document.documentElement.dataset
    if (uiAppearance !== 'liquid-glass' || uiLiquid !== 'on' || uiLiquidPerf === 'balanced') return
    const element = event.target.closest<HTMLElement>('[data-lg-touch]')
    if (!element || element.matches(':disabled, [aria-disabled="true"]')) return
    clear()
    const bounds = element.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return

    const { pointerId } = event
    let frame = 0
    let x = event.clientX
    let y = event.clientY
    const percent = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 100) + '%'

    const render = () => {
      frame = 0
      element.style.setProperty('--lg-touch-x', percent((x - bounds.left) / bounds.width))
      element.style.setProperty('--lg-touch-y', percent((y - bounds.top) / bounds.height))
    }
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return
      // 滚动或移出目标时撤掉亮边，点击是否生效仍由原生按钮决定。
      if (!element.isConnected || next.clientX < bounds.left - 8 || next.clientX > bounds.right + 8 ||
          next.clientY < bounds.top - 8 || next.clientY > bounds.bottom + 8) return clear()
      x = next.clientX
      y = next.clientY
      if (!frame) frame = window.requestAnimationFrame(render)
    }
    const finish = (next: PointerEvent) => {
      if (next.pointerId === pointerId) clear()
    }
    const release = () => {
      if (frame) window.cancelAnimationFrame(frame)
      element.removeAttribute('data-lg-lit')
      element.style.removeProperty('--lg-touch-x')
      element.style.removeProperty('--lg-touch-y')
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', finish, true)
      window.removeEventListener('pointercancel', finish, true)
      window.removeEventListener('blur', release)
      window.removeEventListener('pagehide', release)
      document.removeEventListener('visibilitychange', release)
      clear = () => {}
    }
    clear = release
    element.setAttribute('data-lg-lit', '')
    render()
    window.addEventListener('pointermove', move, { capture: true, passive: true })
    window.addEventListener('pointerup', finish, true)
    window.addEventListener('pointercancel', finish, true)
    window.addEventListener('blur', release)
    window.addEventListener('pagehide', release)
    document.addEventListener('visibilitychange', release)
  }
  window.addEventListener('pointerdown', start, { capture: true, passive: true })
  return () => {
    clear()
    window.removeEventListener('pointerdown', start, true)
  }
}
