/**
 * #1443 失效本地调试模块源 `hbu_debug_module_cdn_base` 防污染与自动回落官方线上源单测。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => false),
  isCapacitor: vi.fn(() => false),
  isAndroid: vi.fn(() => false)
}))

vi.mock('../../platform/native', () => ({
  getNativeAppVersion: vi.fn(async () => '1.4.14'),
  isCapacitorRuntime: mocks.isCapacitor,
  isLikelyAndroidUserAgent: mocks.isAndroid,
  isTauriRuntime: mocks.isTauri,
  toNativeFileSrc: vi.fn((value: string) => value)
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: mocks.invoke
}))

import {
  DEFAULT_MODULE_CDN_BASE,
  MODULE_CDN_OVERRIDE_STORAGE_KEY,
  isLoopbackModuleCdnBase,
  normalizeModuleCdnBase,
  resolveModuleCdnBase
} from './cdn_guard'
// @ts-expect-error core.js 为历史纯 JS 模块，尚未提供 .d.ts 声明
import { buildRemoteUrlCandidates, fetchModuleCatalog, fetchModuleManifest } from './core.js'

const createStorage = (initial: Record<string, string> = {}) => {
  const values = new Map<string, string>(Object.entries(initial))
  const removeItem = vi.fn((key: string) => {
    values.delete(key)
  })
  const setItem = vi.fn((key: string, value: string) => {
    values.set(key, String(value))
  })
  return {
    values,
    removeItem,
    setItem,
    api: {
      getItem: (key: string) => (values.has(key) ? values.get(key)! : null),
      setItem,
      removeItem,
      clear: () => values.clear()
    }
  }
}

const globalRef = globalThis as Record<string, unknown>

beforeEach(() => {
  delete globalRef.__HBUT_MODULE_CDN_BASE_OVERRIDE__
  mocks.invoke.mockReset()
  mocks.isTauri.mockReturnValue(false)
  mocks.isCapacitor.mockReturnValue(false)
  mocks.isAndroid.mockReturnValue(false)
})

afterEach(() => {
  delete globalRef.__HBUT_MODULE_CDN_BASE_OVERRIDE__
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('#1443 cdn_guard：生产防污染 & DEV 严格校验', () => {
  it('非 DEV 生产模式：无条件忽略并主动清除残留的 hbu_debug_module_cdn_base 与全局覆盖缝', () => {
    const storage = createStorage({
      [MODULE_CDN_OVERRIDE_STORAGE_KEY]: 'http://127.0.0.1:8899/modules'
    })

    const resolved = resolveModuleCdnBase({
      isDev: false,
      storage: storage.api,
      globalOverride: 'http://127.0.0.1:9999/modules'
    })

    expect(resolved).toBe(DEFAULT_MODULE_CDN_BASE)
    expect(storage.removeItem).toHaveBeenCalledWith(MODULE_CDN_OVERRIDE_STORAGE_KEY)
    expect(storage.values.has(MODULE_CDN_OVERRIDE_STORAGE_KEY)).toBe(false)
  })

  it('DEV 模式：合法 http(s) 覆盖放行去尾斜杠；非法 URL 主动清除并回落官方生产源', () => {
    const validStorage = createStorage({
      [MODULE_CDN_OVERRIDE_STORAGE_KEY]: 'http://127.0.0.1:8899/modules/'
    })
    expect(resolveModuleCdnBase({ isDev: true, storage: validStorage.api, globalOverride: '' })).toBe(
      'http://127.0.0.1:8899/modules'
    )

    for (const bad of [
      'javascript:alert(1)',
      'file:///C:/modules',
      '/relative/modules',
      'not-a-url',
      'https://user:pass@127.0.0.1:8899/modules',
      '   '
    ]) {
      expect(normalizeModuleCdnBase(bad), bad).toBe('')
      const badStorage = createStorage({ [MODULE_CDN_OVERRIDE_STORAGE_KEY]: bad })
      expect(resolveModuleCdnBase({ isDev: true, storage: badStorage.api, globalOverride: '' })).toBe(
        DEFAULT_MODULE_CDN_BASE
      )
      expect(badStorage.removeItem).toHaveBeenCalledWith(MODULE_CDN_OVERRIDE_STORAGE_KEY)
      expect(badStorage.values.has(MODULE_CDN_OVERRIDE_STORAGE_KEY)).toBe(false)
    }
  })

  it('isLoopbackModuleCdnBase 精准识别回环地址', () => {
    expect(isLoopbackModuleCdnBase('http://127.0.0.1:8899/modules')).toBe(true)
    expect(isLoopbackModuleCdnBase('http://localhost:8899')).toBe(true)
    expect(isLoopbackModuleCdnBase('http://[::1]:8899/modules')).toBe(true)
    expect(isLoopbackModuleCdnBase(DEFAULT_MODULE_CDN_BASE)).toBe(false)
  })
})

describe('#1443 core.js：失效本地调试端口自动回落官方线上源', () => {
  it('DEV 下本地回环调试地址（即使不带 /modules 路径）的候选链仍包含官方线上主 CDN 兜底', () => {
    const storage = createStorage({
      [MODULE_CDN_OVERRIDE_STORAGE_KEY]: 'http://127.0.0.1:8899'
    })
    vi.stubGlobal('localStorage', storage.api)

    const candidates = buildRemoteUrlCandidates(
      'http://127.0.0.1:8899/main/more_panel/manifest.json',
      'main',
      'manifest'
    )
    expect(candidates[0]).toBe('http://127.0.0.1:8899/main/more_panel/manifest.json')
    expect(candidates[1]).toBe(`${DEFAULT_MODULE_CDN_BASE}/main/more_panel/manifest.json`)
    expect(candidates).toContain('https://superdaobo.github.io/mini-hbut/modules/main/more_panel/manifest.json')
  })

  it('本地 127.0.0.1:8899 未启动（连接被拒）时，catalog 与 manifest 自动回落官方线上源且不锁死在死端口', async () => {
    const storage = createStorage({
      [MODULE_CDN_OVERRIDE_STORAGE_KEY]: 'http://127.0.0.1:8899/modules'
    })
    vi.stubGlobal('localStorage', storage.api)

    const fetchMock = vi.fn(async (rawUrl: string) => {
      const url = String(rawUrl)
      if (url.startsWith('http://127.0.0.1:8899')) {
        throw new TypeError('Failed to fetch: ECONNREFUSED')
      }
      if (url.startsWith(`${DEFAULT_MODULE_CDN_BASE}/main/catalog.json`)) {
        return Response.json({
          schema_version: 1,
          modules: [{ id: 'more_panel', name: '游乐场总面板', manifest_url: 'more_panel/manifest.json' }]
        })
      }
      if (url.startsWith(`${DEFAULT_MODULE_CDN_BASE}/main/more_panel/manifest.json`)) {
        return Response.json({
          module_id: 'more_panel',
          module_name: '游乐场总面板',
          version: '2.0.0',
          package_url: '/modules/main/more_panel/2.0.0/bundle.zip',
          open_url: '/modules/main/more_panel/2.0.0/site/index.html'
        })
      }
      return new Response('not found', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const catalog = await fetchModuleCatalog('main')
    expect(catalog.url).toBe(`${DEFAULT_MODULE_CDN_BASE}/main/catalog.json`)
    expect(catalog.catalog.modules).toHaveLength(1)
    // 回落后导出的 manifest_url 应指向官方线上源，而非再次拼回已失效的 127.0.0.1:8899
    expect(catalog.catalog.modules[0].manifest_url).toBe(
      `${DEFAULT_MODULE_CDN_BASE}/main/more_panel/manifest.json`
    )

    const manifest = await fetchModuleManifest(catalog.catalog.modules[0].manifest_url)
    expect(manifest.url).toBe(`${DEFAULT_MODULE_CDN_BASE}/main/more_panel/manifest.json`)
    expect(manifest.package_url).toBe(`${DEFAULT_MODULE_CDN_BASE}/main/more_panel/2.0.0/bundle.zip`)
    // package_urls 首位应为官方线上源，已过滤失效的回环地址
    expect(manifest.package_urls[0]).toBe(`${DEFAULT_MODULE_CDN_BASE}/main/more_panel/2.0.0/bundle.zip`)
    expect(manifest.package_urls.some((item: string) => item.includes('127.0.0.1:8899'))).toBe(false)
  })
})
