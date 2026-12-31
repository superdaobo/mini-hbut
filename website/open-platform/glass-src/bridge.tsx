// MiniHbutGlass — 原库 liquid-glass 到原生 DOM 的桥接层。
// 引擎与 GlassLayer / GlassLens 全部直接复用 vendor/ 下逐字节未改动的原库源码。
// 挂载方式：body 末尾隐藏容器上的单个 React root 统一 reconcile，通过 createPortal 挂进原生宿主；
// 绝不 createRoot(宿主元素)，不删除/替换宿主内任何业务子节点（如 .btn-label、.tab-label、highlight）。

import { Component, type CSSProperties, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { createPortal } from 'react-dom'

import { getGlassEngine } from './vendor/engine'
import { GlassLayer, type GlassDroplet, type GlassMaterial, type GlassOptics } from './vendor/glass-layer'
import { GlassLens } from './vendor/glass-lens'
import { DEFAULT_SURFACE, type GlassLook, type GlassSurface } from './vendor/glass-surface'
import { pullPage, sweepFrom, sweepPage, type SweepFrom, type SWEEP } from './vendor/glass-sweep'

type Surface = GlassSurface | 'clear'

export type ButtonGlassOptions = {
  surface?: Surface
  material?: GlassMaterial
  droplet?: GlassDroplet
  tint?: number
  blur?: number
  optics?: GlassOptics
  disabled?: boolean
  swell?: boolean
  pull?: boolean
  live?: boolean
}

export type CardGlassOptions = {
  surface?: Surface
  material?: GlassMaterial
  amount?: number
  tintAmount?: number | 'clear' | 'default' | 'tinted'
  color?: string
  adaptive?: boolean
  tint?: number
  blur?: number
  live?: boolean
  optics?: GlassOptics
  disabled?: boolean
}

/** 与 glass-card.tsx 中完全一致的材质常量（原文件未导出常量，按原值原样引用）。 */
const CARD_OPTICS: GlassOptics = {
  bendMode: 'radial',
  borderColor: '#000000',
  borderAlpha: 0,
  borderWidth: 0.95,
  outlineColor: '#000000',
  outlineAlpha: 0,
  outlineWidth: 0.1,
  frostMix: 1,
  frostEdge: 1,
  saturation: 1.5,
  refraction: 1,
  bendDepth: 0.7,
  bendCurve: 12,
  dispersion: 0,
  magnify: 0,
  light: 0,
  cursorLight: false,
  shadow: 0,
}
const CARD_SHADOW = '0 16.5px 36px rgba(0, 0, 0, 0.08), 0 26.4px 55.9px rgba(0, 0, 0, 0.08)'
const CARD_TINT = 0.85
const CARD_DARK = { tintColor: '#282828', tint: 0.62, borderColor: '#ffffff', borderAlpha: 0.45, outlineColor: '#000000', outlineAlpha: 0.17 }
const CARD_BLUR = 3
const CARD_AMOUNT = { clear: 0, default: 0.5, tinted: 1 } as const

/** 桥接层附加的最小样式：只作用于 toast 栈，不污染总面板。 */
const BRIDGE_CSS = `
[data-mh-glass-toast-stack] { position: fixed; top: 16px; right: 16px; z-index: 2147483000; display: flex; flex-direction: column; gap: 10px; width: min(360px, calc(100vw - 32px)); pointer-events: none; }
[data-mh-glass-toast] { pointer-events: auto; }
@keyframes mh-glass-toast-in { from { opacity: 0; transform: translateY(-12px) scale(.96); filter: blur(6px); } to { opacity: 1; transform: none; filter: none; } }
[data-mh-glass-toast-enter] { animation: mh-glass-toast-in .42s cubic-bezier(.2,.8,.2,1) both; }
`

let bridgeStylesAdded = false
function ensureBridgeStyles() {
  if (bridgeStylesAdded || typeof document === 'undefined') return
  bridgeStylesAdded = true
  const style = document.createElement('style')
  style.setAttribute('data-mh-glass-bridge', '')
  style.textContent = BRIDGE_CSS
  document.head.appendChild(style)
}

/** 同步原库深色模式所需标记：引擎读 colorScheme，Tailwind dark variant 读 .dark。 */
function syncDarkClass() {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const cs = getComputedStyle(root).colorScheme || ''
  root.classList.toggle('dark', cs.includes('dark'))
}

let darkObserver: MutationObserver | null = null
let darkMedia: MediaQueryList | null = null
function watchDarkMode() {
  if (darkObserver || typeof window === 'undefined') return
  syncDarkClass()
  darkObserver = new MutationObserver(syncDarkClass)
  darkObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] })
  darkMedia = window.matchMedia('(prefers-color-scheme: dark)')
  darkMedia.addEventListener('change', syncDarkClass)
}

