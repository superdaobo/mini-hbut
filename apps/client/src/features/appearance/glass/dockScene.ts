// 滚动容器和固定在它外面的底栏是兄弟节点。将内容变化合并到绘制帧，
// 不切换 GlassLayer 的 live 模式。切换模式会销毁并清空正在显示的画布。
export function observeDockScene(shell: HTMLElement, dock: HTMLElement) {
  const stage = shell.querySelector('.view-transition-root') ?? shell
  let scrolling: HTMLElement = shell
  let page: Element | null = null
  let queued = 0
  let rest = 0
  let underlap = false

  const draw = () => {
    queued = 0
    if (document.hidden) return
    const remaining = scrolling.scrollHeight - scrolling.clientHeight - scrolling.scrollTop
    // 只渐隐底部的内容，滑到末尾时透镜本身不突然切换模糊半径。
    underlap = remaining > (underlap ? 2 : 8)
    shell.toggleAttribute('data-dock-underlap', underlap)
    // GlassLayer 仅在包含它的节点滚动时丢弃旧快照。向底栏转发一次
    // 非冒泡通知，让背景与拖动中的透镜一起重采样，保持上帧直到绘制完成。
    dock.dispatchEvent(new Event('scroll'))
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
    if (e.target === shell || e.target === scrolling) move()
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
  stage.addEventListener('transitionend', entered)
  stage.addEventListener('animationend', entered)
  document.addEventListener('visibilitychange', move)
  connect()
  return () => {
    cancelAnimationFrame(queued)
    clearTimeout(rest)
    resize.disconnect()
    pages.disconnect()
    shell.removeEventListener('scroll', scroll, true)
    stage.removeEventListener('transitionend', entered)
    stage.removeEventListener('animationend', entered)
    document.removeEventListener('visibilitychange', move)
    shell.removeAttribute('data-dock-underlap')
  }
}
