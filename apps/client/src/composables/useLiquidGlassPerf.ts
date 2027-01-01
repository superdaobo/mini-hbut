/**
 * Liquid Glass 交互期轻量 FPS 守卫：
 * - 空闲时完全不跑 rAF（零额外功耗）；
 * - 仅在自动模式下，对页面滚动手势触发后的短窗口（600ms）采样。
 * - 两个采样窗口内各有至少 35% 的帧间隔超过 26ms 时切换到 balanced，减少底栏滤镜和高光开销。
 * - 三个窗口的慢帧占比均不超过 10% 后恢复。中间区间不改变计数。
 */
export const attachLiquidGlassPerfGuard = (onBalanced?: (balanced: boolean) => void, automatic = true) => {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { isIdle: () => true, detach: () => {} }
  }

  let rafId = 0
  let sampling = false
  let sampleStart = 0
  let lastFrame = 0
  let slowFrames = 0
  let totalFrames = 0
  let consecutiveSlowWindows = 0
  let consecutiveSmoothWindows = 0
  let wanted: boolean | null = null
  let pending = 0
  let pointer: number | null = null
  let quietAfter = 0

  // 两档对应不同的渲染器。拖动中途替换会丢失指针和画布，等惯性和回弹结束再切。
  const apply = () => {
    pending = 0
    if (wanted === null || pointer !== null) return
    const wait = quietAfter - performance.now()
    if (wait > 0) {
      pending = window.setTimeout(apply, Math.ceil(wait))
      return
    }
    const value = wanted
    wanted = null
    // The preceding page may still have a pending downgrade when its
    // dialog opens. Never swap renderers under a visible sheet.
    if (document.querySelector('[data-sheet-entry]')) {
      consecutiveSlowWindows = consecutiveSmoothWindows = 0
      return
    }
    const root = document.documentElement
    if (root.getAttribute('data-ui-liquid') !== 'on' ||
        (root.getAttribute('data-ui-liquid-perf') === 'balanced') === value) return
    if (value) root.setAttribute('data-ui-liquid-perf', 'balanced')
    else root.removeAttribute('data-ui-liquid-perf')
    onBalanced?.(value)
  }
  const activity = () => { quietAfter = performance.now() + 380 }
  const down = (e: PointerEvent) => {
    if (e.isPrimary && e.button === 0) pointer = e.pointerId
  }
  const released = (e?: PointerEvent) => {
    if (pointer === null || (e && pointer !== e.pointerId)) return
    pointer = null
    activity()
    if (wanted !== null && !pending) apply()
  }
  const blur = () => released()

  const finishWindow = () => {
    sampling = false
    rafId = 0
    if (totalFrames < 6) return
    const slowRatio = slowFrames / totalFrames
    const root = document.documentElement
    if (root.getAttribute('data-ui-liquid') !== 'on') return

    if (slowRatio >= 0.35) {
      consecutiveSlowWindows += 1
      consecutiveSmoothWindows = 0
      if (consecutiveSlowWindows >= 2) wanted = true
    } else if (slowRatio <= 0.1) {
      consecutiveSmoothWindows += 1
      consecutiveSlowWindows = 0
      if (consecutiveSmoothWindows >= 3) wanted = false
    }
    if (wanted !== null && !pending) apply()
  }

  const tick = (now: number) => {
    if (!sampling) return
    if (lastFrame > 0) {
      const delta = now - lastFrame
      if (delta > 0 && delta < 250) {
        totalFrames += 1
        if (delta > 26) slowFrames += 1
      }
    }
    lastFrame = now
    if (now - sampleStart >= 600) {
      finishWindow()
      return
    }
    rafId = window.requestAnimationFrame(tick)
  }

  const startSample = () => {
    if (sampling) return
    if (document.documentElement.getAttribute('data-ui-liquid') !== 'on') return
    sampling = true
    sampleStart = performance.now()
    lastFrame = 0
    slowFrames = 0
    totalFrames = 0
    rafId = window.requestAnimationFrame(tick)
  }

  const onInteraction = (event: Event) => {
    activity()
    if (!automatic || sampling) return
    // A dragged switch or tab does not measure scrolling performance.
    const target = event.target as Element | null
    if (target?.closest?.('[data-sheet-entry], [role="switch"], [role="slider"], [role="tablist"], .glass-choices')) return
    startSample()
  }

  window.addEventListener('pointerdown', down, true)
  window.addEventListener('pointerup', released, true)
  window.addEventListener('pointercancel', released, true)
  window.addEventListener('blur', blur)
  window.addEventListener('scroll', activity, { passive: true, capture: true })
  window.addEventListener('touchmove', onInteraction, { passive: true })
  window.addEventListener('wheel', onInteraction, { passive: true })

  const detach = () => {
    sampling = false
    if (rafId) {
      window.cancelAnimationFrame(rafId)
      rafId = 0
    }
    if (pending) window.clearTimeout(pending)
    window.removeEventListener('pointerdown', down, true)
    window.removeEventListener('pointerup', released, true)
    window.removeEventListener('pointercancel', released, true)
    window.removeEventListener('blur', blur)
    window.removeEventListener('scroll', activity, true)
    window.removeEventListener('touchmove', onInteraction)
    window.removeEventListener('wheel', onInteraction)
  }
  return { isIdle: () => pointer === null && performance.now() >= quietAfter, detach }
}
