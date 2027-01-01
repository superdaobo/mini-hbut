import { stepSpring } from '../../../../vendor/liquid-glass/controls/glass/physics'

// 与 GlassLens 同步按压、跟手与松开时的弹簧。WebGL 准备前只移动一个局部透镜。
export function choiceLens(host: HTMLElement, pace: () => number) {
  const x = { x: 0, v: 0 }
  const width = { x: 0, v: 0 }
  const lift = { x: 0, v: 0 }
  let target = 0, span = 0, last = 0
  let frame = 0
  let moving = false
  let held = false
  let animate = false
  const release = () => {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    if (!moving) return
    moving = held = false
    host.removeAttribute('data-glass-traveling')
    for (const key of ['x', 'y', 'w', 'h', 'stretch', 'lift']) host.style.removeProperty('--slide-' + key)
  }

  const draw = () => {
    const stretch = Math.min(.14, Math.abs(x.v) / Math.max(1, width.x) * .017)
    host.style.setProperty('--slide-lift', String(Math.max(0, lift.x)))
    host.style.setProperty('--slide-x', x.x - width.x / 2 + 'px')
    host.style.setProperty('--slide-w', width.x + 'px')
    host.style.setProperty('--slide-stretch', String(stretch))
  }
  const tick = (now: number) => {
    frame = 0
    if (!host.isConnected || document.hidden) return release()
    const dt = Math.min(.05, Math.max(0, now - last) / 1000)
    last = now
    const scale = pace()
    if (!scale) return release()
    const speed = held ? 40 : 14 / scale
    const position = stepSpring(x, target, speed, held ? 1 : .75, dt)
    const size = stepSpring(width, span, speed, .85, dt)
    const traveling = Math.abs(x.x - target) > span * .08 || Math.abs(x.v) > 100
    const open = stepSpring(lift, held || traveling ? 1 : 0, 16 / scale, .6, dt)
    if (!held && lift.x < .01 && Math.abs(lift.v) < .3 &&
        Math.abs(x.x - target) + Math.abs(width.x - span) < .45 && Math.abs(x.v) < 5) return release()
    draw()
    if (position || size || open) frame = requestAnimationFrame(tick)
    else if (!held) release()
  }

  function move(from: HTMLButtonElement, to: HTMLButtonElement, finger?: number) {
    // Once tracking, pointermove supplies the coordinate. Read layout
    // only on pickup, release and a new selection.
    if (finger == null || !held) {
      if (from.parentElement !== host || to.parentElement !== host || !from.offsetWidth ||
          !to.offsetWidth || Math.abs(to.offsetTop - from.offsetTop) > 2) return release()
      span = to.offsetWidth
      animate = !!pace() && typeof requestAnimationFrame === 'function' &&
        !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    }
    held = finger != null
    if (!held && !animate) return release()
    target = finger ?? to.offsetLeft + span / 2
    if (!moving) {
      if (!held && from === to) return
      moving = true
      x.x = from.offsetLeft + from.offsetWidth / 2
      width.x = from.offsetWidth
      x.v = width.v = lift.v = lift.x = 0
      host.style.setProperty('--slide-h', to.offsetHeight + 'px')
      host.style.setProperty('--slide-y', to.offsetTop + 'px')
      host.setAttribute('data-glass-traveling', '')
      draw()
    }
    if (!animate) {
      x.x = target
      width.x = span
      return draw()
    }
    if (!frame) {
      last = performance.now()
      frame = requestAnimationFrame(tick)
    }
  }
  return { move, release }
}
