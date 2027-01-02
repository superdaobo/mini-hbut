import { isAndroidLike } from '../../../platform/runtime'
import { snapshotDelay } from './glassScroll'

// 滚动容器和固定在它外面的底栏是兄弟节点。将内容变化合并到绘制帧，
// 不切换 GlassLayer 的 live 模式。切换模式会销毁并清空正在显示的画布。
export function observeDockScene(shell: HTMLElement, dock: HTMLElement) {
  const stage = shell.querySelector('.view-transition-root') ?? shell
  let scrolling: HTMLElement = shell
  let page: Element | null = null
  let queued = 0
  let rest = 0
  let underlap = false
  const reuseSnapshot = isAndroidLike()
  let pending = 0

  const sample = () => {
    clearTimeout(pending)
    pending = 0
    if (document.hidden || !dock.isConnected) return
    // The entering page notifies us after both page strips have settled.
    // Sampling mid-slide would put part of the outgoing view in the cache.
    if (reuseSnapshot && page?.hasAttribute('data-tab-enter')) return
    dock.dispatchEvent(new Event('scroll'))
  }
  const flush = () => {
    if (pending) sample()
  }

  const draw = () => {
    queued = 0
    if (document.hidden) return
    const remaining = scrolling.scrollHeight - scrolling.clientHeight - scrolling.scrollTop
    // 只渐隐底部的内容，滑到末尾时透镜本身不突然切换模糊半径。
    underlap = remaining > (underlap ? 2 : 8)
    shell.toggleAttribute('data-dock-underlap', underlap)
    // 原生 backdrop-filter 逐帧更新。向底栏转发 scroll 会强制丢弃
    // GlassLayer 的边缘快照，Android 滚动时复用它，停下或按住透镜再刷新。
    if (reuseSnapshot) {
      clearTimeout(pending)
      pending = window.setTimeout(sample, snapshotDelay)
    } else sample()
  }
  const move = () => {
    if (queued || document.hidden) return
    queued = requestAnimationFrame(draw)
  }
  const resize = new ResizeObserver(move)
  const connect = () => {
    const next = stage.lastElementChild
    if (page !== next) {
      if (page) resize.unobserve(page)
      page = next
      if (page) resize.observe(page)
    }
    scrolling = page?.querySelector<HTMLElement>('.schedule-view .grid-body') ?? shell
    move()
  }
  const scroll = (e: Event) => {
    if (e.target === shell || e.target === scrolling || (reuseSnapshot && e.target === page)) move()
    else if (e.target instanceof HTMLElement && e.target.matches('.schedule-view .grid-body')) connect()
  }
  const entered = (e: Event) => {
    // Child button hovers and the lens's own animation must never restart a capture loop.
    if (e.target === page) {
      move()
      // 全部过渡样式清除后再读取一次，随后静止时完全停止采样。
      clearTimeout(rest)
      rest = window.setTimeout(move, 64)
    }
  }
  const pages = new MutationObserver(connect)
  pages.observe(stage, { childList: true })
  resize.observe(shell)
  shell.addEventListener('scroll', scroll, { capture: true, passive: true })
  dock.addEventListener('pointerdown', flush, { capture: true, passive: true })
  stage.addEventListener('transitionend', entered)
  stage.addEventListener('animationend', entered)
  document.addEventListener('visibilitychange', move)
  connect()
  return () => {
    cancelAnimationFrame(queued)
    clearTimeout(rest)
    clearTimeout(pending)
    resize.disconnect()
    pages.disconnect()
    shell.removeEventListener('scroll', scroll, true)
    dock.removeEventListener('pointerdown', flush, true)
    stage.removeEventListener('transitionend', entered)
    stage.removeEventListener('animationend', entered)
    document.removeEventListener('visibilitychange', move)
    shell.removeAttribute('data-dock-underlap')
  }
}
