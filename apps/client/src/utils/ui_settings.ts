import { effectScope, reactive, readonly, watch } from 'vue'
import {
  buildDefaultWorkspaceLayout,
  hasUiPreset,
  HOME_MODULE_ORDER_DEFAULT,
  HOME_LAYOUTS,
  HOME_WIDGET_ORDER_DEFAULT,
  NOTIFICATION_CARD_ORDER_DEFAULT,
  SYSTEM_UI_SETTINGS,
  UI_PRESETS
} from '../config/ui_settings'
import type { UiSettingsProfile, VisualEffectsMode, WorkspaceLayout } from '../config/ui_settings'
import { isNightModeEnabled, NIGHT_MODE_CHANGED_EVENT } from './night_mode'
import { applyThemePreset } from './theme-bridge'
import { syncWidgetThemeColor } from './widgetAppearance'
import { isCustomJavaScriptAllowed } from '../config/app_store_policy'
import {
  isLiquidGlassSupported, isLowCapabilityWebView, OPAQUE_SURFACES_QUERY, type DeviceCapabilityProbe
} from '../platform/runtime'

const DARK_UI_TEXT = '#e2e8f0'
const DARK_UI_MUTED = '#94a3b8'
const DARK_UI_BG_GRADIENT = 'linear-gradient(180deg, #0f172a 0%, #1e293b 100%)'

const STORAGE_KEY = 'hbu_ui_settings_v2'

const CARD_STYLES = ['liquid', 'glass', 'solid', 'outline']
const NAV_STYLES = ['floating', 'pill', 'compact']
const DENSITY_STYLES = ['comfortable', 'balanced', 'compact']
const ICON_STYLES = ['duotone', 'line', 'mono']
const DECOR_STYLES = ['mesh', 'grain', 'none']
const SCHEDULE_COURSE_CARD_STYLES = ['modern', 'traditional', 'class']
const SCHEDULE_VIEW_MODES = ['all', 'courses', 'events']
// #1116：冲突显示方式只接受两个稳定值，缺失/旧配置/非法值一律回退 merged
const SCHEDULE_CONFLICT_DISPLAY_MODES = ['merged', 'side-by-side']
const STARTUP_PAGES = ['home', 'schedule']
const VISUAL_EFFECTS_MODES: readonly VisualEffectsMode[] = ['auto', 'standard', 'reduced']

/**
 * #1445：把用户选择的特效模式（auto / standard / reduced）解析为实际渲染档位。
 */
const resolveEffectiveVisualEffects = (
  mode: VisualEffectsMode,
  probe?: DeviceCapabilityProbe
): 'standard' | 'reduced' => {
  if (mode === 'reduced') return 'reduced'
  if (mode === 'standard') return 'standard'
  return isLowCapabilityWebView(probe) ? 'reduced' : 'standard'
}

/**
 * 液态玻璃（Liquid Glass）最终生效态解析：
 * - 仅在 cardStyle === 'liquid'、设备通过兼容基线且未显式开启 reduced 省电模式时生效；
 * - 若设备不兼容（更老机型 / 无 backdrop-filter / 减弱动态效果），强制回落 off。
 */
const resolveEffectiveLiquidGlass = (
  cardStyle: UiSettingsProfile['cardStyle'],
  visualEffects: VisualEffectsMode,
  probe?: DeviceCapabilityProbe,
  supported = isLiquidGlassSupported(probe)
): 'on' | 'off' => cardStyle === 'liquid' && visualEffects !== 'reduced' && supported ? 'on' : 'off'

type UiSettingsState = typeof SYSTEM_UI_SETTINGS

// The full theme overlays appearance only. It never overwrites the user's custom
// palette, dimensions, motion preference or the experimental dock-only style.
const liquidState = reactive({ active: false, supported: false })
export const useLiquidGlassState = () => readonly(liquidState)

