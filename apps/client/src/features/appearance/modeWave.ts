import {
  defaultStyle, makeParticles, newFront, particleAt, smooth, waveFront, type Rect
} from '../../../vendor/liquid-glass/glass-wave-model'

type Origin = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>

// 与 Sweep 共用波面和粒子轨迹。明暗交接和画布读取同一个进度，避免掉帧时错位。
export function modeWave(box: Origin, width: number, height: number, compact: boolean, dpr: number) {
  const x = Math.max(0, Math.min(width, box.left + box.width / 2))
  const y = Math.max(0, Math.min(height, box.top + box.height / 2))
  const seed = Math.min(24, box.width / 2, box.height / 2)
  const source: Rect = { x: x - seed, y: y - seed, w: 2 * seed, h: 2 * seed }
  const area = width * height
  const scale = Math.max(.8, Math.min(1.6, Math.sqrt(area / 330000)))
  const mainCount = Math.round((compact ? 118 : 170) * scale)
  const style = {
    ...defaultStyle('center'),
    anticipation: 0, travel: 1, linger: 0, rimFade: 1, hairlineLinger: 0, hairlineFade: 1,
    easeX1: .29, easeY1: .35, easeX2: .38, easeY2: 1,
    particleCount: mainCount + Math.round(mainCount / 4),
    particleSize: 1.85 * Math.sqrt(scale), particleLife: 1, particleSpread: .73
  }
  const front = newFront()
  const sample = (progress: number) => waveFront(progress, source, width, height, style, null, front)
  return {
    width, height, x, y, seed, source, style, sample, mainCount,
    end: sample(1).radius,
    curve: `cubic-bezier(${style.easeX1},${style.easeY1},${style.easeX2},${style.easeY2})`,
    band: Math.min(132, Math.max(84, Math.min(width, height) * .26)),
    density: Math.min(dpr || 1, 1.6, Math.sqrt((compact ? 360000 : 760000) / area))
  }
}

type Wave = ReturnType<typeof modeWave>

// 深色向外展开时，暗处留一点冷光，日间则让金色光点先划过原来的夜色。
const night = {
  hues: ['#2040af', '#2c77f7', '#86ccff', '#c8edff'],
  dots: ['#e8faff', '#9ee9ff', '#c7cfff'], lead: '#3055c5'
}
const day = {
  hues: ['#8fcaff', '#c5e5ff', '#fff1cc', '#fff7de'],
  dots: ['#476aa6', '#df9c35', '#7888b2'], lead: '#fff2c6'
}

export function mountModeWave(wave: Wave, dark: boolean, composite = false) {
  const { width, height, source, style, density, band, x, y, mainCount } = wave
  const canvas = document.createElement('canvas')
  canvas.className = 'mode-wave'
  canvas.setAttribute('aria-hidden', 'true')
  // The wave is above the controls. A lens must never copy the full-screen
  // particle canvas into its own cached backdrop during a theme change.
  canvas.setAttribute('data-glass-skip', '')
  canvas.width = Math.max(1, Math.floor(width * density))
  canvas.height = Math.max(1, Math.floor(height * density))
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.scale(canvas.width / width, canvas.height / height)
  const colors = dark ? night : day
  const particles = makeParticles(style)
  // 少量先行的光点落在旧背景上，其余点亮新背景。
  for (const p of particles) {
    if (p.index > mainCount) {
      // 补在波面后方，让光点离开窄屏后仍有余光，起点不挤成一团。
      p.pace *= .82
      p.life = .6 + .4 * p.life
    } else if (p.index % 6 === 0) {
      p.pace = (1.03 + p.brightness * .19) / style.particleSpread
    }
  }
  const spot = { x: 0, y: 0, a: 0 }
  const reach = Math.hypot(Math.max(x, width - x), Math.max(y, height - y))
  const mist = document.createElement('div')
  mist.className = 'mode-mist'
  mist.setAttribute('aria-hidden', 'true')
  mist.setAttribute('data-glass-skip', '')
  document.body.append(mist, canvas)
  let frame = 0

  function paint(c: CanvasRenderingContext2D, progress: number) {
    const front = wave.sample(progress)
    const r = front.radius
    c.clearRect(0, 0, width, height)
    // 宽而透明的色带，不画圆形描边。靠近最远角时让光先消散。
    if (r < reach + band) {
      const [deep, vivid, light, pale] = colors.hues
      const wash = c.createRadialGradient(x, y, Math.max(0, r - band * 1.35), x, y, r + band)
      // Carry the light/dark boundary on the existing particle canvas. The
      // colour behind the front leads the fade, the far side follows it.
      wash.addColorStop(0, composite ? (dark ? '#09162e42' : '#f2f7ff42') : deep + '00')
      wash.addColorStop(.29, deep + '29')
      wash.addColorStop(.49, vivid + '55')
      wash.addColorStop(.6, light + '54')
      wash.addColorStop(.72, pale + '33')
      wash.addColorStop(1, composite ? (dark ? '#f2f7ff33' : '#09162e33') : pale + '00')
      c.fillStyle = wash
      c.globalAlpha = smooth(0, .14, progress) * (1 - smooth(reach, reach + band, r))
      c.fillRect(0, 0, width, height)
    }

    const light = smooth(0, .08, progress) * (1 - smooth(.72, 1, progress))
    const trail = light * smooth(.04, .19, progress)
    for (const p of particles) {
      particleAt(p, front, source, style, spot)
      const { x: px, y: py, a } = spot
      if (a < .015 || px < -6 || px > width + 6 || py < -6 || py > height + 6) continue
      const lead = p.pace > 1.1
      c.fillStyle = lead ? colors.lead : colors.dots[p.index % colors.dots.length]
      c.globalAlpha = Math.min(1, a * 1.25) * (p.index > mainCount ? trail : light)
      c.beginPath()
      c.arc(px, py, p.size * .67, 0, Math.PI * 2)
      c.fill()
      if (p.brightness > .65 && !lead) {
        c.globalAlpha *= .12
        c.beginPath()
        c.arc(px, py, p.size * 1.65, 0, Math.PI * 2)
        c.fill()
      }
    }
  }

  return {
    play() {
      const clock = document.getAnimations?.().find(anim =>
        'animationName' in anim && anim.animationName === (composite ? 'mode-blend' : 'mode-spread'))
      const duration = Number(clock?.effect?.getTiming().duration)
      if (!clock || !duration || !Number.isFinite(duration)) return
      const draw = () => {
        const t = Math.max(0, Number(clock.currentTime) / duration)
        if (t >= 1 || !canvas.isConnected || clock.playState === 'idle') return
        paint(ctx, t)
        frame = requestAnimationFrame(draw)
      }
      draw()
    },
    dispose() {
      if (frame) cancelAnimationFrame(frame)
      mist.remove()
      canvas.remove()
    }
  }
}
