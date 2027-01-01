// Keep the snapshot local to the scrolling content. The underlying WebView
// scrolls nested containers, not window, and changes pages with an out-in transition.
export function observeDockScene(shell: HTMLElement, paint: (live: boolean, underlap: boolean) => void) {
  const stage = shell.querySelector('.view-transition-root') ?? shell
  let scrolling: HTMLElement = shell
  let page: Element | null = null
  let queued = 0
  let rest = 0
  let live = false
  let underlap = false

  const draw = (moving: boolean) => {
    const remaining = scrolling.scrollHeight - scrolling.clientHeight - scrolling.scrollTop
    const covered = remaining > 4
    if (live === moving && underlap === covered) return
    live = moving
    underlap = covered
    shell.toggleAttribute('data-dock-underlap', covered)
    paint(live, underlap)
  }
  const move = () => {
    if (queued || document.hidden) return
    queued = requestAnimationFrame(() => {
      queued = 0
      draw(true)
      clearTimeout(rest)
      rest = window.setTimeout(() => draw(false), 140)
    })
  }
  const resize = new ResizeObserver(move)
  const connect = () => {
    const next = stage.firstElementChild
    if (page !== next) {
      if (page) resize.unobserve(page)
      page = next
      if (page) resize.observe(page)
    }
    scrolling = shell.querySelector<HTMLElement>('.schedule-view .grid-body') ?? shell
    move()
  }
  const scroll = (e: Event) => {
    if (e.target === shell || e.target === scrolling) move()
    else if (e.target instanceof HTMLElement && e.target.matches('.schedule-view .grid-body')) connect()
  }
  const entered = (e: Event) => {
    // Child button hovers and the lens's own animation must never restart a capture loop.
    if (e.target === page) move()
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
