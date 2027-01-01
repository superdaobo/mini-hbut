// This is the only React boundary. Vue owns the routes and the actual page content.
import { useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal, flushSync } from 'react-dom'
import { GlassTabBar, GlassTabBarPanel } from '../../../../vendor/liquid-glass/glass-tab-bar'
import { GlassLayer } from '../../../../vendor/liquid-glass/glass-layer'
import { GlassLens } from '../../../../vendor/liquid-glass/glass-lens'
import { GlassPopupAnchor, GlassPopupSurface, useGlassPopup } from '../../../../vendor/liquid-glass/glass-popup'
import { GlassButton } from '../../../../vendor/liquid-glass/glass-button'
import { getGlassEngine, type GlassPart } from '../../../../vendor/liquid-glass/engine'
import { MAIN_TABS } from '../../../navigation/app_navigation'
import type { LiquidTabKey } from '../../../composables/useLiquidDockPhysics'
import { dockIcons } from './dockIcons'
import { observeDockScene } from './dockScene'
import { trackGesture } from './trackGesture'
import './renderer.css'

type DockState = {
  active: string
  labels: Record<LiquidTabKey, string>
  label: string
  select: (tab: LiquidTabKey) => void
}

// Keep the more expensive popup programs out of the dock's startup path.
const programs = [['tab', 'lit', 'pass'], ['pass']] as const
// The Vite adapter reads the kit's warm-up flags. Never ask the driver for
// link status on a tap: that can wait seconds for an outstanding compiler.
type PreparedEngine = NonNullable<ReturnType<typeof getGlassEngine>> & {
  isPrepared?: (parts: readonly GlassPart[]) => boolean
}
// A slow link can hold the next WebView document behind the GPU queue,
// even when we never synchronously query its status. Don't enqueue optional
// popup programs on a context that took seconds to draw the base material.
const slowContexts = new WeakSet<PreparedEngine>()
export function allowExtraOptics() {
  const engine = getGlassEngine()
  return !!engine && !slowContexts.has(engine)
}

export function prepareGlass() {
  const engine = getGlassEngine() as PreparedEngine | null
  const ready = engine?.isPrepared
  if (!engine || !ready) return null
  const start = performance.now()
  let warmed = false
  programs.forEach(parts => engine.prepare(parts))
  return () => {
    if (warmed) return true
    if (!programs.every(ready)) return false
    if (performance.now() - start > 2000) slowContexts.add(engine)
    warmed = true
    return true
  }
}

// The colour belongs to the action, not to the lens. Soften the inner edge
// when a small control is over a mostly white page.
// The surface already refracts what is behind it. Mirroring a second picture
// of the surrounding page forces a GPU readback as controls come into view.
const clearOptics = { bevel: 0.78, rim: 0.92, shadow: 0.6, saturation: 1.08, refraction: 1.08, mirror: 0 }

function TabBar({ state, panels }: {
  state: DockState
  panels: HTMLElement
}) {
  const active = MAIN_TABS.find(tab => tab === state.active) ?? 'home'
  const items = MAIN_TABS.map(value => ({
    value, label: state.labels[value],
    icon: <svg viewBox="-2 -2 28 28" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round"><path d={dockIcons[value]} /></svg>
  }))
  return <GlassTabBar
    aria-label={state.label} items={items} value={active} onValueChange={state.select}
    surface="liquid" lens="liquid" tint={0.06} blur={5}
    optics={clearOptics} style={{ width: '100%' }}
  >
    {/* Keep the scroll host out of React. Only the current panel owns it in the accessibility tree. */}
    {createPortal(MAIN_TABS.map(tab => (
      <GlassTabBarPanel key={tab} value={tab} tabIndex={-1}
        aria-owns={active === tab ? 'app-view-content' : undefined} />
    )), panels)}
  </GlassTabBar>
}

export function mountDock(host: HTMLElement, panels: HTMLElement, failed: () => void) {
  const release = trackGesture(host)
  const root = createRoot(host, { onUncaughtError: failed })
  const shell = document.getElementById('app-view-content')
  const disconnect = shell && observeDockScene(shell, host)
  return {
    render(state: DockState) {
      flushSync(() => root.render(<TabBar state={state} panels={panels} />))
    },
    dispose() {
      release()
      disconnect?.()
      root.unmount()
    }
  }
}