/** 错误边界：单个挂载异常只降级该挂载，不影响其余玻璃与原生事件。 */
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

/** Button 桥接：原样透传给 GlassLayer；若 material='tinted' 且按钮为渐变背景，自动切为液态玻璃叠加主色。 */
function ButtonLayer({ opts, pulse, el }: { opts: ButtonGlassOptions; pulse: number; el: HTMLElement }) {
  // 原库 material='tinted' 只读 backgroundColor，遇到 CSS 渐变（backgroundImage !== 'none'）会判为 unpaintable 而不画玻璃。
  // 这里不改宿主背景，改用液态玻璃并通过 tintColor 叠加主色，既保留液态折射与弹性反馈，又保留深绿品牌色。
  let material = opts.material ?? 'clear'
  let optics = opts.optics
  let tint = opts.tint
  if (material === 'tinted') {
    const st = getComputedStyle(el)
    if (st.backgroundImage && st.backgroundImage !== 'none') {
      material = 'clear'
      const customColor = st.getPropertyValue('--glass-tint').trim() || undefined
      tint = tint ?? 0.88
      optics = { borderAlpha: 0, tintColor: customColor ?? '#1f7a58', ...opts.optics }
    }
  }
  return (
    <GlassLayer
      surface={opts.surface ?? 'hybrid'}
      material={material}
      swell={opts.swell ?? true}
      pull={opts.pull ?? true}
      droplet={opts.droplet ?? 'none'}
      tint={tint}
      blur={opts.blur}
      optics={optics}
      disabled={opts.disabled}
      live={opts.live}
      pulse={pulse || undefined}
    />
  )
}

/** Card 桥接：复用 GlassCard 的 CARD_OPTICS / SHADOW / DARK 常量组合，宿主仍是原生卡片元素。 */
function CardLayer({ opts }: { opts: CardGlassOptions }) {
  const surface: Surface = opts.surface ?? 'frosted'
  const material = opts.material ?? 'clear'
  const tint = opts.tint ?? CARD_TINT
  const blur = opts.blur ?? CARD_BLUR
  const amount =
    typeof opts.amount === 'number'
      ? opts.amount
      : typeof opts.tintAmount === 'number'
        ? opts.tintAmount
        : CARD_AMOUNT[(opts.tintAmount ?? 'default') as keyof typeof CARD_AMOUNT] ?? 0.5
  const look: GlassLook = { amount, color: opts.color, adaptive: opts.adaptive ?? true }
  const optics: GlassOptics = {
    ...CARD_OPTICS,
    ...opts.optics,
    dark: {
      tintColor: CARD_DARK.tintColor,
      tint,
      borderColor: opts.optics?.borderColor ?? CARD_DARK.borderColor,
      borderAlpha: opts.optics?.borderAlpha ?? CARD_DARK.borderAlpha,
      outlineColor: opts.optics?.outlineColor ?? CARD_DARK.outlineColor,
      outlineAlpha: opts.optics?.outlineAlpha ?? CARD_DARK.outlineAlpha,
      ...opts.optics?.dark,
    },
  }
  const castShadow = (surface !== 'frosted' && surface !== 'clear') || material !== 'clear'
  return (
    <>
      <GlassLayer
        material={material}
        surface={surface}
        darkSurface={surface === 'hybrid' ? 'liquid' : undefined}
        look={look}
        tint={tint}
        blur={blur}
        live={opts.live}
        swell={false}
        disabled={opts.disabled}
        optics={optics}
      />
      {castShadow && (
        <span
          aria-hidden
          className={`pointer-events-none absolute inset-0 rounded-[inherit] ${surface === 'hybrid' && material === 'clear' ? 'hidden dark:block' : ''}`}
          style={{ zIndex: -2, boxShadow: CARD_SHADOW }}
        />
      )}
    </>
  )
}

