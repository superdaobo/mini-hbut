/** Only simulation advances on fixed ticks. Wall-clock time spent hidden is discarded. */
export function createFixedLoop({ update, render, stepMs = 1000 / 60, maxSteps = 8 }) {
  if (typeof update !== 'function' || typeof render !== 'function' || !Number.isFinite(stepMs) || stepMs <= 0 ||
      !Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 240) throw new TypeError('Invalid fixed loop')
  let running = false, dead = false, frame = null, last = null, acc = 0, scale = 1
  const advance = (ms, budget, live = false) => {
    acc += ms
    let n = 0
    while (acc + 1e-7 >= stepMs && n < budget && !dead && (!live || running)) {
      acc = Math.max(0, acc - stepMs)
      update(stepMs / 1000)
      n++
    }
    if (acc >= stepMs) acc %= stepMs
    if (!dead) render(Math.min(1, Math.max(0, acc / stepMs)))
  }
  const tick = now => {
    if (!running || dead) return
    const elapsed = last === null ? 0 : Math.max(0, now - last)
    last = now
    advance(Math.min(stepMs * maxSteps, elapsed * scale), maxSteps, true)
    if (running && !dead) frame = requestAnimationFrame(tick)
  }
  function resume() {
    if (dead || running || globalThis.document?.visibilityState === 'hidden') return
    running = true; last = null; acc = 0
    frame = requestAnimationFrame(tick)
  }
  function pause() {
    running = false
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null; last = null; acc = 0
  }
  const hidden = () => { if (globalThis.document?.visibilityState === 'hidden') pause() }
  globalThis.document?.addEventListener('visibilitychange', hidden)
  globalThis.window?.addEventListener('blur', pause)
  return { start: resume, pause, resume,
    step(ms) {
      if (dead) return
      if (!Number.isFinite(ms) || ms < 0 || ms > 60000) throw new RangeError('step(ms) must be 0..60000')
      advance(ms, Math.ceil(ms / stepMs) + 1)
    },
    setTimeScale(v) {
      if (!Number.isFinite(v) || v < 0.25 || v > 4) throw new RangeError('scale must be 0.25..4')
      scale = v
    },
    destroy() { if (dead) return; dead = true; pause()
      globalThis.document?.removeEventListener('visibilitychange', hidden)
      globalThis.window?.removeEventListener('blur', pause)
    }
  }
}
