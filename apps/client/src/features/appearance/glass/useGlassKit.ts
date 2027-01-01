import { computed, inject, provide, ref, shallowRef, useTemplateRef, watch, type InjectionKey, type ObjectDirective, type Ref } from 'vue'
import type { LiquidTabKey } from '../../../composables/useLiquidDockPhysics'
import { useLiquidGlassState, useUiSettings } from '../../../utils/ui_settings'
import { attachLiquidGlassPerfGuard } from '../../../composables/useLiquidGlassPerf'

type Kit = typeof import('./renderer')
type GlassContext = { renderer: Readonly<Ref<Kit | null>>, fail: () => void }
const glassKey: InjectionKey<GlassContext> = Symbol('liquid-glass')

// Load the renderer only after the first usable Vue frame. On weak devices,
// keep the existing renderer and its native buttons for the entire gesture.
export function useGlassKit(options: {
  visible: Ref<boolean>
  engaged: Ref<boolean>
  active: Ref<string>
  labels: Ref<Record<LiquidTabKey, string>>
  label: () => string
  select: (tab: LiquidTabKey) => void
}) {
  const liquid = useLiquidGlassState()
  const settings = useUiSettings()
  const kit = shallowRef<Kit | null>(null)
  const failed = ref(false)
  const balanced = ref(false)
  const fail = () => { failed.value = true }
  const enabled = computed(() => liquid.active && options.visible.value && !failed.value && !balanced.value)
  const renderer = computed(() => enabled.value ? kit.value : null)
  provide(glassKey, { renderer, fail })

  watch(() => liquid.active, (active, _, cleanup) => {
    if (!active) return
    const release = attachLiquidGlassPerfGuard(value => { balanced.value = value })
    cleanup(() => {
      release()
      balanced.value = false
      delete document.documentElement.dataset.uiLiquidPerf
    })
  }, { immediate: true, flush: 'post' })

  watch(enabled,
    (canLoad, _, cleanup) => {
      if (!canLoad || kit.value || typeof WebGL2RenderingContext === 'undefined') return
      let cancelled = false
      const load = async () => {
        try {
          const runtime = await import('./renderer')
          if (cancelled) return
          if (runtime.available()) kit.value = runtime
          else fail()
        } catch {
          if (!cancelled) fail()
        }
      }
      const idle = typeof window.requestIdleCallback === 'function'
      const id = idle ? window.requestIdleCallback(load, { timeout: 800 }) : window.setTimeout(load, 64)
      cleanup(() => {
        cancelled = true
        if (idle) window.cancelIdleCallback(id)
        else window.clearTimeout(id)
      })
    }, { immediate: true, flush: 'post' })

  // The upstream bar is 62px tall. Respect the user's smaller compact setting.
  const useKitDock = computed(() => !!renderer.value && settings.profile.navStyle !== 'compact' && !options.engaged.value)
  const kitHost = useTemplateRef<HTMLElement>('kitHost')
  const panelHost = useTemplateRef<HTMLElement>('panelHost')
  watch([kitHost, panelHost, renderer], ([host, panels, runtime], _, cleanup) => {
    if (!host || !panels || !runtime) return
    const dock = runtime.mountDock(host, panels, fail)
    const stop = watch(() => ({
      active: options.active.value, label: options.label(), labels: options.labels.value, select: options.select
    }), state => dock.render(state), { immediate: true, flush: 'post' })
    cleanup(() => {
      stop()
      dock.dispose()
    })
  }, { flush: 'post' })
  return useKitDock
}

// Restrict DOM sampling to opted-in controls. Their contents are still Vue nodes.
export function useGlassSurface(): ObjectDirective<HTMLElement> {
  const context = inject(glassKey, null)
  const releases = new WeakMap<HTMLElement, () => void>()
  return {
    mounted(el, binding) {
      if (!context || binding.value === false) return
      const stop = watch(context.renderer, (runtime, _, cleanup) => {
        if (runtime) cleanup(runtime.mountSurface(el, context.fail))
      }, { immediate: true, flush: 'post' })
      releases.set(el, stop)
    },
    beforeUnmount(el) {
      releases.get(el)?.()
      releases.delete(el)
    }
  }
}

export function useGlassAction(label: () => string, title: () => string, press: () => void) {
  const context = inject(glassKey, null)
  const host = useTemplateRef<HTMLElement>('glassAction')
  const renderer = computed(() => context?.renderer.value ?? null)
  watch([host, renderer], ([el, kit], _, cleanup) => {
    if (!el || !kit || !context) return
    const action = kit.mountAction(el, context.fail)
    const stop = watch([label, title], ([text, hint]) => action.render(text, hint, press), { immediate: true })
    cleanup(() => {
      stop()
      action.dispose()
    })
  }, { flush: 'post' })
  return computed(() => !!renderer.value)
}
