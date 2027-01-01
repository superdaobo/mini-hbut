import { computed, inject, onActivated, onDeactivated, provide, ref, shallowRef, useTemplateRef, watch, type InjectionKey, type ObjectDirective, type Ref } from 'vue'
import type { LiquidTabKey } from '../../../composables/useLiquidDockPhysics'
import { useLiquidGlassState, useUiSettings } from '../../../utils/ui_settings'
import { isNightModeEnabled, NIGHT_MODE_CHANGED_EVENT } from '../../../utils/night_mode'
import { attachLiquidGlassPerfGuard } from '../../../composables/useLiquidGlassPerf'
import { isAndroidLike, isLowCapabilityWebView } from '../../../platform/runtime'
import { attachChoiceDrag } from './choiceDrag'

type Kit = typeof import('./renderer')
type GlassContext = { renderer: Readonly<Ref<Kit | null>>, fail: () => void }
const glassKey: InjectionKey<GlassContext> = Symbol('liquid-glass')

// Load the renderer only after the first usable Vue frame. On weak devices,
// keep the existing renderer and its native buttons for the entire gesture.
export function useGlassKit(options: {
  visible: Ref<boolean>
  dockVisible: Readonly<Ref<boolean>>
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
  let performanceGuard: ReturnType<typeof attachLiquidGlassPerfGuard> | undefined
  const fail = () => { failed.value = true }
  // Linking even the first WebGL program can block Android's render thread
  // for more than the input timeout on a four-core WebView. Standard keeps
  // the full native blur, SVG refraction and springs on that path.
  const cores = isAndroidLike() ? navigator.hardwareConcurrency : 0
  const nativeOnly = cores > 0 && cores <= 4
  const enabled = computed(() => liquid.active && options.visible.value && !failed.value && !balanced.value &&
    !nativeOnly && (settings.visualEffects !== 'auto' || !isLowCapabilityWebView()))
  const renderer = computed(() => enabled.value ? kit.value : null)
  provide(glassKey, { renderer, fail })

  watch([() => liquid.active, () => settings.visualEffects], ([active, effects], _, cleanup) => {
    if (!active) return
    performanceGuard = attachLiquidGlassPerfGuard(value => { balanced.value = value }, effects === 'auto')
    cleanup(() => {
      performanceGuard?.detach()
      performanceGuard = undefined
      balanced.value = false
      delete document.documentElement.dataset.uiLiquidPerf
    })
  }, { immediate: true, flush: 'post' })

  // Changing the theme can immediately reload the settings route. Compiling
  // the dock here makes some drivers block document teardown until it links.
  // Start on the dock, but don't cancel preparation when a quick visit to
  // settings hides it. A disabled theme or a low-power route still cancels.
  const prepare = computed<boolean>(started => enabled.value && (options.dockVisible.value || !!started))
  watch(prepare,
    (canLoad, _, cleanup) => {
      if (!canLoad || kit.value || typeof WebGL2RenderingContext === 'undefined') return
      let cancelled = false
      let pending = 0
      const load = async () => {
        try {
          const runtime = await import('./renderer')
          if (cancelled) return
          const ready = runtime.prepareGlass()
          if (!ready) return fail()
          const started = performance.now()
          const check = () => {
            if (cancelled) return
            // Keep the native spring, keyboard focus and any opening sheet intact.
            if (ready() && performanceGuard?.isIdle() && !options.engaged.value &&
                !document.querySelector('[data-tab-enter], [data-lg-opening], [data-glass-traveling], [data-mode-reveal], .bottom-tab-bar :focus-visible')) {
              kit.value = runtime
              return
            }
            // A broken driver must not leave a permanent polling loop.
            if (performance.now() - started < 20_000) pending = window.setTimeout(check, 120)
          }
          check()
        } catch {
          if (!cancelled) fail()
        }
      }
      const idle = typeof window.requestIdleCallback === 'function'
      const id = idle ? window.requestIdleCallback(load, { timeout: 800 }) : window.setTimeout(load, 64)
      cleanup(() => {
        cancelled = true
        window.clearTimeout(pending)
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

// Cached views keep their Vue state, but their glass must not keep sampling
// the active page. Restore only the renderer when a view comes back.
function useVisibleKit() {
  const context = inject(glassKey, null)
  const visible = ref(true)
  onActivated(() => { visible.value = true })
  onDeactivated(() => { visible.value = false })
  return {
    visible,
    renderer: computed(() => visible.value ? context?.renderer.value ?? null : null),
    fail: () => context?.fail()
  }
}

// Teleport 的离场比指令的 beforeUnmount 晚。让材质和过渡共用同一个生命周期。
export function usePanelGlass() {
  const { renderer, fail } = useVisibleKit()
  return (host: HTMLElement) => watch(renderer, (kit, _, cleanup) => {
    if (kit) cleanup(kit.mountSurface(host, fail))
  }, { immediate: true, flush: 'post' })
}

const popups = new WeakMap<HTMLElement, ReturnType<Kit['mountPopup']>>()

export function showGlassPopup(trigger: HTMLElement, panel: HTMLElement) {
  return popups.get(trigger)?.show(panel)
}

// Settings can be opened and left without ever showing its value menus.
// Mount the two-part optical renderer only for a control that stays in view.
// Until then the native stretch is immediately available, even on first tap.
function observePopup(el: HTMLElement, runtime: Kit, fail: () => void) {
  if (typeof IntersectionObserver === 'undefined') return runtime.mountSurface(el, fail)
  let pending = 0
  let watching = true
  let visible = false
  let release: (() => void) | undefined
  const schedule = () => {
    window.clearTimeout(pending)
    if (!watching || !visible || document.hidden || el.getAttribute('aria-expanded') === 'true') return
    pending = window.setTimeout(() => {
      if (!watching || !el.isConnected) return
      stop()
      if (!runtime.allowExtraOptics()) {
        release = runtime.mountSurface(el, fail)
        return
      }
      const popup = runtime.mountPopup(el, fail)
      popups.set(el, popup)
      release = () => {
        popups.delete(el)
        popup.dispose()
      }
    }, 500)
  }
  const observer = new IntersectionObserver(entries => {
    const entry = entries[entries.length - 1]
    visible = !!entry?.isIntersecting && entry.intersectionRatio >= .5
    schedule()
  }, { threshold: .5 })
  // A first tap during the delay keeps the native face until the menu is closed.
  const changes = new MutationObserver(schedule)
  const stop = () => {
    watching = false
    window.clearTimeout(pending)
    observer.disconnect()
    changes.disconnect()
    document.removeEventListener('visibilitychange', schedule)
  }
  document.addEventListener('visibilitychange', schedule)
  changes.observe(el, { attributes: true, attributeFilter: ['aria-expanded'] })
  observer.observe(el)
  return () => {
    stop()
    release?.()
  }
}

// Restrict DOM sampling to opted-in controls. Their contents are still Vue nodes.
export function useGlassSurface(): ObjectDirective<HTMLElement> {
  const context = useVisibleKit()
  const releases = new WeakMap<HTMLElement, () => void>()
  return {
    mounted(el, binding) {
      // A nested control already has the sheet's live glass below it. A second
      // portal would sample the page through both layers and expose its text.
      if (binding.value === false || el.closest('[data-sheet-entry]')) return
      const stop = watch(context.renderer, (runtime, _, cleanup) => {
        if (!runtime) return
        cleanup(binding.value === 'stretch'
          ? observePopup(el, runtime, context.fail)
          : runtime.mountSurface(el, context.fail))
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
  const { renderer, fail } = useVisibleKit()
  const host = useTemplateRef<HTMLElement>('glassAction')
  watch([host, renderer], ([el, kit], _, cleanup) => {
    if (!el || !kit) return
    const action = kit.mountAction(el, fail)
    const stop = watch([label, title], ([text, hint]) => action.render(text, hint, press), { immediate: true })
    cleanup(() => {
      stop()
      action.dispose()
    })
  }, { flush: 'post' })
  return computed(() => !!renderer.value)
}

export function useGlassLens(host: Ref<HTMLElement | null>, selected: Ref<string>) {
  const { renderer, visible, fail } = useVisibleKit()
  const liquid = useLiquidGlassState()
  const settings = useUiSettings()
  watch([host, renderer, () => visible.value && liquid.controls], ([el, kit, enabled], _, cleanup) => {
    if (!el || !enabled) return
    if (!kit) {
      cleanup(attachChoiceDrag(el, selected, () => settings.visualEffects === 'reduced' ? 0 : settings.motionScale))
      return
    }
    const lens = kit.mountLens(el, fail)
    // GlassLens 在 value 变化时采样底色。切换明暗可能比选中项晚一帧，
    // 此时复用原来的透镜重采样，避免在夜间文字下继续画白色滑块。
    const draw = () => lens.render((isNightModeEnabled() ? 'dark:' : 'light:') + selected.value)
    const stop = watch(selected, draw, { immediate: true, flush: 'post' })
    window.addEventListener(NIGHT_MODE_CHANGED_EVENT, draw)
    cleanup(() => {
      window.removeEventListener(NIGHT_MODE_CHANGED_EVENT, draw)
      stop()
      lens.dispose()
    })
  }, { flush: 'post' })
  return computed(() => !!renderer.value)
}

// The bar sits above the scroll host. Only change the edge on crossing the
// top boundary, without measuring layout or updating Vue on every frame.
export function useGlassToolbar(enabled: () => boolean = () => true) {
  const header = useTemplateRef<HTMLElement>('glassToolbar')
  const { renderer, visible, fail } = useVisibleKit()
  const liquid = useLiquidGlassState()
  watch([header, renderer, () => enabled() && visible.value && liquid.active], ([bar, kit, active], _, cleanup) => {
    const scroller = bar?.closest<HTMLElement>('.app-shell')
    if (!bar || !active || !scroller) return
    const sync = () => bar.toggleAttribute('data-scroll-edge', scroller.scrollTop > 1)
    sync()
    scroller.addEventListener('scroll', sync, { passive: true })
    const buttons = bar.querySelectorAll<HTMLElement>('button[data-lg-touch="round"]')
    const releases = kit ? Array.from(buttons, el => kit.mountSurface(el, fail)) : []
    cleanup(() => {
      releases.forEach(release => release())
      scroller.removeEventListener('scroll', sync)
      bar.removeAttribute('data-scroll-edge')
    })
  }, { flush: 'post' })
}
