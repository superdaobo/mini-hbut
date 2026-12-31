import { createRenderer, h, ssrContextKey } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  invokeNative: vi.fn(),
  isTauriRuntime: vi.fn(() => true),
  fetchModuleCatalog: vi.fn(),
  fetchModuleManifest: vi.fn(),
  prepareModuleBundle: vi.fn(),
  resolveModuleChannel: vi.fn(async () => 'main'),
  getLocalModuleState: vi.fn(() => null),
  fetchRemoteConfig: vi.fn(async () => ({})),
  readRemoteConfigSnapshot: vi.fn(() => null),
  readCachedCatalogSnapshot: vi.fn(() => null),
  consumeGameOpen: vi.fn(() => ''),
  peekGameOpen: vi.fn(() => ''),
  reconcileGameIdentityOnBoot: vi.fn(),
  trackModuleOpen: vi.fn(async () => undefined)
}))

vi.mock('../platform/native', () => ({
  invokeNative: mocks.invokeNative,
  isTauriRuntime: mocks.isTauriRuntime,
  isNativeHostRuntime: () => mocks.isTauriRuntime(),
  isLikelyAndroidUserAgent: vi.fn(() => true)
}))

vi.mock('../utils/more_modules.js', () => ({
  canUseLocalModuleBridgePreview: vi.fn(() => false),
  fetchModuleCatalog: mocks.fetchModuleCatalog,
  fetchModuleManifest: mocks.fetchModuleManifest,
  deleteCachedManifestSnapshot: vi.fn(),
  deleteModuleState: vi.fn(),
  getLocalModuleState: mocks.getLocalModuleState,
  getModuleCdnBase: vi.fn(() => 'https://hbut.6661111.xyz/modules'),
  isLocalModuleBridgePreviewUrl: vi.fn(() => false),
  prepareModuleBundle: mocks.prepareModuleBundle,
  resolveModuleChannel: mocks.resolveModuleChannel,
  resolveModuleHostPreviewSource: vi.fn((session: { open_url?: string; preview_url?: string }) => ({
    sourceKind: 'remote-site',
    resolvedPreviewUrl: session.preview_url || session.open_url || '',
    resolvedEntryPath: 'index.html',
    localPreviewUrl: '',
    siteRootPath: '',
    bundleZipPath: ''
  }))
}))

vi.mock('../utils/remote_config.js', () => ({
  fetchRemoteConfig: mocks.fetchRemoteConfig,
  readRemoteConfigSnapshot: mocks.readRemoteConfigSnapshot
}))

vi.mock('../utils/more_modules/core.js', () => ({
  readCachedCatalogSnapshot: mocks.readCachedCatalogSnapshot
}))

vi.mock('../utils/game_center/pending_open', () => ({
  consumeGameOpen: mocks.consumeGameOpen,
  peekGameOpen: mocks.peekGameOpen
}))

vi.mock('../utils/usage_tracker.js', () => ({
  trackModuleOpen: mocks.trackModuleOpen
}))

vi.mock('../utils/api.js', () => ({
  reconcileGameIdentityOnBoot: mocks.reconcileGameIdentityOnBoot
}))

import MoreView from './MoreView.vue'
import { useAuthStore } from '../stores'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

const flush = async (turns = 12) => {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve()
  }
}

const createMemoryStorage = () => {
  const store = new Map<string, string>()
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, String(value)) },
    removeItem: (key: string) => { store.delete(key) },
    clear: () => store.clear()
  }
}

const mountMoreView = (studentId: string) => {
  const navigated: Array<Record<string, any>> = []
  const noopRenderer = createRenderer<Record<string, unknown>, Record<string, unknown>>({
    createElement: () => ({}),
    createText: () => ({}),
    createComment: () => ({}),
    setText: () => {},
    setElementText: () => {},
    insert: () => {},
    remove: () => {},
    parentNode: () => null,
    nextSibling: () => null,
    patchProp: () => {}
  })
  const HeadlessMoreView = { ...(MoreView as object), render: () => null }
  const app = noopRenderer.createApp({
    render: () => h(HeadlessMoreView, {
      studentId,
      onNavigate: (payload: Record<string, any>) => navigated.push(payload)
    })
  })
  const pinia = createPinia()
  app.use(pinia)
  setActivePinia(pinia)
  app.provide(ssrContextKey, {})
  const authStore = useAuthStore()
  authStore.establishSession({ studentId, role: 'student' })
  authStore.onlineSessionState = 'online'
  app.mount({})
  return {
    navigated,
    unmount: () => app.unmount()
  }
}

