/**
 * Liquid Glass 交互期轻量 FPS 守卫：
 * - 空闲时完全不跑 rAF（零额外功耗）；
 * - 仅在用户触摸滚动或切页触发后的短窗口（600ms）采样帧间隔；
 * - 若连续 2 个交互窗口中位数帧间隔 > 26ms（< 38fps），平滑切换到 data-ui-liquid-perf="balanced"
 *   （仅微调模糊半径 18px -> 11px，保留完整满血玻璃质感，绝不退化成实色块）。
 */
export const attachLiquidGlassPerfGuard = (): (() => void) => {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {}
  }

  let rafId = 0
  let sampling = false
  let sampleStart = 0
  let lastFrame = 0
  let slowFrames = 0
  let totalFrames = 0
  let consecutiveSlowWindows = 0
  let consecutiveSmoothWindows = 0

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
      if (consecutiveSlowWindows >= 2) {
        root.setAttribute('data-ui-liquid-perf', 'balanced')
      }
    } else if (slowRatio <= 0.1) {
      consecutiveSmoothWindows += 1
      consecutiveSlowWindows = 0
      if (consecutiveSmoothWindows >= 3 && root.getAttribute('data-ui-liquid-perf') === 'balanced') {
        root.removeAttribute('data-ui-liquid-perf')
      }
    }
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

  const onInteraction = () => {
    startSample()
  }

  window.addEventListener('touchmove', onInteraction, { passive: true })
  window.addEventListener('wheel', onInteraction, { passive: true })

  return () => {
    sampling = false
    if (rafId) {
      window.cancelAnimationFrame(rafId)
      rafId = 0
    }
    window.removeEventListener('touchmove', onInteraction)
    window.removeEventListener('wheel', onInteraction)
  }
}
