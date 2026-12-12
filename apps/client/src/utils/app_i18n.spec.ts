/**
 * #773 轻量多语言模块单元测试。
 * 覆盖：默认值、非法存储值回落、setLocale 持久化 + 事件派发、t() 回落链。
 *
 * 说明：vitest 全局环境为 node（无 localStorage/window），且模块持有
 * 模块级状态（currentLocale），因此参照 night_mode.spec 的做法：
 * stub localStorage/window + vi.resetModules 动态 import，保证用例互不污染。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as AppI18nModule from './app_i18n'

type AppI18n = typeof AppI18nModule

const storageMap = new Map<string, string>()
const stubStorage = {
  getItem: (key: string) => storageMap.get(key) ?? null,
  setItem: (key: string, value: string) => {
    storageMap.set(key, String(value))
  },
  removeItem: (key: string) => {
    storageMap.delete(key)
  },
  clear: () => storageMap.clear(),
  key: (index: number) => Array.from(storageMap.keys())[index] ?? null,
  length: 0
}

const loadModule = async (): Promise<AppI18n> => {
  vi.resetModules()
  return (await import('./app_i18n')) as AppI18n
}

describe('app_i18n（#773 语言偏好）', () => {
  beforeEach(() => {
    storageMap.clear()
    ;(globalThis as { localStorage?: Storage }).localStorage = stubStorage as unknown as Storage
    ;(globalThis as { window?: unknown }).window = {
      dispatchEvent: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }
  })

  afterEach(() => {
    vi.clearAllMocks()
    delete (globalThis as { localStorage?: unknown }).localStorage
    delete (globalThis as { window?: unknown }).window
  })

  it('默认语言为 zh-CN，存储无值时 getLocale 返回默认', async () => {
    const i18n = await loadModule()

    expect(i18n.DEFAULT_LOCALE).toBe('zh-CN')
    expect(i18n.getLocale()).toBe('zh-CN')
  })

  it('模块加载时读取存储：合法值生效，非法/损坏值回落 zh-CN', async () => {
    // 合法值
    storageMap.set('hbu_app_locale', 'en')
    expect((await loadModule()).getLocale()).toBe('en')

    storageMap.set('hbu_app_locale', 'ja')
    expect((await loadModule()).getLocale()).toBe('ja')

    // 非法值（外部写坏的数据）
    storageMap.set('hbu_app_locale', 'fr-FR')
    expect((await loadModule()).getLocale()).toBe('zh-CN')

    storageMap.set('hbu_app_locale', '{"malformed')
    expect((await loadModule()).getLocale()).toBe('zh-CN')
  })

  it('resolveLocale：非法/空值回落 zh-CN，合法值原样通过', async () => {
    const i18n = await loadModule()

    expect(i18n.resolveLocale('en')).toBe('en')
    expect(i18n.resolveLocale('ja')).toBe('ja')
    expect(i18n.resolveLocale('zh-CN')).toBe('zh-CN')
    expect(i18n.resolveLocale(null)).toBe('zh-CN')
    expect(i18n.resolveLocale('')).toBe('zh-CN')
    expect(i18n.resolveLocale('fr-FR')).toBe('zh-CN')
    expect(i18n.resolveLocale(123)).toBe('zh-CN')
  })

  it('setLocale 持久化到 hbu_app_locale 并派发 hbu-locale-changed 事件', async () => {
    const i18n = await loadModule()

    const dispatch = vi.fn()
    ;(globalThis as { window?: unknown }).window = {
      dispatchEvent: dispatch,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }

    i18n.setLocale('en')

    expect(storageMap.get('hbu_app_locale')).toBe('en')
    expect(i18n.getLocale()).toBe('en')
    expect(dispatch).toHaveBeenCalledTimes(1)
    const event = dispatch.mock.calls[0][0] as CustomEvent
    expect(event.type).toBe('hbu-locale-changed')
    expect(event.detail).toEqual({ locale: 'en' })
  })

  it('setLocale 对非法入参回落默认值（不写入垃圾数据）', async () => {
    const i18n = await loadModule()

    // @ts-expect-error 故意传入非法值验证兜底
    i18n.setLocale('xx-YY')

    expect(i18n.getLocale()).toBe('zh-CN')
    expect(storageMap.get('hbu_app_locale')).toBe('zh-CN')
  })

  it('t()：当前 locale 取词，切换后即时生效', async () => {
    const i18n = await loadModule()

    expect(i18n.t('settings.title')).toBe('设置中心')
    // #993：非默认语言字典按需加载，切换后需等待字典就绪
    i18n.setLocale('en')
    await i18n.ensureLocaleMessages('en')
    expect(i18n.t('settings.title')).toBe('Settings')
    expect(i18n.t('tab.home')).toBe('Home')

    i18n.setLocale('ja')
    await i18n.ensureLocaleMessages('ja')
    expect(i18n.t('settings.title')).toBe('設定センター')
    expect(i18n.t('tab.home')).toBe('ホーム')
  })

  it('#993 非默认语言字典按需加载：未就绪时回落默认语言，加载后就地填充且幂等', async () => {
    const i18n = await loadModule()

    // 初始只有默认语言静态就绪
    expect(i18n.isLocaleMessagesLoaded('zh-CN')).toBe(true)
    expect(i18n.isLocaleMessagesLoaded('en')).toBe(false)
    expect(i18n.messages.en).toEqual({})

    i18n.setLocale('en')
    // 加载完成前回落默认语言，保证永不空白
    expect(i18n.t('settings.title')).toBe('设置中心')

    await expect(i18n.ensureLocaleMessages('en')).resolves.toBe(true)
    expect(i18n.isLocaleMessagesLoaded('en')).toBe(true)
    expect(i18n.t('settings.title')).toBe('Settings')

    // 幂等：重复调用不再触发加载，也不改变结果
    await expect(i18n.ensureLocaleMessages('en')).resolves.toBe(true)
    expect(i18n.t('settings.title')).toBe('Settings')
    // 默认语言调用恒为就绪
    await expect(i18n.ensureLocaleMessages('zh-CN')).resolves.toBe(true)
  })

  it('t() 回落链：en 缺失 key → zh-CN 字典 → 仍缺失返回 key 本身', async () => {
    const i18n = await loadModule()

    await i18n.ensureLocaleMessages('en')
    i18n.setLocale('en')
    // 临时向 zh-CN 注入 en 缺失的 key，验证回落到 zh-CN 字典（用后清理）
    const probeKey = 'test.fallback.only-zh'
    i18n.messages['zh-CN'][probeKey] = '仅中文'
    try {
      expect(i18n.t(probeKey)).toBe('仅中文')
    } finally {
      delete i18n.messages['zh-CN'][probeKey]
    }
    // 双侧都不存在的 key → 返回 key 本身，保证永不空白
    expect(i18n.t('no.such.key')).toBe('no.such.key')
    // 清理后字典 key 集合恢复一致
    expect(Object.keys(i18n.messages['zh-CN'])).not.toContain(probeKey)
  })

  it('useLocale：监听 hbu-locale-changed 事件，locale ref 跟随更新', async () => {
    const i18n = await loadModule()

    const localeChangedHandlers: Array<(event: unknown) => void> = []
    ;(globalThis as { window?: unknown }).window = {
      dispatchEvent: vi.fn(),
      addEventListener: vi.fn((type: string, cb: (event: unknown) => void) => {
        if (type === 'hbu-locale-changed') localeChangedHandlers.push(cb)
      }),
      removeEventListener: vi.fn()
    }

    const { locale, t: tFn } = i18n.useLocale()
    expect(locale.value).toBe('zh-CN')

    // setLocale 更新模块状态 + 派发事件（本 stub 只记录监听器，手动回调验证跟随）
    i18n.setLocale('en')
    await i18n.ensureLocaleMessages('en')
    expect(localeChangedHandlers.length).toBeGreaterThan(0)
    localeChangedHandlers.forEach((cb) => cb({ detail: { locale: 'en' } }))
    expect(locale.value).toBe('en')
    // t() 内部读模块级状态，已按新语言取词
    expect(tFn('tab.me')).toBe('Me')
  })

  it('字典：zh-CN / en / ja 的 key 集合完全一致（防止漏翻译）', async () => {
    const i18n = await loadModule()

    // #993：非默认语言字典按需加载，断言前显式预热
    await i18n.ensureLocaleMessages('en')
    await i18n.ensureLocaleMessages('ja')
    const zhKeys = Object.keys(i18n.messages['zh-CN']).sort()
    const enKeys = Object.keys(i18n.messages.en).sort()
    const jaKeys = Object.keys(i18n.messages.ja).sort()
    expect(enKeys).toEqual(zhKeys)
    expect(jaKeys).toEqual(zhKeys)
  })

  // ── 以下为 #785 新增用例：字典拆分后的公开 API 兼容 + useI18n + DEV 缺 key 告警 ──

  it('#785 公开 API 兼容：常量/类型/re-export 与拆分前一致，messages 指向拆分字典', async () => {
    const i18n = await loadModule()
    await i18n.ensureLocaleMessages('en')
    await i18n.ensureLocaleMessages('ja')

    // 事件名/存储键/默认语言不变（SettingsView 与 App.vue 依赖）
    expect(i18n.APP_LOCALE_STORAGE_KEY).toBe('hbu_app_locale')
    expect(i18n.APP_LOCALE_CHANGED_EVENT).toBe('hbu-locale-changed')
    expect(i18n.DEFAULT_LOCALE).toBe('zh-CN')
    // messages 为拆分后的聚合字典（17 个既有 key + #785 公共组件 key 均可查）
    expect(i18n.messages['zh-CN']['app.name']).toBe('校园小助手')
    expect(i18n.messages.en['settings.title']).toBe('Settings')
    expect(i18n.messages.ja['settings.title']).toBe('設定センター')
    expect(i18n.messages['zh-CN']['common.empty.text']).toBe('暂无数据')
  })

  it('#785 useI18n：与 useLocale 返回结构一致，事件跟随 + t 取词即时生效', async () => {
    const i18n = await loadModule()

    const localeChangedHandlers: Array<(event: unknown) => void> = []
    ;(globalThis as { window?: unknown }).window = {
      dispatchEvent: vi.fn(),
      addEventListener: vi.fn((type: string, cb: (event: unknown) => void) => {
        if (type === 'hbu-locale-changed') localeChangedHandlers.push(cb)
      }),
      removeEventListener: vi.fn()
    }

    const viaUseI18n = i18n.useI18n()
    const viaUseLocale = i18n.useLocale()
    // useI18n 为 useLocale 的语义化别名（同底层函数，同一契约）
    expect(typeof viaUseI18n.t).toBe('function')
    expect(viaUseLocale.locale.value).toBe('zh-CN')

    viaUseI18n.locale.value = 'zh-CN'
    i18n.setLocale('en')
    await i18n.ensureLocaleMessages('en')
    localeChangedHandlers.forEach((cb) => cb({ detail: { locale: 'en' } }))
    expect(viaUseI18n.locale.value).toBe('en')
    expect(viaUseI18n.t('tab.home')).toBe('Home')
  })

  it('缓存视图的 computed 在字典到达后即时更新，组件之间共用并释放监听器', async () => {
    const win = new EventTarget()
    const add = vi.spyOn(win, 'addEventListener')
    const remove = vi.spyOn(win, 'removeEventListener')
    ;(globalThis as { window?: unknown }).window = win
    const i18n = await loadModule()
    const { computed, effectScope } = await import('vue')
    const a = effectScope()
    const b = effectScope()
    const title = a.run(() => {
      const { t } = i18n.useLocale()
      return computed(() => t('home.module.grades'))
    })
    b.run(() => i18n.useLocale())
    expect(add).toHaveBeenCalledTimes(2)
    expect(title?.value).toBe('成绩查询')
    i18n.setLocale('en')
    // 先以回落字典读取一次，确保异步加载后仍能更新
    expect(title?.value).toBe(i18n.t('home.module.grades'))
    await i18n.ensureLocaleMessages('en')
    expect(title?.value).toBe(i18n.messages.en['home.module.grades'])
    expect(title?.value).not.toBe('成绩查询')
    b.stop()
    expect(remove).not.toHaveBeenCalled()
    a.stop()
    expect(remove).toHaveBeenCalledTimes(2)
  })

  it('#785 t() 缺失 key：DEV 态 console.warn，且仍回落 key 本身', async () => {
    const i18n = await loadModule()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      // 未命中任何字典 → 返回 key 本身（回落链不变）+ DEV 告警一次
      expect(i18n.t('no.such.key')).toBe('no.such.key')
      expect(warnSpy).toHaveBeenCalledTimes(1)
      expect(warnSpy).toHaveBeenCalledWith('[i18n] missing key: no.such.key')

      // 命中字典的 key 不告警
      warnSpy.mockClear()
      expect(i18n.t('settings.title')).toBe('设置中心')
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })

  // ── 以下为 #791 新增用例：tf() 整句插值 ──

  it('#791 tf()：按当前语言取整句并替换 {name} 占位符', async () => {
    const i18n = await loadModule()

    // 向 zh-CN 注入带占位的探针 key（用后清理，不污染契约测试）
    const probeKey = 'test.interpolate.probe'
    i18n.messages['zh-CN'][probeKey] = '系统预热中，正在重试 ({n}/{max})...'
    i18n.messages.en[probeKey] = 'Server warming up, retrying ({n}/{max})...'
    try {
      expect(i18n.tf(probeKey, { n: 1, max: 3 })).toBe('系统预热中，正在重试 (1/3)...')
      i18n.setLocale('en')
      // #993：字典为合并式加载，探针 key 在加载后仍保留；加载完成前回落 zh-CN
      await i18n.ensureLocaleMessages('en')
      expect(i18n.tf(probeKey, { n: 2, max: 3 })).toBe('Server warming up, retrying (2/3)...')
    } finally {
      delete i18n.messages['zh-CN'][probeKey]
      delete i18n.messages.en[probeKey]
    }
  })

  it('#791 tf()：无占位符 key 原样返回，params 缺失时占位保留原文', async () => {
    const i18n = await loadModule()

    // 无占位符的 key：tf 与 t 等价
    expect(i18n.tf('settings.title', {})).toBe('设置中心')
    // params 未提供对应占位值 → 占位符原样保留（不产出 undefined 字样）
    const probeKey = 'test.interpolate.missing-param'
    i18n.messages['zh-CN'][probeKey] = '值={value}'
    try {
      expect(i18n.tf(probeKey, {})).toBe('值={value}')
    } finally {
      delete i18n.messages['zh-CN'][probeKey]
    }
  })
})