type ManagedItem = {
  kind: 'button' | 'card' | 'tabs' | 'toast' | 'select'
  target: Element
  gen: number
  render: () => ReactNode
}

const items = new Map<symbol, ManagedItem>()
let root: Root | null = null
let container: HTMLDivElement | null = null
let scheduled = false

function buildTree() {
  const portals = [...items.entries()].map(([id, item]) =>
    createPortal(<Guard>{item.render()}</Guard>, item.target, `${String(id)}:${item.gen}`),
  )
  return <>{portals}</>
}

/** 若外部直接执行 host.textContent = ... 清掉了 canvas，重建干净 root 恢复所有玻璃，避免 React 卸载报错。 */
function rebuildRoot() {
  try {
    root?.unmount()
  } catch {
    // 子节点已被外部移除时忽略卸载异常。
  }
  container?.remove()
  container = document.createElement('div')
  container.setAttribute('data-mh-glass-root', '')
  container.style.display = 'none'
  document.body.appendChild(container)
  root = createRoot(container)
}

function flushRender() {
  scheduled = false
  if (!root) return
  try {
    root.render(buildTree())
  } catch {
    rebuildRoot()
    try {
      root!.render(buildTree())
    } catch {
      // 忽略单次渲染异常，不打断业务回调。
    }
  }
}

function scheduleRender() {
  if (scheduled) return
  scheduled = true
  queueMicrotask(flushRender)
}

function ensureRoot(): Root {
  ensureBridgeStyles()
  watchDarkMode()
  if (!root) {
    container = document.createElement('div')
    container.setAttribute('data-mh-glass-root', '')
    container.style.display = 'none'
    document.body.appendChild(container)
    root = createRoot(container)
  }
  return root
}

function addItem(kind: ManagedItem['kind'], target: Element, render: () => ReactNode, options: { autoReattach?: boolean } = {}) {
  ensureRoot()
  const id = Symbol(kind)
  const entry: ManagedItem = { kind, target, gen: 0, render }
  items.set(id, entry)
  // 若业务代码直接改宿主 innerHTML / textContent 连带删掉了 canvas，自动补挂。
  // 注意：Select 弹层由菜单自身 DOM 管理，绝不能做自动重建。
  const allowAutoReattach = options.autoReattach ?? kind === 'button'
  let reattachQueued = false
  const hostObserver = new MutationObserver(() => {
    if (!allowAutoReattach || !items.has(id) || target.querySelector('canvas')) return
    if (reattachQueued) return
    reattachQueued = true
    queueMicrotask(() => {
      reattachQueued = false
      if (!items.has(id)) return
      entry.gen += 1
      scheduleRender()
    })
  })
  hostObserver.observe(target, { childList: true })
  scheduleRender()
  let destroyed = false
  return {
    destroy() {
      if (destroyed) return
      destroyed = true
      hostObserver.disconnect()
      items.delete(id)
      scheduleRender()
    },
  }
}