describe('MoreView 私密启动与导航时序', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('localStorage', createMemoryStorage())
    vi.stubGlobal('window', {
      location: {
        origin: 'https://tauri.localhost',
        protocol: 'https:',
        host: 'tauri.localhost',
        href: 'https://tauri.localhost/'
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    })
    vi.stubGlobal('document', {
      documentElement: { classList: { contains: () => false } }
    })
    mocks.isTauriRuntime.mockReturnValue(true)
    mocks.resolveModuleChannel.mockResolvedValue('main')
    mocks.fetchModuleCatalog.mockResolvedValue({
      catalog: {
        modules: [
          { id: 'hecheng_hugongda', name: '合成湖工大', kind: 'remote', order: 1 }
        ]
      }
    })
    mocks.fetchRemoteConfig.mockResolvedValue({})
    mocks.readRemoteConfigSnapshot.mockReturnValue(null)
    mocks.readCachedCatalogSnapshot.mockReturnValue(null)
    mocks.getLocalModuleState.mockReturnValue(null)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const setup = (moduleId: string) => {
    const base = 'https://hbut.6661111.xyz/modules/main/' + moduleId
    const target = moduleId === 'more_panel' ? '' : moduleId
    const entryUrl = base + '/v1/index.html?student_id=2025000001&class_name=old&player_name=guest&gpt=stale'
    mocks.consumeGameOpen.mockReturnValue(target)
    mocks.peekGameOpen.mockReturnValue(target)
    mocks.fetchModuleManifest.mockResolvedValue({
      module_id: moduleId, version: '1.0.0', package_url: base + '/v1/bundle.zip',
      open_url: entryUrl, url: base + '/manifest.json'
    })
    return {
      ready: true, launch_mode: 'remote', module_id: moduleId,
      version: '1.0.0', open_url: entryUrl, preview_url: entryUrl,
      preview_mode: 'remote-site', local_ready: false
    }
  }

  it.each(['hecheng_hugongda', 'more_panel'])('opens %s without fetching student information', async moduleId => {
    const ready = setup(moduleId)
    mocks.prepareModuleBundle.mockResolvedValue(ready)
    mocks.invokeNative.mockReturnValue(new Promise(() => {}))
    const view = mountMoreView('2025000001')
    await flush()
    expect(mocks.fetchModuleManifest).toHaveBeenCalledTimes(1)
    expect(mocks.prepareModuleBundle).toHaveBeenCalledTimes(1)
    expect(mocks.invokeNative).not.toHaveBeenCalledWith('fetch_student_info')
    expect(view.navigated).toHaveLength(1)
    const { payload } = view.navigated[0]
    expect(payload.module_id).toBe(moduleId)
    for (const address of [payload.preview_url, payload.open_url]) {
      const url = new URL(address)
      expect(url.searchParams.get('identity_mode')).toBe('host')
      expect(url.searchParams.get('from')).toBe('mini_hbut')
      expect(address).not.toMatch(/2025000001|student_id|class_name|player_name|gpt=/)
    }
    view.unmount()
  })

  it('does not navigate if the bundle finishes after the page closed', async () => {
    const ready = setup('hecheng_hugongda')
    const job = deferred<typeof ready>()
    mocks.prepareModuleBundle.mockReturnValue(job.promise)
    const view = mountMoreView('2025000003')
    await flush()
    expect(mocks.prepareModuleBundle).toHaveBeenCalledTimes(1)
    view.unmount()
    job.resolve(ready)
    await flush()
    expect(view.navigated).toHaveLength(0)
  })
})
