import { nextTick } from 'vue'
import { isAndroidLike } from '../../platform/runtime'
import { modeWave, mountModeWave } from './modeWave'
import './modeReveal.css'

// 每次真实的明暗变化只拍一次旧画面。浏览器仍可能在跳过动效后执行
// 更新回调，所以更新、首次绘制和清理都要确认仍属于同一次切换。
export function createModeReveal() {
  let stop: ((keep: boolean) => void) | undefined

  function change(origin: HTMLElement | null, commit: () => void) {
    // 快速反选只结束旧波。若颜色已变，新方向仍从刚按下的位置展开。
    stop?.(false)
    const root = document.documentElement
    const { innerWidth: width, innerHeight: height } = window
    if (!origin?.isConnected || !width || !height || document.hidden || !document.startViewTransition ||
        root.dataset.uiEffects === 'reduced' ||
        window.matchMedia?.('(prefers-reduced-motion: reduce), (forced-colors: active)').matches) {
      commit()
      return
    }

    const compact = root.dataset.uiLiquidPerf === 'balanced' || window.navigator.hardwareConcurrency <= 4
    const composite = !compact && root.dataset.uiLiquid === 'on' && isAndroidLike()
    const wave = modeWave(origin.getBoundingClientRect(), width, height, compact, window.devicePixelRatio)
    const vars = {
      '--mode-origin': `${100 * wave.x / width}% ${100 * wave.y / height}%`,
      '--mode-curve': wave.curve, '--mode-band': wave.band + 'px',
      '--mode-seed': wave.seed + 'px', '--mode-end': wave.end + 'px'
    }
    const scroller = origin.closest('.app-shell')
    let particles: ReturnType<typeof mountModeWave>
    let transition: ViewTransition | undefined
    let applied = false
    const update = () => {
      if (stop !== cancel || applied) return
      applied = true
      commit()
      if (stop === cancel) {
        // 等旧画面捕获完才取消根元素的过渡名。新页面保留原生点击和滚动。
        for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value)
        try {
          particles = mountModeWave(wave, root.classList.contains('dark'), composite)
        } catch { /* 没有可用画布时保留柔和的明暗交接。 */ }
        root.setAttribute('data-mode-reveal', compact ? 'compact' : composite && particles ? 'composite' : 'full')
      }
      return nextTick()
    }
    const clean = () => {
      if (stop !== cancel) return
      stop = undefined
      particles?.dispose()
      window.removeEventListener('resize', interrupt)
      document.removeEventListener('visibilitychange', interrupt)
      scroller?.removeEventListener('scroll', interrupt)
      root.removeAttribute('data-mode-reveal')
      for (const key of Object.keys(vars)) root.style.removeProperty(key)
    }
    const cancel = (keep: boolean) => {
      if (stop !== cancel) return
      transition?.skipTransition()
      clean()
      // 视图已离开或尺寸变了，直接应用尚未落地的选择，不再创建画布。
      if (keep && !applied) commit()
    }
    const interrupt = () => cancel(true)
    stop = cancel
    window.addEventListener('resize', interrupt)
    document.addEventListener('visibilitychange', interrupt)
    scroller?.addEventListener('scroll', interrupt, { passive: true })
    try {
      transition = document.startViewTransition(update)
      transition.ready.then(() => {
        if (stop === cancel) particles?.play()
      }, interrupt)
      transition.finished.then(clean, interrupt)
    } catch {
      cancel(true)
    }
  }

  return { change, finish: () => stop?.(true) }
}