function prepareHost(el: Element) {
  el.setAttribute('data-glass-host', '')
  if (getComputedStyle(el).position === 'static') (el as HTMLElement).style.position = 'relative'
}

function attachButton(el: HTMLElement, opts: ButtonGlassOptions = {}) {
  if (!el || !(el instanceof Element)) throw new TypeError('attachButton: el 必须是 DOM 元素')
  let current = { ...opts }
  let pulse = 0
  prepareHost(el)
  const handle = addItem('button', el, () => <ButtonLayer opts={current} pulse={pulse} el={el} />)
  return {
    update(next: ButtonGlassOptions = {}) {
      current = { ...current, ...next }
      scheduleRender()
    },
    pulse() {
      pulse += 1
      scheduleRender()
    },
    destroy() {
      handle.destroy()
    },
  }
}

function attachCard(el: HTMLElement, opts: CardGlassOptions = {}) {
  if (!el || !(el instanceof Element)) throw new TypeError('attachCard: el 必须是 DOM 元素')
  let current = { ...opts }
  prepareHost(el)
  const handle = addItem('card', el, () => <CardLayer opts={current} />)
  return {
    update(next: CardGlassOptions = {}) {
      current = { ...current, ...next }
      scheduleRender()
    },
    destroy() {
      handle.destroy()
    },
  }
}

type OptionEl = HTMLElement

/**
 * attachTabs(containerEl, getSelectedValue?, onSelect?) -> { update(nextValue?), destroy() }
 *
 * 严格对齐上游 glass-tabs.tsx 的官方 DOM 契约（Your own markup）：
 * - 轨道：`relative isolate inline-flex items-center gap-1 rounded-full bg-black/[0.05] dark:bg-white/[0.08] p-1`，
 *   hybrid/frosted 轨道玻璃由 GlassLayer 绘制；
 * - 选中项内唯一的静态高亮 `<span data-glass-highlight class="absolute inset-0 rounded-full bg-black/[0.075] dark:bg-black/[0.34]">`，
 *   未选中项的占位 span 摘除 data-glass-highlight 并设 opacity-0；
 * - label 包裹在 `<span class="relative z-20">` 内，由 GlassLens 负责运动时文字裁切染色。
 */
