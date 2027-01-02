import { sample, smooth, springAt, unit } from './springMotion'

// GlassSearch BUD timing. Keep the engine out of the lightweight build. The
// field pulls in first, then the nearest drop grows and its neighbours follow.
export const budPitch = 46 // 44 px hit box, 38 px visible diameter and an 8 px gap
const radius = 19
const openTime = .82
const closeTime = .248
export function budState(t: number, count: number, end = false, from?: { pull: number, drops: number[] }) {
  const back = end ? 0 : 1 - springAt(t, 31.46)
  const pull = from ? from.pull * back : end ? 1 : springAt(t, 9, .6)
  const drops = Array.from({ length: count }, (_, i) => {
    const delay = .117 + (i ? .05 + (i - 1) * .02 : 0)
    return from ? (from.drops[i] ?? 0) * back : end ? 1 : Math.min(1.06, springAt(t - delay, 10.8, .75))
  })
  return { pull, drops }
}

// All coordinates are relative to the right edge of the text area. Each
// curved bridge spans only the cut between its two moving glass surfaces.
export function budShape({ pull, drops }: ReturnType<typeof budState>, width: number) {
  const distance = drops.length * budPitch
  const body = {
    transform: 'scaleX(' + ((width - 6 - distance * pull) / (width - 6 - distance)) + ')',
    opacity: smooth(pull / .6)
  }
  let edge = -3 - distance * pull
  const beads = drops.map((d, i) => {
    const scale = .35 + .65 * smooth(d / (.55 + i * .05))
    const x = -i * budPitch * .5 * (1 - d)
    const center = -22 - (drops.length - 1 - i) * budPitch + x
    const left = center - radius * scale
    const span = Math.max(0, left - edge + 14)
    const join = smooth(d / .15) * (1 - smooth((d - .67) / .28))
    const neck = {
      transform: 'translateX(' + (edge - 7) + 'px) scale(' + span / 28 + ',' + scale * join + ')',
      opacity: join
    }
    edge = center + radius * scale
    const glass = {
      transform: 'translateX(' + x + 'px) scale(' + scale + ')', opacity: smooth(d / .22),
      pointerEvents: d >= .65 ? 'auto' : 'none'
    }
    const focus = unit((d - .7) / .29)
    const ink = { opacity: focus, transform: 'scale(' + (.4 + .6 * focus) + ')', filter: 'blur(' + 7 * (1 - focus) + 'px)' }
    return { glass, neck, ink }
  })
  return { body, beads }
}

export function searchBuds() {
  let running: Animation[] = []
  const stop = () => {
    running.forEach(a => a.cancel())
    running = []
  }
  function move(host: HTMLElement, width: number, out: boolean, pace: number, picked: number) {
    const phase = running[0]?.effect?.getComputedTiming().progress ?? 1
    stop()
    const buttons = host.querySelectorAll<HTMLElement>('.search-bud')
    const necks = host.querySelectorAll<SVGElement>('.search-neck')
    const count = buttons.length
    if (!pace || !host.animate || !count || width <= 6 + count * budPitch) return
    // Typing can interrupt within the initial wait. Never recall droplets
    // from a fully extended position they have not yet reached.
    const from = out ? undefined : budState(openTime * phase, count, phase === 1)
    const duration = out ? openTime : closeTime
    const frames = sample(duration, (t, end) => budShape(budState(t, count, end, from), width))
    const play = (node: Element | null, frames: Keyframe[], time = duration) => {
      if (node) running.push(node.animate(frames, { duration: time * 1000 * pace }))
    }
    play(host.querySelector('.search-stem'), frames.map(f => f.body))
    buttons.forEach((button, i) => {
      if (i === picked) return
      play(necks[i], frames.map(f => f.beads[i].neck))
      play(button, frames.map(f => out ? f.beads[i].glass : { ...f.beads[i].glass, pointerEvents: 'none' }))
      play(button.querySelector('i'), frames.map(f => f.beads[i].ink))
    })
    if (picked >= 0) {
      const initial = width - 44 - (count - 1 - picked) * budPitch - picked * budPitch * .5 * (1 - (from?.drops[picked] ?? 1))
      play(host.querySelector('.search-scope'), sample(.54, (t, end) => {
        const p = end ? 1 : springAt(t, 14, .83)
        const stretch = Math.sin(Math.PI * p)
        return { transform: 'translateX(' + initial * (1 - p) + 'px) scale(' + (1 + stretch * .16) + ',' + (1 - stretch * .09) + ')' }
      }), .54)
    }
  }
  return { move, stop }
}
