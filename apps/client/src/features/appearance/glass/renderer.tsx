// This is the only React boundary. Vue owns the routes and the actual page content.
import { useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal, flushSync } from 'react-dom'
import { GlassTabBar, GlassTabBarPanel } from '../../../../vendor/liquid-glass/glass-tab-bar'
import { GlassLayer } from '../../../../vendor/liquid-glass/glass-layer'
import { GlassLens } from '../../../../vendor/liquid-glass/glass-lens'
import { GlassButton } from '../../../../vendor/liquid-glass/glass-button'
import { getGlassEngine } from '../../../../vendor/liquid-glass/engine'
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

export function available() {
  return getGlassEngine() !== null
}

// The colour belongs to the action, not to the lens. Soften the inner edge
// when a small control is over a mostly white page.
const clearOptics = { bevel: 0.78, rim: 0.92, shadow: 0.6, saturation: 1.08, refraction: 1.08 }

function TabBar({ state, panels, live, underlap }: {
  state: DockState
  panels: HTMLElement
  live: boolean
  underlap: boolean
}) {
  const active = MAIN_TABS.find(tab => tab === state.active) ?? 'home'
  const items = MAIN_TABS.map(value => ({
    value, label: state.labels[value],
    icon: <svg viewBox="-2 -2 28 28" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round"><path d={dockIcons[value]} /></svg>
  }))
  return <GlassTabBar
    aria-label={state.label} items={items} value={active} onValueChange={state.select}
    surface="liquid" lens="liquid" live={live} tint={0.06} blur={underlap ? 9 : 1.5}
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
  let current: DockState
  let moving = false
  let covered = false
  const render = () => root.render(<TabBar state={current} panels={panels} live={moving} underlap={covered} />)
  const shell = document.getElementById('app-view-content')
  const disconnect = shell && observeDockScene(shell, (live, underlap) => {
    moving = live
    covered = underlap
    render()
  })
  return {
    render(state: DockState) {
      current = state
      flushSync(render)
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
  useLayoutEffect(() => {
    const canvas = host.querySelector(':scope > canvas[aria-hidden]')
    if (canvas) host.prepend(canvas)
  }, [host])
  return createPortal(selection === undefined
    ? <GlassLayer surface={overPhoto ? 'clear' : 'liquid'} look={overPhoto ? { adaptive: true } : undefined}
        tint={overContent ? 0.16 : 0.06} blur={overContent ? 7 : 0} optics={clearOptics} backdrop=".app-viewport" />
    : <GlassLens surface="liquid" value={selection} />, host)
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