function attachTabs(containerEl: HTMLElement, getSelectedValue?: (() => unknown) | unknown, onSelect?: (value: any, option?: HTMLElement) => void) {
  if (!containerEl || !(containerEl instanceof Element)) throw new TypeError('attachTabs: containerEl 必须是 DOM 元素')
  if (!containerEl.getAttribute('role')) containerEl.setAttribute('role', 'radiogroup')
  prepareHost(containerEl)
  // 轨道 class 与上游 glass-tabs.tsx 一致（hybrid 默认轨道）
  containerEl.classList.add('relative', 'isolate', 'items-center', 'rounded-full')
  containerEl.dataset.glassSurface = containerEl.dataset.glassSurface || 'hybrid'
  const trackSurface: Surface = (containerEl.dataset.glassSurface as Surface) || DEFAULT_SURFACE
  const valueFn = typeof getSelectedValue === 'function' ? (getSelectedValue as () => unknown) : null
  const fixedValue = valueFn ? undefined : getSelectedValue
  const optionValues = new WeakMap<OptionEl, string>()
  let lensValue: string | number | null = null
  let destroyed = false
  const ownedHighlights: HTMLSpanElement[] = []

  const findOptions = (): OptionEl[] =>
    [...containerEl.querySelectorAll<OptionEl>('[role="radio"], [role="tab"]')]

  const valueOf = (opt: OptionEl): string =>
    opt.dataset.value ?? opt.getAttribute('value') ?? opt.dataset.scope ?? opt.id ?? (opt.querySelector('.tab-label')?.textContent || opt.textContent || '').trim()

  const computeLensValue = (): string | number | null => {
    const options = findOptions()
    const raw = valueFn ? valueFn() : fixedValue
    if (raw !== undefined && raw !== null && raw !== '') {
      const matched = options.find(opt => String(valueOf(opt)) === String(raw))
      return matched ? valueOf(matched) : String(raw)
    }
    const selected = options.find(opt =>
      opt.getAttribute('aria-selected') === 'true' ||
      opt.getAttribute('aria-checked') === 'true' ||
      opt.dataset.selected === 'true',
    )
    return selected ? valueOf(selected) : null
  }

  const ensureLabelWrapper = (opt: HTMLElement) => {
    // 若 label 文本未被 .tab-label / z-20 包裹，包装进相对定位层，避免被 canvas 高亮层遮挡或裁切异常
    let labelEl = opt.querySelector<HTMLElement>(':scope > .tab-label') || opt.querySelector<HTMLElement>(':scope > span:not([data-glass-highlight]):not([data-mh-highlight-rest])')
    if (!labelEl) {
      const span = document.createElement('span')
      span.className = 'tab-label'
      span.textContent = opt.textContent || ''
      opt.textContent = ''
      opt.appendChild(span)
      labelEl = span
    }
    labelEl.classList.add('relative', 'z-20')
    return labelEl
  }

  const syncHighlights = (val: string | number | null) => {
    const options = findOptions()
    for (const opt of options) {
      optionValues.set(opt, valueOf(opt))
      ensureLabelWrapper(opt)
      let hl = opt.querySelector<HTMLSpanElement>(':scope > [data-glass-highlight], :scope > [data-mh-highlight-rest]')
      if (!hl) {
        hl = document.createElement('span')
        hl.setAttribute('aria-hidden', '')
        hl.className = 'absolute inset-0 rounded-full bg-black/[0.075] dark:bg-black/[0.34]'
        hl.style.pointerEvents = 'none'
        opt.insertBefore(hl, opt.firstChild)
        ownedHighlights.push(hl)
      }
      const isSelected = val !== null && valueOf(opt) === String(val)
      if (isSelected) {
        if (!hl.hasAttribute('data-glass-highlight')) {
          hl.setAttribute('data-glass-highlight', '')
          hl.removeAttribute('data-mh-highlight-rest')
          hl.style.opacity = ''
        }
      } else {
        if (!hl.hasAttribute('data-glass-highlight')) {
          if (hl.style.opacity !== '0') hl.style.opacity = '0'
        } else {
          hl.setAttribute('data-mh-highlight-rest', '')
          hl.removeAttribute('data-glass-highlight')
          hl.style.opacity = '0'
        }
      }
    }
  }

  const syncNow = () => {
    if (destroyed || !containerEl.isConnected) return
    lensValue = computeLensValue()
    syncHighlights(lensValue)
  }
  syncNow()

  const optionObservers = findOptions().map(opt => {
    const o = new MutationObserver(() => {
      const next = computeLensValue()
      if (next !== lensValue) {
        lensValue = next
        syncHighlights(lensValue)
        scheduleRender()
      }
    })
    o.observe(opt, { attributes: true, attributeFilter: ['aria-selected', 'aria-checked', 'data-state', 'data-selected'] })
    return o
  })

  const onClick = (e: MouseEvent) => {
    if (typeof onSelect !== 'function') return
    const target = e.target instanceof Element ? e.target.closest<HTMLElement>('[role="radio"], [role="tab"]') : null
    if (target && containerEl.contains(target)) onSelect(optionValues.get(target) ?? valueOf(target), target)
  }
  if (typeof onSelect === 'function') containerEl.addEventListener('click', onClick)

  const trackGlass = trackSurface !== 'liquid' ? <GlassLayer surface={trackSurface as GlassSurface} swell={false} optics={{ pointerLight: false }} /> : null
  const renderLens = () => (
    <>
      {trackGlass}
      <GlassLens value={lensValue} surface={trackSurface as Surface} />
    </>
  )
  const handle = addItem('tabs', containerEl, renderLens)
  const origCleanup = handle.destroy
  handle.destroy = () => {
    if (destroyed) return
    destroyed = true
    for (const o of optionObservers) o.disconnect()
    containerEl.removeEventListener('click', onClick)
    for (const hl of containerEl.querySelectorAll('[data-mh-highlight-rest]')) {
      hl.setAttribute('data-glass-highlight', '')
      hl.removeAttribute('data-mh-highlight-rest')
    }
    for (const hl of ownedHighlights) hl.remove()
    ownedHighlights.length = 0
    origCleanup()
  }
  return {
    update(nextValue?: unknown) {
      if (nextValue !== undefined && nextValue !== null) {
        lensValue = String(nextValue)
        syncHighlights(lensValue)
      } else {
        syncNow()
      }
      scheduleRender()
    },
    destroy() {
      handle.destroy()
    },
  }
}

