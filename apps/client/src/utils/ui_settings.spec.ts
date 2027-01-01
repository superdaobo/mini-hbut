import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  initUiSettings,
  applyUiSettings,
  applyPreset,
  restoreDefaultPalette,
  useUiSettings,
  isLiquidGlassSupported,
  normalizeSettings,
  resolveAppearance,
  useLiquidGlassState,
  resolveEffectiveVisualEffects
} from './ui_settings'

const syncWidgetThemeColor = vi.hoisted(() => vi.fn())
vi.mock('./widgetAppearance', () => ({ syncWidgetThemeColor, syncWidgetThemeMode: vi.fn() }))

describe('applyUiSettings night mode isolation', () => {
  it('keeps home layout independent from glass, workspace order and motion', () => {
    for (const homeLayout of ['glance', 'pocket', 'compact']) {
      const raw = { homeLayout, appearanceTheme: 'liquid-glass', motionScale: 1.1,
        workspaceLayout: { home: { widgetsOrder: ['module_grid', 'today_panel'] } } }
      const updated = normalizeSettings(normalizeSettings(raw))
      expect(updated).toMatchObject(raw)
      expect(normalizeSettings({ ...updated, appearanceTheme: 'classic' }).homeLayout).toBe(homeLayout)
    }
    expect(normalizeSettings({ homeLayout: 'unknown' }).homeLayout).toBe('compact')
    expect(normalizeSettings({}).homeLayout).toBe('compact')
  })

  it('migrates the retired timeline without resetting other preferences', () => {
    const raw = { homeLayout: 'timeline', appearanceTheme: 'liquid-glass', motionScale: 1.1,
      workspaceLayout: { home: { widgetsOrder: ['module_grid', 'today_panel'] } } }
    const migrated = normalizeSettings(raw)
    expect(migrated).toMatchObject({ ...raw, homeLayout: 'glance' })
    expect(normalizeSettings(migrated)).toEqual(migrated)
  })

  let attributes: Record<string, string>
  let stored: Record<string, string>
  let mockRoot: {
    style: { setProperty: ReturnType<typeof vi.fn> }
    classList: { add: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn>; contains: ReturnType<typeof vi.fn> }
    setAttribute: ReturnType<typeof vi.fn>
  }

  beforeEach(() => {
    attributes = {}
    stored = {}
    mockRoot = {
      style: { setProperty: vi.fn() },
      classList: { add: vi.fn(), remove: vi.fn(), contains: vi.fn(() => false) },
      setAttribute: vi.fn((key: string, value: string) => {
        attributes[key] = value
      })
    }

    globalThis.document = {
      documentElement: mockRoot,
      getElementById: vi.fn(() => null),
      createElement: vi.fn(() => ({
        id: '',
        type: '',
        textContent: '',
        remove: vi.fn()
      })),
      head: { appendChild: vi.fn() },
      body: { appendChild: vi.fn() }
    } as unknown as Document

    globalThis.localStorage = {
      getItem: (key: string) => stored[key] ?? null,
      setItem: (key: string, value: string) => {
        stored[key] = value
      },
      removeItem: (key: string) => {
        delete stored[key]
      },
      clear: () => {
        stored = {}
      },
      key: vi.fn(),
      length: 0
    } as unknown as Storage
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
    delete (globalThis as { document?: Document }).document
    delete (globalThis as { localStorage?: Storage }).localStorage
  })

  it('migrates a pre-theme dock once without overriding an explicit theme', () => {
    const legacy = normalizeSettings({ profile: { cardStyle: 'liquid', navStyle: 'compact', decor: 'grain' } })
    expect(legacy.appearanceTheme).toBe('liquid-glass')
    expect(legacy.profile).toEqual({ navStyle: 'compact', density: 'balanced' })
    expect(normalizeSettings(legacy)).toEqual(legacy)
    for (const appearanceTheme of [null, 'classic', 'future', 1]) {
      const settings = normalizeSettings({ appearanceTheme, profile: { cardStyle: 'liquid' } })
      expect(settings.appearanceTheme).toBe('classic')
      expect(settings.profile).toEqual(normalizeSettings({}).profile)
      expect(resolveAppearance(settings, { supportsBackdropFilter: true })).toMatchObject({
        active: false, fullTheme: false, lightweight: false
      })
    }
    expect(normalizeSettings({ preset: 'constructor' }).preset).toBe('campus_blue')
  })

  it('leaves layout, motion and night preference intact when releasing a legacy dark palette', () => {
    const settings = useUiSettings()
    const saved = { ...settings }
    try {
      applyPreset('graphite_night')
      settings.homeLayout = 'glance'
      settings.motionScale = 1.1
      settings.appearanceTheme = 'liquid-glass'
      const previous = { ...settings }
      restoreDefaultPalette()
      const expected = normalizeSettings({})
      expect(settings).toEqual({
        ...previous, preset: expected.preset, primary: expected.primary, secondary: expected.secondary,
        background: expected.background, text: expected.text, muted: expected.muted
      })
      expect(stored.hbu_theme_mode).toBeUndefined()
    } finally {
      Object.assign(settings, saved)
    }
  })

  it('applies a reversible glass theme without altering motion, palette or personal layout', () => {
    const original = normalizeSettings({
      background: '#ffffff', primary: '#551122', motionScale: 1.2,
      profile: { navStyle: 'compact', density: 'comfortable' },
      workspaceLayout: { home: { widgetsOrder: ['module_grid', 'today_panel'] } }
    })
    const glass = normalizeSettings({ ...original, appearanceTheme: 'liquid-glass' })
    applyUiSettings(glass)
    expect(attributes['data-ui-nav']).toBe('compact')
    expect(attributes['data-ui-appearance']).toBe('liquid-glass')
    expect(attributes['data-ui-liquid']).toBe('on')
    expect(useLiquidGlassState().active).toBe(true)
    expect(mockRoot.style.setProperty).toHaveBeenCalledWith('--ui-bg-gradient', 'var(--lg-scene)')
    const restored = normalizeSettings({ ...JSON.parse(JSON.stringify(glass)), appearanceTheme: 'classic' })
    expect(restored).toEqual(original)
    applyUiSettings(restored)
    expect(attributes['data-ui-density']).toBe('comfortable')
    expect(attributes['data-ui-liquid']).toBe('off')
    expect(useLiquidGlassState().active).toBe(false)
    expect(mockRoot.style.setProperty).toHaveBeenCalledWith('--ui-bg-gradient', '#ffffff')
  })

  it.each([
    { supportsBackdropFilter: false },
    { deviceMemory: 2, supportsBackdropFilter: true },
    { mobile: true, hardwareConcurrency: 2, supportsBackdropFilter: true },
    { prefersOpaqueSurfaces: true, supportsBackdropFilter: true },
    { prefersReducedMotion: true, supportsBackdropFilter: true }
  ])('keeps static glass and never forces refraction with %j', (probe) => {
    const requested = normalizeSettings({ appearanceTheme: 'liquid-glass', visualEffects: 'standard' })
    expect(resolveAppearance(requested, probe)).toMatchObject({ active: false, lightweight: true })
  })

  it('does not treat higher contrast as a request to change page animations', () => {
    const request = normalizeSettings({ appearanceTheme: 'liquid-glass', visualEffects: 'standard' })
    expect(resolveAppearance(request, { prefersOpaqueSurfaces: true })).toMatchObject({
      fullTheme: true, lightweight: true, active: false, effects: 'standard'
    })
  })

  it('keeps the selected theme in low-power mode without a blur or active lens', () => {
    applyUiSettings(normalizeSettings({ appearanceTheme: 'liquid-glass', visualEffects: 'reduced' }))
    expect(attributes['data-ui-appearance']).toBe('liquid-glass')
    expect(attributes['data-ui-liquid']).toBe('off')
    expect(mockRoot.style.setProperty).toHaveBeenCalledWith('--lg-blur', '0px')
    expect(mockRoot.style.setProperty).toHaveBeenCalledWith('--ui-backdrop-blur-strong', '0px')
  })

  it('应用任意 UI 预设时不应改写夜晚模式类名', () => {
    applyUiSettings(normalizeSettings({ preset: 'campus_blue' }))

    expect(attributes['data-theme']).toBe('campus_blue')
    expect(mockRoot.classList.add).not.toHaveBeenCalledWith('dark')
    expect(mockRoot.classList.remove).not.toHaveBeenCalledWith('dark')
    expect(stored.hbu_dark_mode).toBeUndefined()
  })

  it('应用暗色分类预设时也不应覆盖独立夜晚模式开关', () => {
    applyUiSettings(normalizeSettings({ preset: 'graphite_night' }))

    expect(attributes['data-theme']).toBe('graphite_night')
    expect(mockRoot.classList.add).not.toHaveBeenCalledWith('dark')
    expect(mockRoot.classList.remove).not.toHaveBeenCalledWith('dark')
    expect(stored.hbu_dark_mode).toBeUndefined()
  })

  it('夜晚模式开启时应注入暗色语义 token，即使用户选择的是亮色预设', () => {
    stored.hbu_dark_mode = '1'
    mockRoot.classList.contains = vi.fn((className: string) => className === 'dark')

    applyUiSettings(normalizeSettings({ preset: 'campus_blue' }))

    const setProperty = mockRoot.style.setProperty
    expect(setProperty).toHaveBeenCalledWith('--ui-text', '#e2e8f0')
    expect(setProperty).toHaveBeenCalledWith('--ui-muted', '#94a3b8')
    expect(setProperty).toHaveBeenCalledWith(
      '--ui-surface',
      expect.stringContaining('15, 23, 42')
    )
  })

  it('#856 scheduleViewMode 仅接受 all / courses / events，非法值回退 all', () => {
    expect(normalizeSettings({ scheduleViewMode: 'all' }).scheduleViewMode).toBe('all')
    expect(normalizeSettings({ scheduleViewMode: 'courses' }).scheduleViewMode).toBe('courses')
    expect(normalizeSettings({ scheduleViewMode: 'events' }).scheduleViewMode).toBe('events')
    expect(normalizeSettings({ scheduleViewMode: 'hidden' }).scheduleViewMode).toBe('all')
    expect(normalizeSettings({}).scheduleViewMode).toBe('all')
  })

  it('#1116 scheduleConflictDisplayMode 默认 merged，非法/旧配置回退 merged', () => {
    expect(normalizeSettings({}).scheduleConflictDisplayMode).toBe('merged')
    expect(
      normalizeSettings({ scheduleConflictDisplayMode: 'merged' }).scheduleConflictDisplayMode
    ).toBe('merged')
    expect(
      normalizeSettings({ scheduleConflictDisplayMode: 'side-by-side' })
        .scheduleConflictDisplayMode
    ).toBe('side-by-side')
    for (const invalid of ['side_by_side', 'both', '', 'MERGED', null, 0, {}]) {
      expect(
        normalizeSettings({ scheduleConflictDisplayMode: invalid as any })
          .scheduleConflictDisplayMode,
        String(invalid)
      ).toBe('merged')
    }
  })

  it('#1116 冲突显示偏好归一化不影响其它已有设置', () => {
    const normalized = normalizeSettings({
      scheduleCourseCardStyle: 'class',
      scheduleViewMode: 'events',
      scheduleConflictDisplayMode: 'side-by-side',
      preset: 'forest_mint'
    })
    expect(normalized.scheduleCourseCardStyle).toBe('class')
    expect(normalized.scheduleViewMode).toBe('events')
    expect(normalized.scheduleConflictDisplayMode).toBe('side-by-side')
    expect(normalized.preset).toBe('forest_mint')
  })

  it('定位到被过滤的安排时只临时显示全部，仍可主动保存全部', async () => {
    const { useScheduleMenu } = await import('../features/schedule/composables/useScheduleMenu')
    const menu = useScheduleMenu()
    for (const mode of ['events', 'courses']) {
      menu.setScheduleViewMode(mode)
      menu.revealTargetWeek()
      expect(menu.scheduleViewMode.value).toBe('all')
      expect(JSON.parse(stored.hbu_ui_settings_v2).scheduleViewMode).toBe(mode)
      menu.restoreViewMode()
      expect(menu.scheduleViewMode.value).toBe(mode)
    }
    menu.revealTargetWeek()
    menu.setScheduleViewMode('all')
    expect(JSON.parse(stored.hbu_ui_settings_v2).scheduleViewMode).toBe('all')
  })

  it('#1116 菜单 setter 切换后立即持久化（重启可恢复）', async () => {
    const { useScheduleMenu } = await import('../features/schedule/composables/useScheduleMenu')
    const menu = useScheduleMenu()

    menu.setScheduleConflictDisplayMode('side-by-side')
    expect(menu.scheduleConflictDisplayMode.value).toBe('side-by-side')
    let storedRaw = JSON.parse(stored.hbu_ui_settings_v2)
    expect(storedRaw.scheduleConflictDisplayMode).toBe('side-by-side')

    menu.setScheduleConflictDisplayMode('merged')
    expect(menu.scheduleConflictDisplayMode.value).toBe('merged')
    storedRaw = JSON.parse(stored.hbu_ui_settings_v2)
    expect(storedRaw.scheduleConflictDisplayMode).toBe('merged')
  })

  it('#1445 visualEffects 仅接受 auto / standard / reduced，非法值回退 auto', () => {
    expect(normalizeSettings({}).visualEffects).toBe('auto')
    expect(normalizeSettings({ visualEffects: 'standard' }).visualEffects).toBe('standard')
    expect(normalizeSettings({ visualEffects: 'reduced' }).visualEffects).toBe('reduced')
    for (const invalid of ['off', 'high', '', null, 123, {}]) {
      expect(normalizeSettings({ visualEffects: invalid as any }).visualEffects).toBe('auto')
    }
  })

  it('#1445 resolveEffectiveVisualEffects 在 auto 模式下识别低配/旧版 Android WebView 与减弱动效', () => {
    expect(resolveEffectiveVisualEffects('reduced', { deviceMemory: 16 })).toBe('reduced')
    expect(resolveEffectiveVisualEffects('standard', { deviceMemory: 2, prefersReducedMotion: true })).toBe('standard')
    expect(resolveEffectiveVisualEffects('auto', { prefersReducedMotion: true })).toBe('reduced')
    expect(resolveEffectiveVisualEffects('auto', { deviceMemory: 4 })).toBe('reduced')
    expect(resolveEffectiveVisualEffects('auto', { mobile: true, hardwareConcurrency: 4 })).toBe('reduced')
    expect(
      resolveEffectiveVisualEffects('auto', {
        mobile: true,
        deviceMemory: 8,
        hardwareConcurrency: 8,
        userAgent: 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/96.0.4664.45 Mobile Safari/537.36'
      })
    ).toBe('reduced')
    expect(
      resolveEffectiveVisualEffects('auto', {
        mobile: false,
        deviceMemory: 8,
        hardwareConcurrency: 4,
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0'
      })
    ).toBe('standard')
  })

  it('#1445 applyUiSettings 在 reduced 模式下写入 data-ui-effects=reduced 并收紧模糊与动效变量', () => {
    applyUiSettings(normalizeSettings({ visualEffects: 'reduced', motionScale: 1 }))

    expect(attributes['data-ui-effects-mode']).toBe('reduced')
    expect(attributes['data-ui-effects']).toBe('reduced')
    expect(mockRoot.style.setProperty).toHaveBeenCalledWith('--ui-backdrop-blur', '0px')
    expect(mockRoot.style.setProperty).toHaveBeenCalledWith('--ui-backdrop-blur-strong', '0px')
    expect(mockRoot.style.setProperty).toHaveBeenCalledWith('--ui-motion-scale', '0.35')
    expect(attributes['data-ui-liquid']).toBe('off')
  })

  it('液态玻璃兼容基线放行荣耀 V30 Pro 级设备，并拒绝更老机型与缺失 backdrop-filter 环境', () => {
    // 荣耀 V30 Pro：麒麟 990 / 8GB / 8 核 / Android 12 / Huawei WebView 114
    expect(
      isLiquidGlassSupported({
        mobile: true,
        deviceMemory: 8,
        hardwareConcurrency: 8,
        supportsBackdropFilter: true,
        userAgent: 'Mozilla/5.0 (Linux; Android 12; OXF-AN10) AppleWebKit/537.36 Chrome/114.0.5735.196 Mobile Safari/537.36'
      })
    ).toBe(true)
    // 部分 Android WebView 隐私桶把 6~8GB 上报为 4GB，只要核心/内核达标同样放行
    expect(
      isLiquidGlassSupported({
        mobile: true,
        deviceMemory: 4,
        hardwareConcurrency: 8,
        supportsBackdropFilter: true,
        userAgent: 'Mozilla/5.0 (Linux; Android 12; OXF-AN10) AppleWebKit/537.36 Chrome/114.0.5735.196 Mobile Safari/537.36'
      })
    ).toBe(true)
    // 更老机型：<4GB 内存 / 旧 WebView <110 / <4 核 / iOS 14 / 无 backdrop-filter / 减弱动态效果直接不兼容
    expect(isLiquidGlassSupported({ mobile: true, deviceMemory: 2, hardwareConcurrency: 8, supportsBackdropFilter: true })).toBe(false)
    expect(isLiquidGlassSupported({ mobile: true, deviceMemory: 4, hardwareConcurrency: 2, supportsBackdropFilter: true })).toBe(false)
    expect(
      isLiquidGlassSupported({
        mobile: true,
        deviceMemory: 8,
        hardwareConcurrency: 8,
        supportsBackdropFilter: true,
        userAgent: 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/96.0.4664.45 Mobile Safari/537.36'
      })
    ).toBe(false)
    expect(
      isLiquidGlassSupported({
        mobile: true,
        supportsBackdropFilter: true,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 14_8 like Mac OS X) AppleWebKit/605.1.15'
      })
    ).toBe(false)
    expect(isLiquidGlassSupported({ supportsBackdropFilter: false })).toBe(false)
    expect(isLiquidGlassSupported({ prefersReducedMotion: true, supportsBackdropFilter: true })).toBe(false)
  })

  it('only enables live glass when the theme, device and power setting allow it', () => {
    const honorProbe = {
      mobile: true,
      deviceMemory: 8,
      hardwareConcurrency: 8,
      supportsBackdropFilter: true,
      userAgent: 'Mozilla/5.0 (Linux; Android 12; OXF-AN10) AppleWebKit/537.36 Chrome/114.0.5735.196 Mobile Safari/537.36'
    }
    const legacyProbe = {
      mobile: true,
      deviceMemory: 2,
      hardwareConcurrency: 4,
      supportsBackdropFilter: true,
      userAgent: 'Mozilla/5.0 (Linux; Android 9) AppleWebKit/537.36 Chrome/89.0.4389.105 Mobile Safari/537.36'
    }
    const glass = normalizeSettings({ appearanceTheme: 'liquid-glass' })
    expect(resolveAppearance(glass, honorProbe).active).toBe(true)
    expect(resolveAppearance({ ...glass, visualEffects: 'reduced' }, honorProbe).active).toBe(false)
    expect(resolveAppearance(glass, legacyProbe).active).toBe(false)
    expect(resolveAppearance(normalizeSettings({}), honorProbe).active).toBe(false)
    applyUiSettings(glass)
    expect(attributes['data-ui-liquid']).toBe('on')
    expect(attributes['data-ui-liquid-supported']).toBe('1')
  })

  it('does not refresh the widget when only the home layout, density or transparency changes', async () => {
    const { nextTick } = await import('vue')
    const events: Record<string, () => void> = {}
    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      matchMedia: (key: string) => ({
        matches: false, addEventListener: (_: string, fn: () => void) => { events[key] = fn }
      })
    })
    initUiSettings()
    const settings = useUiSettings()
    expect(syncWidgetThemeColor.mock.calls[0]?.[0]).toBe(settings.primary)
    settings.homeLayout = 'pocket'
    await nextTick()
    settings.profile.density = 'compact'
    settings.appearanceTheme = 'liquid-glass'
    await nextTick()
    Object.values(events).forEach(notify => notify())
    expect(syncWidgetThemeColor).toHaveBeenCalledTimes(1)
    settings.primary = '#224466'
    await nextTick()
    expect(syncWidgetThemeColor).toHaveBeenCalledTimes(2)
    expect(syncWidgetThemeColor.mock.calls[1]?.[0]).toBe('#224466')
  })
})
