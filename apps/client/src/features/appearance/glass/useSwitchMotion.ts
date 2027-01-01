import { onDeactivated, onScopeDispose, ref, watch, type Ref } from 'vue'
import { PRESS, stepSpring, type Spring } from '../../../../vendor/liquid-glass/controls/glass/physics'
import { useUiSettings } from '../../../utils/ui_settings'

// Switch.tsx has independent springs for movement along the rail and for
// the frosted thumb growing into a clear lens. Preserve both velocities
// when the user catches the thumb or changes direction during a crossing.
export function stepSwitch(
  slide: Spring, lens: Spring, checked: boolean, position: number | null, dt: number
) {
  const target = position ?? Number(checked)
  const pressed = position !== null || Math.abs(slide.x - target) > .08
  const moving = position === null
    ? stepSpring(slide, target, 15, .7, dt)
    : stepSpring(slide, target, 40, 1, dt)
  const lifting = stepSpring(lens, Number(pressed), PRESS.omega, PRESS.zeta, dt)
  return moving || lifting
}

export function useSwitchMotion(
  rail: Readonly<Ref<HTMLElement | null>>,
  props: { readonly checked: boolean, readonly disabled?: boolean },
  position: Ref<number | null>
) {
  const settings = useUiSettings()
  const gliding = ref(false)
  const slide = { x: Number(props.checked), v: 0 }
  const lens = { x: 0, v: 0 }
  let frame = 0
  let last = 0
  const reset = () => {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    gliding.value = false
    slide.x = position.value ?? Number(props.checked)
    lens.x = slide.v = lens.v = 0
    rail.value?.style.removeProperty('--progress')
    rail.value?.style.removeProperty('--press')
  }
  const advance = (now: number) => {
    frame = 0
    if (!rail.value?.isConnected || document.hidden) return reset()
    // A late frame must not fling the lens across the track in one paint.
    const dt = Math.min(.05, Math.max(0, now - last) / (1000 * settings.motionScale))
    last = now
    const running = stepSwitch(slide, lens, props.checked, position.value, dt)
    rail.value.style.setProperty('--progress', String(slide.x))
    rail.value.style.setProperty('--press', String(lens.x))
    if (running) frame = requestAnimationFrame(advance)
    else if (position.value === null) reset()
  }

  watch([position, () => props.checked, () => props.disabled, () => settings.visualEffects], () => {
    if (props.disabled || !rail.value?.isConnected || !settings.motionScale ||
        settings.visualEffects === 'reduced' || typeof requestAnimationFrame !== 'function' ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return reset()
    if (frame) return
    // Hold the current position over the native checkbox's immediate change.
    rail.value.style.setProperty('--progress', String(slide.x))
    gliding.value = true
    last = performance.now()
    frame = requestAnimationFrame(advance)
  })
  onDeactivated(reset)
  onScopeDispose(reset)
  return gliding
}