type ToastOptions = { title?: string; message?: string; description?: string; type?: string; duration?: number }
const toasts = new Map<string, ToastOptions>()
let toastSeq = 0
let toastStackHost: HTMLElement | null = null
let toastStackItem: ManagedItem | null = null

function renderToastList() {
  return (
    <>
      {[...toasts.entries()].map(([id, item]) => (
        <ToastView key={id} item={item} />
      ))}
    </>
  )
}

function ToastView({ item }: { item: ToastOptions }) {
  return (
    <div
      data-mh-glass-toast=""
      data-mh-glass-toast-enter=""
      role={item.type === 'error' ? 'alert' : 'status'}
      className="relative overflow-hidden rounded-[22px] border border-black/10 px-4 py-3 text-sm text-neutral-900 shadow-lg dark:border-white/15 dark:text-white"
      style={{ '--glass-card-tint': '85%', '--glass-card-tint-dark': '62%', '--glass-card-blur': '3px' } as CSSProperties}
    >
      <CardLayer opts={{ surface: 'frosted', amount: 0.55 }} />
      {item.title && <div className="relative z-10 font-semibold">{item.title}</div>}
      {(item.message || item.description) && <div className="relative z-10 mt-0.5 text-xs opacity-85">{item.message || item.description}</div>}
    </div>
  )
}

function showToast(opts: ToastOptions | string = {}) {
  const normalized: ToastOptions = typeof opts === 'string' ? { message: opts } : opts
  ensureRoot()
  if (!toastStackHost) {
    toastStackHost = document.createElement('div')
    toastStackHost.setAttribute('data-mh-glass-toast-stack', '')
    document.body.appendChild(toastStackHost)
    const stackEl = toastStackHost
    const handle = addItem('toast', stackEl, renderToastList)
    toastStackItem = items.get([...items.keys()].find(k => items.get(k)?.target === stackEl && items.get(k)?.kind === 'toast')!)
    void handle
  }
  const id = String(++toastSeq)
  toasts.set(id, normalized)
  if (toastStackItem) toastStackItem.render = renderToastList
  scheduleRender()
  const duration = normalized.duration ?? 3200
  if (duration > 0) {
    setTimeout(() => {
      toasts.delete(id)
      scheduleRender()
    }, duration)
  }
  return id
}

export type SweepOptions = {
  at?: { x: number; y: number }
  from?: SweepFrom
  colors?: readonly string[] | null
  tune?: Partial<typeof SWEEP>
  change?: () => unknown
  work?: Promise<unknown> | (() => unknown)
  keep?: Element
  under?: Element | null
}

function sweep(options: SweepOptions = {}): boolean {
  syncDarkClass()
  const change = options.change
  const work = options.work
  const resolvedWork = typeof work === 'function' ? Promise.resolve().then(work) : (work ?? Promise.resolve())
  return sweepPage({
    at: options.at ?? { x: window.innerWidth / 2, y: window.innerHeight * 0.35 },
    keep: options.keep,
    under: options.under,
    from: options.from,
    colors: options.colors,
    tune: options.tune,
    work: resolvedWork,
    change: typeof change === 'function' ? change : () => {},
  })
}