export const resolveAppearance = (settings: UiSettingsState, probe?: DeviceCapabilityProbe) => {
  const fullTheme = settings.appearanceTheme === 'liquid-glass'
  const cardStyle = fullTheme ? 'liquid' : settings.profile.cardStyle
  const supported = isLiquidGlassSupported(probe)
  const active = resolveEffectiveLiquidGlass(cardStyle, settings.visualEffects, probe, supported) === 'on'
  const effects = active ? 'standard' : resolveEffectiveVisualEffects(settings.visualEffects, probe)
  const lightweight = fullTheme && !active
  return { fullTheme, active, supported, lightweight, cardStyle, effects }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object'

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const cloneWorkspaceLayout = (layout = buildDefaultWorkspaceLayout()) =>
  JSON.parse(JSON.stringify(layout))

const hexToRgb = (hex: string) => {
  if (!hex || typeof hex !== 'string') return null
  const normalized = hex.replace('#', '').trim()
  if (normalized.length !== 6) return null
  const r = Number.parseInt(normalized.slice(0, 2), 16)
  const g = Number.parseInt(normalized.slice(2, 4), 16)
  const b = Number.parseInt(normalized.slice(4, 6), 16)
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null
  return { r, g, b }
}

const makeRgba = (hex: string, alpha: number) => {
  const rgb = hexToRgb(hex)
  if (!rgb) return `rgba(59, 130, 246, ${alpha})`
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`
}

const normalizeProfile = (profile: Partial<UiSettingsProfile> | null | undefined = {}) => {
  const base = { ...SYSTEM_UI_SETTINGS.profile }
  const next: UiSettingsProfile = { ...base, ...(profile || {}) }
  if (!CARD_STYLES.includes(next.cardStyle)) next.cardStyle = base.cardStyle
  if (!NAV_STYLES.includes(next.navStyle)) next.navStyle = base.navStyle
  if (!DENSITY_STYLES.includes(next.density)) next.density = base.density
  if (!ICON_STYLES.includes(next.iconStyle)) next.iconStyle = base.iconStyle
  if (!DECOR_STYLES.includes(next.decor)) next.decor = base.decor
  return next
}

const isProfileEqual = (a: UiSettingsProfile, b: UiSettingsProfile) =>
  CARD_STYLES.includes(a.cardStyle) &&
  NAV_STYLES.includes(a.navStyle) &&
  DENSITY_STYLES.includes(a.density) &&
  ICON_STYLES.includes(a.iconStyle) &&
  DECOR_STYLES.includes(a.decor) &&
  a.cardStyle === b.cardStyle &&
  a.navStyle === b.navStyle &&
  a.density === b.density &&
  a.iconStyle === b.iconStyle &&
  a.decor === b.decor

const normalizeOrderedKeys = <T extends string>(rawList: unknown, defaults: readonly T[]): T[] => {
  const seen = new Set<string>()
  const output: T[] = []
  ;(Array.isArray(rawList) ? rawList : []).forEach((item) => {
    const key = String(item || '').trim()
    if (!key || !(defaults as readonly string[]).includes(key) || seen.has(key)) return
    seen.add(key)
    output.push(key as T)
  })
  defaults.forEach((key) => {
    if (seen.has(key)) return
    seen.add(key)
    output.push(key)
  })
  return output
}

/**
 * #1110 布局迁移：给分记录独立模块（grade_distribution）上线前，老版本保存的
 * `moduleOrder` 里没有该 id。若保存值是数组且缺失该 id：
 * - 含 `grades`：插入到 `grades` 之后（用户自定义顺序语义不变）；
 * - 不含 `grades`：不做插入，交给默认合并（缺省顺序补全）兜底。
 * 已含该 id（新版本已保存）或非数组（新装 / 无布局）时原样返回，迁移幂等。
 */
const migrateModuleOrderForGradeDistribution = (rawModuleOrder: unknown): unknown => {
  if (!Array.isArray(rawModuleOrder)) return rawModuleOrder
  if (rawModuleOrder.includes('grade_distribution')) return rawModuleOrder
  const gradesIndex = rawModuleOrder.indexOf('grades')
  if (gradesIndex === -1) return rawModuleOrder
  const next = [...rawModuleOrder]
  next.splice(gradesIndex + 1, 0, 'grade_distribution')
  return next
}

const normalizeWorkspaceLayout = (raw: unknown): WorkspaceLayout => {
  const base = buildDefaultWorkspaceLayout()
  if (!isRecord(raw)) return base
  const homeRaw = isRecord(raw.home) ? raw.home : {}
  const notificationsRaw = isRecord(raw.notifications) ? raw.notifications : {}

  return {
    version: 1,
    home: {
      widgetsOrder: normalizeOrderedKeys(
        homeRaw.widgetsOrder,
        [...HOME_WIDGET_ORDER_DEFAULT]
      ),
      moduleOrder: normalizeOrderedKeys(
        migrateModuleOrderForGradeDistribution(homeRaw.moduleOrder),
        [...HOME_MODULE_ORDER_DEFAULT]
      )
    },
    notifications: {
      cardsOrder: normalizeOrderedKeys(
        notificationsRaw.cardsOrder,
        [...NOTIFICATION_CARD_ORDER_DEFAULT]
      )
    }
  }
}

const normalizeSettings = (raw: unknown): UiSettingsState => {
  const base = {
    ...SYSTEM_UI_SETTINGS,
    profile: { ...SYSTEM_UI_SETTINGS.profile },
    workspaceLayout: cloneWorkspaceLayout(SYSTEM_UI_SETTINGS.workspaceLayout)
  }
  if (!isRecord(raw)) return base

  const merged: UiSettingsState = {
    ...base,
    ...(raw as Partial<UiSettingsState>),
    profile: normalizeProfile(raw.profile as Partial<UiSettingsProfile> | undefined),
    workspaceLayout: normalizeWorkspaceLayout(raw.workspaceLayout)
  }

  merged.appearanceTheme = raw.appearanceTheme === 'liquid-glass' ? 'liquid-glass' : 'classic'
  // 旧版日程首页已经下线。只迁移布局，保留用户的动效、常用项和主题。
  if (raw.homeLayout === 'timeline') merged.homeLayout = 'glance'
  else if (!HOME_LAYOUTS.includes(merged.homeLayout)) merged.homeLayout = base.homeLayout
  if (!hasUiPreset(merged.preset)) {
    merged.preset = base.preset
  }
  merged.customCss = typeof merged.customCss === 'string' ? merged.customCss : ''
  merged.customJs = typeof merged.customJs === 'string' ? merged.customJs : ''
  merged.surfaceOpacity = clamp(Number(merged.surfaceOpacity) || base.surfaceOpacity, 0.5, 1)
  merged.borderOpacity = clamp(Number(merged.borderOpacity) || base.borderOpacity, 0.05, 0.8)
  merged.radiusScale = clamp(Number(merged.radiusScale) || base.radiusScale, 0.7, 1.6)
  merged.fontScale = clamp(Number(merged.fontScale) || base.fontScale, 0.82, 1.2)
  merged.spaceScale = clamp(Number(merged.spaceScale) || base.spaceScale, 0.82, 1.2)
  merged.motionScale = clamp(Number(merged.motionScale) || base.motionScale, 0.2, 1.3)
  merged.scheduleCourseCardStyle = SCHEDULE_COURSE_CARD_STYLES.includes(
    merged.scheduleCourseCardStyle
  )
    ? merged.scheduleCourseCardStyle
    : base.scheduleCourseCardStyle
  merged.scheduleViewMode = SCHEDULE_VIEW_MODES.includes(merged.scheduleViewMode)
    ? merged.scheduleViewMode
    : base.scheduleViewMode
  merged.scheduleConflictDisplayMode = SCHEDULE_CONFLICT_DISPLAY_MODES.includes(
    merged.scheduleConflictDisplayMode
  )
    ? merged.scheduleConflictDisplayMode
    : base.scheduleConflictDisplayMode
  merged.startupPage = STARTUP_PAGES.includes(merged.startupPage)
    ? merged.startupPage
    : base.startupPage
  merged.splashEnabled = typeof merged.splashEnabled === 'boolean' ? merged.splashEnabled : base.splashEnabled
  merged.visualEffects = (VISUAL_EFFECTS_MODES as readonly string[]).includes(
    String(merged.visualEffects || '')
  )
    ? (merged.visualEffects as VisualEffectsMode)
    : base.visualEffects
  merged.profile = normalizeProfile(merged.profile)
  merged.workspaceLayout = normalizeWorkspaceLayout(merged.workspaceLayout)
  return merged
}

const loadStoredSettings = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    return JSON.parse(raw)
  } catch {
    return null
  }
}

const storeSettings = (settings: UiSettingsState) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // ignore storage failures
  }
}

const applyCustomCode = (settings: UiSettingsState) => {
  if (typeof document === 'undefined') return

  const cssId = 'custom-theme-css'
  const jsId = 'custom-theme-js'
  const cssEl = document.getElementById(cssId)
  const jsEl = document.getElementById(jsId)

  if (settings.customCss) {
    const styleEl = cssEl || document.createElement('style')
    styleEl.id = cssId
    styleEl.textContent = settings.customCss
    if (!cssEl) document.head.appendChild(styleEl)
  } else {
    cssEl?.remove()
  }

  // 合规构建禁止注入自定义 JS（即使设置/云同步带回 customJs）
  if (settings.customJs && isCustomJavaScriptAllowed()) {
    jsEl?.remove()
    const scriptEl = document.createElement('script')
    scriptEl.id = jsId
    scriptEl.type = 'text/javascript'
    scriptEl.textContent = settings.customJs
    document.body.appendChild(scriptEl)
  } else {
    jsEl?.remove()
  }
}

const applyUiSettings = (settings: UiSettingsState) => {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const currentPreset = UI_PRESETS[hasUiPreset(settings.preset) ? settings.preset : SYSTEM_UI_SETTINGS.preset]
  // 夜晚模式开关与暗色分类预设都应注入暗色语义 token（内联变量优先级高于 dark-mode.css）
  const isDark = currentPreset?.category === 'dark' || isNightModeEnabled()
  const textColor = isDark ? DARK_UI_TEXT : settings.text
  const mutedColor = isDark ? DARK_UI_MUTED : settings.muted
  const { fullTheme, active, supported, lightweight, cardStyle, effects: effectiveVisualEffects } = resolveAppearance(settings)
  const effectiveLiquidGlass = active ? 'on' : 'off'
  const bgGradient = fullTheme
    ? 'var(--lg-scene)'
    : isDark ? DARK_UI_BG_GRADIENT : settings.background

  const surface = isDark
    ? `rgba(15, 23, 42, ${settings.surfaceOpacity})`
    : `rgba(255, 255, 255, ${settings.surfaceOpacity})`
  const border = isDark
    ? `rgba(148, 163, 184, ${Math.max(0.14, settings.borderOpacity)})`
    : `rgba(148, 163, 184, ${settings.borderOpacity})`
  const backBtnBg = isDark ? 'rgba(15, 23, 42, 0.82)' : 'rgba(255, 255, 255, 0.95)'
  const backBtnText = isDark ? '#e2e8f0' : '#0f172a'
  const backBtnBorder = isDark ? 'rgba(148, 163, 184, 0.34)' : 'rgba(15, 23, 42, 0.16)'
  const backBtnShadow = isDark
    ? '0 8px 18px rgba(2, 6, 23, 0.42)'
    : '0 8px 18px rgba(15, 23, 42, 0.18)'
  const backBtnHoverBg = isDark ? 'rgba(30, 41, 59, 0.9)' : '#ffffff'

  root.style.setProperty('--ui-primary', settings.primary)
  root.style.setProperty('--ui-secondary', settings.secondary)
  root.style.setProperty('--ui-primary-soft', makeRgba(settings.primary, 0.12))
  root.style.setProperty('--ui-primary-soft-strong', makeRgba(settings.primary, 0.22))
  root.style.setProperty('--ui-bg-gradient', bgGradient)
  root.style.setProperty('--ui-text', textColor)
  root.style.setProperty('--ui-muted', mutedColor)
  root.style.setProperty('--ui-surface', surface)
  root.style.setProperty('--ui-surface-border', border)
  root.style.setProperty('--ui-radius-scale', String(settings.radiusScale))
  root.style.setProperty('--ui-font-scale', String(settings.fontScale))
  root.style.setProperty('--ui-space-scale', String(settings.spaceScale))

  const effectiveMotionScale =
    effectiveVisualEffects === 'reduced'
      ? Math.min(settings.motionScale, 0.35)
      : settings.motionScale
  root.style.setProperty('--ui-motion-scale', String(effectiveMotionScale))
  root.style.setProperty('--ui-danger', settings.danger)
  root.style.setProperty('--ui-success', settings.success)
  root.style.setProperty('--ui-back-btn-bg', backBtnBg)
  root.style.setProperty('--ui-back-btn-text', backBtnText)
  root.style.setProperty('--ui-back-btn-border', backBtnBorder)
  root.style.setProperty('--ui-back-btn-shadow', backBtnShadow)
  root.style.setProperty('--ui-back-btn-hover-bg', backBtnHoverBg)

  root.style.setProperty('--primary-color', settings.primary)
  root.style.setProperty('--secondary-color', settings.secondary)
  root.style.setProperty('--bg-gradient', bgGradient)
  root.style.setProperty('--glass-bg', surface)
  root.style.setProperty('--glass-border', border)
  root.style.setProperty('--text-color', textColor)

  const omitBlur = lightweight || effectiveVisualEffects === 'reduced'
  const backdropBlur = omitBlur ? '0px' : '12px'
  const backdropBlurStrong = omitBlur ? '0px' : '16px'
  const cardBg = isDark ? 'rgba(30, 41, 59, 0.92)' : 'rgba(255, 255, 255, 0.94)'
  const surfaceElevated = isDark ? '#1e293b' : '#ffffff'

  root.style.setProperty('--ui-backdrop-blur', backdropBlur)
  root.style.setProperty('--ui-backdrop-blur-strong', backdropBlurStrong)
  root.style.setProperty('--ui-card-bg', cardBg)
  root.style.setProperty('--ui-surface-elevated', surfaceElevated)
  root.style.setProperty('--lg-blur', effectiveLiquidGlass === 'on' ? '14px' : backdropBlur)
  root.style.setProperty('--lg-blur-strong', effectiveLiquidGlass === 'on' ? '18px' : backdropBlurStrong)
  root.style.setProperty('--lg-saturate', effectiveLiquidGlass === 'on' ? '195%' : '130%')

  root.setAttribute('data-theme', settings.preset)
  root.setAttribute('data-ui-appearance', settings.appearanceTheme)
  root.setAttribute('data-ui-card', cardStyle)
  root.setAttribute('data-ui-nav', settings.profile.navStyle)
  root.setAttribute('data-ui-density', settings.profile.density)
  root.setAttribute('data-ui-icon', settings.profile.iconStyle)
  root.setAttribute('data-ui-decor', settings.profile.decor)
  root.setAttribute('data-ui-effects-mode', settings.visualEffects)
  root.setAttribute('data-ui-effects', effectiveVisualEffects)
  root.setAttribute('data-ui-liquid', effectiveLiquidGlass)
  root.setAttribute('data-ui-liquid-supported', supported ? '1' : '0')
  liquidState.supported = supported
  liquidState.active = active

  applyCustomCode(settings)
}

const flushUiSettings = () => {
  const normalized = normalizeSettings(state)
  const stateRecord = state as Record<string, unknown>
  for (const key of Object.keys(normalized)) {
    if (key === 'profile' || key === 'workspaceLayout') continue
    if (stateRecord[key] !== normalized[key as keyof UiSettingsState]) {
      stateRecord[key] = normalized[key as keyof UiSettingsState]
    }
  }
  if (!isProfileEqual(normalized.profile, state.profile)) {
    state.profile = { ...normalized.profile }
  }
  const nextLayoutText = JSON.stringify(normalized.workspaceLayout)
  const prevLayoutText = JSON.stringify(state.workspaceLayout)
  if (nextLayoutText !== prevLayoutText) {
    state.workspaceLayout = cloneWorkspaceLayout(normalized.workspaceLayout)
  }
  storeSettings(normalized)
  applyUiSettings(normalized)
}

const state = reactive(normalizeSettings(loadStoredSettings()))

let initialized = false
let scope = null

const initUiSettings = () => {
  if (initialized) return
  initialized = true

  if (typeof window !== 'undefined') {
    window.addEventListener(NIGHT_MODE_CHANGED_EVENT, () => {
      applyUiSettings(normalizeSettings(state))
    })
    if (typeof window.matchMedia === 'function') {
      const onDisplayPreferenceChange = () => {
        if (state.visualEffects === 'auto' || state.appearanceTheme === 'liquid-glass' || state.profile.cardStyle === 'liquid') {
          applyUiSettings(normalizeSettings(state))
        }
      }
      for (const condition of ['(prefers-reduced-motion: reduce)', OPAQUE_SURFACES_QUERY]) {
        const query = window.matchMedia(condition)
        if (typeof query.addEventListener === 'function') {
          query.addEventListener('change', onDisplayPreferenceChange)
        } else if (typeof query.addListener === 'function') {
          query.addListener(onDisplayPreferenceChange)
        }
      }
    }
  }

  scope = effectScope()
  scope.run(() => {
    flushUiSettings()
    watch(() => state.primary, syncWidgetThemeColor, { immediate: true })
    watch(() => state.preset, applyThemePreset)
    watch(state, flushUiSettings, { deep: true })
  })
}

const useUiSettings = () => state

const applyPalette = (presetKey: string) => {
  if (!hasUiPreset(presetKey)) return
  const preset = UI_PRESETS[presetKey]
  state.preset = presetKey
  state.primary = preset.primary
  state.secondary = preset.secondary
  state.background = preset.background
  state.text = preset.text
  state.muted = preset.muted
  return preset
}

// A legacy dark palette overrides the light/system switch. Let the user
// release that override without resetting their motion, spacing or layout.
const restoreDefaultPalette = () => { applyPalette(SYSTEM_UI_SETTINGS.preset) }

const applyPreset = (presetKey: string) => {
  const preset = applyPalette(presetKey)
  if (!preset) return
  if (typeof preset.surfaceOpacity === 'number') state.surfaceOpacity = preset.surfaceOpacity
  if (typeof preset.borderOpacity === 'number') state.borderOpacity = preset.borderOpacity
  if (typeof preset.radiusScale === 'number') state.radiusScale = preset.radiusScale
  if (typeof preset.fontScale === 'number') state.fontScale = preset.fontScale
  if (typeof preset.spaceScale === 'number') state.spaceScale = preset.spaceScale
  if (typeof preset.motionScale === 'number') state.motionScale = preset.motionScale
}

const resetUiSettings = () => {
  Object.assign(state, normalizeSettings(SYSTEM_UI_SETTINGS))
  flushUiSettings()
}

const applyUiSettingsSnapshot = (raw: unknown) => {
  const normalized = normalizeSettings(raw)
  Object.assign(state, normalized)
  state.profile = { ...normalized.profile }
  state.workspaceLayout = cloneWorkspaceLayout(normalized.workspaceLayout)
  flushUiSettings()
}

export {
  initUiSettings,
  useUiSettings,
  applyPreset,
  restoreDefaultPalette,
  resetUiSettings,
  applyUiSettingsSnapshot,
  applyUiSettings,
  flushUiSettings,
  normalizeWorkspaceLayout,
  cloneWorkspaceLayout,
  normalizeSettings,
  resolveEffectiveVisualEffects,
  resolveEffectiveLiquidGlass,
  isLiquidGlassSupported,
  UI_PRESETS
}