// GlassLayer is the kit's public API for existing markup. Leave Vue's event
// handlers, focus refs, badges and live weather data on the original button.
function Surface({ host, selection }: { host: HTMLElement, selection?: string }) {
  const overContent = !!host.closest('[data-lg-floating]')
  const overPhoto = !!host.closest('.home-topbar')
  // 只折射所属页面。切页时旧页仍在视口内，但不属于新控件的背景。
  const backdrop = '.dashboard-root, .schedule-view, .notification-view, .me-view, .view-page-frame, .app-viewport'
  useLayoutEffect(() => {
    const canvas = host.querySelector(':scope > canvas[aria-hidden]')
    if (canvas) host.prepend(canvas)
  }, [host])
  // 像 GlassSearch 一样，面板沿搜索框的边缘长出。折射厚度取决于输入行，
  // 不随结果数量放大。查询、快捷回答和隐私状态仍由 Vue 管理。
  if (host.classList.contains('glass-sheet-optic')) {
    return createPortal(<GlassLayer surface="liquid" restHeight={54} swell={false}
      tint={0.42} blur={18} optics={clearOptics} backdrop=".app-viewport" />, host)
  }
  // The compact settings values sit on another piece of glass. Keep a
  // shallower bevel and match the card's blue-grey light on slower GPUs.
  if (host.closest('.value-only')) {
    return createPortal(<GlassLayer surface="liquid" tint={.16} blur={5} backdrop={backdrop}
      optics={{ ...clearOptics, bevel: .44, rim: .52, shadow: .24, inner: .18, light: .76,
        refraction: .56, fresnel: .3, dispersion: .04, dark: { tint: .42, tintColor: '#4a668b' } }} />, host)
  }
  return createPortal(selection === undefined
    ? <GlassLayer surface="liquid" tint={overContent ? 0.16 : 0.04} blur={overContent ? 10 : overPhoto ? 5 : 2}
        optics={clearOptics} backdrop={backdrop} />
    : <GlassLens surface="liquid" value={selection} />, host)
}

// The two canvases share one instance. Mount only the optics in portals:
// the trigger, list, keyboard handling and model all stay with Vue.
function Popup({ trigger, panel }: { trigger: HTMLElement, panel: HTMLElement | null }) {
  const popup = useGlassPopup({ opening: 'stretch', surface: 'hybrid' })
  useLayoutEffect(() => {
    for (const host of [trigger, panel]) {
      const canvas = host?.querySelector(':scope > canvas[aria-hidden]')
      if (canvas && host?.firstChild !== canvas) host?.prepend(canvas)
    }
  }, [trigger, panel])
  return <>
    {createPortal(<GlassPopupAnchor popup={popup} />, trigger)}
    {panel && createPortal(<GlassPopupSurface popup={popup} />, panel)}
  </>
}

export function mountPopup(trigger: HTMLElement, failed: () => void) {
  const root = createRoot(document.createDocumentFragment(), { onUncaughtError: failed })
  let current: HTMLElement | null = null
  const render = (panel: HTMLElement | null) => {
    current = panel
    flushSync(() => root.render(<Popup trigger={trigger} panel={panel} />))
  }
  const reset = () => {
    if (!current) return
    delete current.dataset.glassPopup
    delete current.dataset.open
    delete current.dataset.endingStyle
    current = null
  }
  trigger.dataset.glassHost = ''
  render(null)
  return {
    show(panel: HTMLElement) {
      const ready = (getGlassEngine() as PreparedEngine | null)?.isPrepared
      if (current || !trigger.hasAttribute('data-glass-ready') ||
          !ready?.(['face', 'lit']) || !ready(['frame', 'pass']) || !ready(['frame', 'blob'])) return
      panel.dataset.glassPopup = ''
      panel.dataset.open = ''
      render(panel)
      return () => {
        if (current !== panel) return
        reset()
        render(null)
      }
    },
    dispose() {
      reset()
      root.unmount()
      delete trigger.dataset.glassHost
    }
  }
}

export function mountLens(host: HTMLElement, failed: () => void) {
  const release = trackGesture(host)
  const root = createRoot(document.createDocumentFragment(), { onUncaughtError: failed })
  return {
    render: (selection: string) => root.render(<Surface host={host} selection={selection} />),
    dispose() {
      release()
      root.unmount()
    }
  }
}

export function mountSurface(host: HTMLElement, failed: () => void) {
  const root = createRoot(document.createDocumentFragment(), { onUncaughtError: failed })
  host.dataset.glassHost = ''
  root.render(<Surface host={host} />)
  return () => {
    root.unmount()
    delete host.dataset.glassHost
  }
}

export function mountAction(host: HTMLElement, failed: () => void) {
  const root = createRoot(host, { onUncaughtError: failed })
  return {
    render(label: string, title: string, press: () => void) {
      root.render(<GlassButton surface="liquid" size="md" title={title} onClick={press}
        className="mini-glass-action" tint={0.1}>{label}</GlassButton>)
    },
    dispose: () => root.unmount()
  }
}
