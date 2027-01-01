// Step response of a unit spring. Time is in seconds. Sampling this curve
// once for WAAPI keeps the input thread free during the actual transition.
export function springAt(t: number, speed: number, damping = 1) {
  if (t <= 0) return 0
  const x = speed * t
  const decay = Math.exp(-damping * x)
  if (Math.abs(damping - 1) < 1e-5) return 1 - (1 + x) * decay
  const k = Math.sqrt(Math.abs(1 - damping * damping))
  const a = k * x
  const c = damping < 1 ? Math.cos(a) : Math.cosh(a)
  const s = damping < 1 ? Math.sin(a) : Math.sinh(a)
  return 1 - decay * (c + damping * s / k)
}

export const unit = (n: number) => Math.max(0, Math.min(1, n))

export function smooth(n: number) {
  const x = unit(n)
  return x * x * (3 - 2 * x)
}

export function sample<T>(seconds: number, frame: (t: number, end: boolean) => T): T[] {
  const steps = Math.ceil(seconds * 50)
  return Array.from({ length: steps + 1 }, (_, i) => frame(i / steps * seconds, i === steps))
}

// Keep the bevel on the travelling edge. An inset clip would cut through
// the face and only reveal its rim and shadow on the final frame.
export function glassBox(
  width: number, height: number, x: number, y: number,
  w: number, h: number, radius: number
) {
  const sx = Math.max(1, w) / width
  const sy = Math.max(1, h) / height
  const r = Math.max(0, Math.min(radius, w / 2, h / 2))
  return {
    transformOrigin: 'center',
    transform: 'translate3d(' + x + 'px,' + y + 'px,0) scale(' + sx + ',' + sy + ')',
    borderRadius: (r / sx) + 'px / ' + (r / sy) + 'px'
  }
}
