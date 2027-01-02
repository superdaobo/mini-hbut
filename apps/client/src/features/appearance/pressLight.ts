// 触点离开起点后，光斑继续跟手，控件本身只移动几像素。小按钮和长搜索栏的上限不同。
function surfacePull(dx: number, dy: number, width: number, height: number) {
  const x = Math.min(6, width * .09) * Math.tanh(dx / (width * .28))
  const y = Math.min(3, height * .07) * Math.tanh(dy / (height * .4))
  const pullX = Math.abs(x) / width
  const pullY = Math.abs(y) / height
  const sx = 1 + Math.min(.05, 2 / width) + pullX * .6 - pullY * .22
  const sy = 1.035 + pullY * .5 - pullX * .62
  return {
    shift: `${x.toFixed(2)}px ${y.toFixed(2)}px`,
    size: `${sx.toFixed(3)} ${sy.toFixed(3)}`
  }
}

// 光线只跟随正在按下的控件。普通浏览、页面滚动和指针悬停不采样位置。
export function attachPressLight() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return () => {}
  let clear = () => {}

  const start = (event: PointerEvent) => {
    if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return
    const { uiAppearance, uiLiquid, uiLiquidPerf } = document.documentElement.dataset
    if (uiAppearance !== 'liquid-glass' || uiLiquid !== 'on' || uiLiquidPerf === 'balanced') return
    const element = event.target.closest<HTMLElement>('[data-lg-touch]')
    if (!element || element.matches(':disabled, [aria-disabled="true"], [data-glass-ready]') ||
        element.closest('.glass-choices[data-glass-host]')) return
    clear()
    const bounds = element.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return

    const { pointerId, clientX: startX, clientY: startY } = event
    // 分段选择器共享一条轨道，单个选项不应被手指拉离轨道。
    const movable = element.dataset.lgTouch !== 'segment'
    let frame = 0
    let x = startX
    let y = startY
    const percent = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 100) + '%'

    const render = () => {
      frame = 0
      if (!element.isConnected || document.documentElement.dataset.uiLiquidPerf === 'balanced') return clear()
      element.style.setProperty('--lg-touch-x', percent((x - bounds.left) / bounds.width))
      element.style.setProperty('--lg-touch-y', percent((y - bounds.top) / bounds.height))
      if (movable) {
        const { shift, size } = surfacePull(x - startX, y - startY, bounds.width, bounds.height)
        element.style.setProperty('--lg-touch-shift', shift)
        element.style.setProperty('--lg-touch-size', size)
      }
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
    const onKey = (next: KeyboardEvent) => { if (next.key === 'Escape') clear() }
    const release = () => {
      if (frame) window.cancelAnimationFrame(frame)
      element.removeAttribute('data-lg-lit')
      element.style.removeProperty('--lg-touch-x')
      element.style.removeProperty('--lg-touch-y')
      element.style.removeProperty('--lg-touch-shift')
      element.style.removeProperty('--lg-touch-size')
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', finish, true)
      window.removeEventListener('pointercancel', finish, true)
      window.removeEventListener('blur', release)
      window.removeEventListener('pagehide', release)
      window.removeEventListener('resize', release)
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('visibilitychange', release)
      clear = () => {}
    }
    clear = release
    element.setAttribute('data-lg-lit', '')
    window.addEventListener('pointermove', move, { capture: true, passive: true })
    window.addEventListener('pointerup', finish, true)
    window.addEventListener('pointercancel', finish, true)
    window.addEventListener('blur', release)
    window.addEventListener('pagehide', release)
    window.addEventListener('resize', release)
    window.addEventListener('keydown', onKey)
    document.addEventListener('visibilitychange', release)
    render()
  }
  window.addEventListener('pointerdown', start, { capture: true, passive: true })
  return () => {
    clear()
    window.removeEventListener('pointerdown', start, true)
  }
}
