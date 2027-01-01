// 短拉松手复位，长拉或快速甩下才收起。只识别把手，不占用输入框与列表手势。
export function shouldDismiss(distance: number, elapsed: number, height: number) {
  const threshold = Math.max(56, Math.min(108, height * .24))
  return distance >= threshold || (distance >= 36 && distance > Math.max(1, elapsed) * .65)
}

export function attachSheetPull(panel: HTMLElement, motionScale: number) {
  const grip = panel.querySelector<HTMLElement>('.glass-sheet-grip')
  const dismiss = () => panel.querySelector<HTMLButtonElement>('.sheet-dismiss, [data-sheet-dismiss]')
  if (!grip || !dismiss()) return
  let hold: PointerEvent | undefined
  let spring: Animation | undefined
  let height = 0
  const release = () => {
    const id = hold?.pointerId
    hold = undefined
    if (id != null && grip.hasPointerCapture?.(id)) grip.releasePointerCapture(id)
    window.removeEventListener('blur', cancel)
  }
  const rebound = () => {
    const transform = takePull(panel)
    if (!transform || !panel.animate || !motionScale || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    spring = panel.animate([{ transform }, { transform: 'none' }],
      { duration: 310 * motionScale, easing: 'cubic-bezier(.2,1.28,.32,1)' })
  }
  const cancel = () => {
    if (!hold) return
    release()
    rebound()
  }
  const start = (e: PointerEvent) => {
    if (!e.isPrimary || e.button !== 0 || hold || panel.parentElement?.hasAttribute('data-lg-opening')) return
    if (!grip.setPointerCapture) return
    try { grip.setPointerCapture(e.pointerId) } catch { return }
    spring?.cancel()
    hold = e
    height = panel.offsetHeight
    window.addEventListener('blur', cancel)
    e.preventDefault()
  }
  const move = (e: PointerEvent) => {
    if (!hold || hold.pointerId !== e.pointerId) return
    const dy = e.clientY - hold.clientY
    const y = dy > 0 ? dy * 320 / (320 + dy) : dy * 12 / (60 - dy)
    const scale = 1 - Math.min(.075, Math.max(0, y) / 1600)
    panel.setAttribute('data-pulling', '')
    panel.style.transform = 'translate3d(0,' + y + 'px,0) scale(' + scale + ')'
  }
  const finish = (e: PointerEvent) => {
    if (!hold || hold.pointerId !== e.pointerId) return
    if (e.type === 'pointerup' && shouldDismiss(e.clientY - hold.clientY, e.timeStamp - hold.timeStamp, height)) {
      // A drill-down can replace its close button, or consume a dismissal
      // to exit edit mode. Spring back if the panel itself stayed open.
      const button = dismiss()
      if (!button || button.disabled) return cancel()
      release()
      button.click()
      queueMicrotask(() => {
        if (!hold && panel.isConnected && panel.hasAttribute('data-pulling')) rebound()
      })
    } else cancel()
  }
  grip.addEventListener('pointerdown', start)
  grip.addEventListener('pointermove', move)
  grip.addEventListener('pointerup', finish)
  grip.addEventListener('pointercancel', finish)
  grip.addEventListener('lostpointercapture', finish)
  return () => {
    release()
    spring?.cancel()
    takePull(panel)
    grip.removeEventListener('pointerdown', start)
    grip.removeEventListener('pointermove', move)
    grip.removeEventListener('pointerup', finish)
    grip.removeEventListener('pointercancel', finish)
    grip.removeEventListener('lostpointercapture', finish)
  }
}

// 离场动画从松手时的真实位移继续。先还原布局坐标，避免重复加上拖动距离。
export function takePull(panel: HTMLElement) {
  if (!panel.hasAttribute('data-pulling')) return ''
  const transform = panel.style.transform
  panel.style.removeProperty('transform')
  panel.removeAttribute('data-pulling')
  return transform
}