let cachedSupport: boolean | null = null
function isSupported(): boolean {
  if (cachedSupport !== null) return cachedSupport
  try {
    const probe = document.createElement('canvas')
    cachedSupport = !!probe.getContext('webgl2')
  } catch {
    cachedSupport = false
  }
  return cachedSupport
}

export type SelectGlassOptions = {
  label?: string
  options?: { value: string; label: string; disabled?: boolean }[]
  width?: number | string
  className?: string
  onChange?: (value: string) => void
  align?: 'start' | 'end'
  useLayer?: boolean
}

/**
 * attachSelect(nativeSelect, opts) —— 将原生 <select> 升级为苹果官网风玻璃下拉菜单。
 *
 * - 触发按钮复用原库 GlassLayer（液态玻璃折射与按压弹性）；
 * - 弹层采用高质感磨砂玻璃 DOM + 弹簧缩放展开动画（避开重型全页快照形变导致的卡顿与错位）；
 * - 原 <select> 保留在 DOM 中（视觉隐藏）：外部 selectOption / value 修改照常生效，菜单选择同步派发原生 change 事件。
 */
function attachSelect(nativeSelect: HTMLSelectElement, opts: SelectGlassOptions = {}) {
  if (!nativeSelect || nativeSelect.tagName !== 'SELECT') throw new TypeError('attachSelect: 需要一个 <select> 元素')
  const parent = nativeSelect.parentElement || document.body
  const wrapper = document.createElement('div')
  wrapper.className = 'mh-glass-select-wrap'
  if (opts.align === 'end') wrapper.classList.add('mh-align-end')
  nativeSelect.parentNode?.insertBefore(wrapper, nativeSelect)
  wrapper.appendChild(nativeSelect)
  nativeSelect.style.cssText = 'position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden;margin:-1px;'
  nativeSelect.setAttribute('aria-hidden', 'true')
  nativeSelect.tabIndex = -1

  const triggerBtn = document.createElement('button')
  triggerBtn.type = 'button'
  triggerBtn.className = 'mh-select-trigger'
  triggerBtn.setAttribute('aria-haspopup', 'listbox')
  triggerBtn.setAttribute('aria-expanded', 'false')
  triggerBtn.setAttribute('role', 'combobox')
  const labelSpan = document.createElement('span')
  labelSpan.className = 'mh-select-value'
  const chevron = document.createElement('span')
  chevron.className = 'mh-select-chevron'
  chevron.setAttribute('aria-hidden', 'true')
  chevron.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>'
  triggerBtn.append(labelSpan, chevron)
  wrapper.appendChild(triggerBtn)

  const menu = document.createElement('div')
  menu.className = 'mh-select-menu'
  menu.setAttribute('role', 'listbox')
  menu.setAttribute('aria-label', opts.label || '选择')
  menu.hidden = true
  wrapper.appendChild(menu)

  const readOptions = () =>
    opts.options ?? [...nativeSelect.options].map(o => ({ value: o.value, label: o.textContent || o.value, disabled: o.disabled }))
  let current = { ...opts }
  let open = false
  let closeTimer: ReturnType<typeof setTimeout> | null = null

  const syncLabel = () => {
    const options = readOptions()
    const found = options.find(o => o.value === nativeSelect.value) || options[0]
    labelSpan.textContent = found ? found.label : (current.label || '请选择')
    triggerBtn.setAttribute('aria-label', (current.label ? current.label + '：' : '') + (found ? found.label : ''))
  }

  const renderMenuItems = () => {
    menu.replaceChildren()
    readOptions().forEach((o, i) => {
      const item = document.createElement('button')
      item.type = 'button'
      item.className = 'mh-select-option'
      item.setAttribute('role', 'option')
      item.setAttribute('aria-selected', String(o.value === nativeSelect.value))
      item.disabled = Boolean(o.disabled)
      item.style.setProperty('--mh-opt-i', String(i))
      const t = document.createElement('span')
      t.textContent = o.label
      item.appendChild(t)
      if (o.value === nativeSelect.value) {
        const check = document.createElement('span')
        check.className = 'mh-select-check'
        check.setAttribute('aria-hidden', 'true')
        check.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>'
        item.appendChild(check)
      }
      item.addEventListener('click', e => {
        e.stopPropagation()
        if (o.disabled) return
        pick(o.value)
      })
      menu.appendChild(item)
    })
  }

  const openMenu = () => {
    if (open) return
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null }
    // 关闭其他已打开的同类菜单
    document.querySelectorAll('.mh-glass-select-wrap[data-open="true"]').forEach(w => {
      if (w !== wrapper) w.querySelector<HTMLButtonElement>('.mh-select-trigger')?.click()
    })
    syncLabel()
    renderMenuItems()
    open = true
    wrapper.dataset.open = 'true'
    triggerBtn.setAttribute('aria-expanded', 'true')
    menu.hidden = false
    requestAnimationFrame(() => wrapper.classList.add('is-open'))
  }
  const closeMenu = () => {
    if (!open) return
    open = false
    wrapper.dataset.open = 'false'
    wrapper.classList.remove('is-open')
    triggerBtn.setAttribute('aria-expanded', 'false')
    closeTimer = setTimeout(() => { menu.hidden = true }, 170)
  }
  const pick = (val: string) => {
    if (nativeSelect.value !== val) {
      nativeSelect.value = val
      nativeSelect.dispatchEvent(new Event('change', { bubbles: true }))
    }
    current.onChange?.(val)
    syncLabel()
    closeMenu()
  }

  triggerBtn.addEventListener('click', e => { e.stopPropagation(); open ? closeMenu() : openMenu() })
  const onDocClick = (e: MouseEvent) => {
    if (open && e.target instanceof Node && !wrapper.contains(e.target)) closeMenu()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open) { e.stopPropagation(); closeMenu(); triggerBtn.focus() }
  }
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKeyDown)

  const onNativeChange = () => { syncLabel(); if (open) renderMenuItems() }
  nativeSelect.addEventListener('change', onNativeChange)

  // 触发按钮挂原库 GlassLayer 液态玻璃（hover/press 弹性折射）
  if (opts.useLayer !== false) attachButton(triggerBtn, { material: 'clear', surface: 'hybrid', pull: false, swell: true })

  const mo = new MutationObserver(() => { syncLabel(); if (open) renderMenuItems() })
  mo.observe(nativeSelect, { childList: true })
  syncLabel()

  return {
    update(next: SelectGlassOptions = {}) {
      current = { ...current, ...next }
      wrapper.classList.toggle('mh-align-end', current.align === 'end')
      if (next.label) menu.setAttribute('aria-label', next.label)
      syncLabel()
      if (open) renderMenuItems()
    },
    destroy() {
      mo.disconnect()
      document.removeEventListener('click', onDocClick)
      document.removeEventListener('keydown', onKeyDown)
      nativeSelect.removeEventListener('change', onNativeChange)
      wrapper.parentNode?.insertBefore(nativeSelect, wrapper)
      wrapper.remove()
      nativeSelect.style.cssText = ''
      nativeSelect.removeAttribute('aria-hidden')
      nativeSelect.tabIndex = 0
    },
  }
}

if (typeof window !== 'undefined') {
  ;(window as unknown as { MiniHbutGlass: unknown }).MiniHbutGlass = {
    attachButton,
    attachCard,
    attachTabs,
    attachSelect,
    sweep,
    sweepFrom,
    pullPage,
    showToast,
    toast: showToast,
    isSupported,
    getEngine: () => getGlassEngine(),
  }
}
