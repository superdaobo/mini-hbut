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

describe('MoreView 玩家资料并行准备与导航时序', () => {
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
    mocks.fetchModuleCatalog.mockResolvedValue({ catalog: { modules: [] } })
    mocks.fetchRemoteConfig.mockResolvedValue({})
    mocks.readRemoteConfigSnapshot.mockReturnValue(null)
    mocks.readCachedCatalogSnapshot.mockReturnValue(null)
    mocks.getLocalModuleState.mockReturnValue(null)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('打开合成湖工大时与模块准备并行拉取资料，并在导航前等待班级信息就绪（单飞不重复请求）', async () => {
    const sid = '2025000001'
    const entryUrl = 'https://hbut.6661111.xyz/modules/main/hecheng_hugongda/v1/index.html'
    const profileDeferred = deferred<{ student_id: string; name: string; class_name: string }>()

    mocks.consumeGameOpen.mockReturnValue('hecheng_hugongda')
    mocks.peekGameOpen.mockReturnValue('hecheng_hugongda')
    mocks.invokeNative.mockReturnValue(profileDeferred.promise)
    mocks.fetchModuleManifest.mockResolvedValue({
      module_id: 'hecheng_hugongda',
      version: '1.0.0',
      package_url: 'https://hbut.6661111.xyz/modules/main/hecheng_hugongda/v1/bundle.zip',
      open_url: entryUrl,
      url: 'https://hbut.6661111.xyz/modules/main/hecheng_hugongda/manifest.json'
    })
    mocks.prepareModuleBundle.mockResolvedValue({
      ready: true,
      launch_mode: 'remote',
      module_id: 'hecheng_hugongda',
      version: '1.0.0',
      open_url: entryUrl,
      preview_url: entryUrl,
      preview_mode: 'remote-site',
      local_ready: false
    })

    const view = mountMoreView(sid)
    await flush()

    // 清单与模块准备均已完成，但资料仍在飞：此时不应提前发出无班级信息的导航。
    expect(mocks.fetchModuleManifest).toHaveBeenCalledTimes(1)
    expect(mocks.prepareModuleBundle).toHaveBeenCalledTimes(1)
    expect(mocks.invokeNative).toHaveBeenCalledTimes(1)
    expect(mocks.invokeNative).toHaveBeenCalledWith('fetch_student_info')
    expect(view.navigated).toHaveLength(0)

    // 玩家资料返回后，导航立刻完成并把班级信息注入 preview_url 与 open_url。
    profileDeferred.resolve({
      student_id: sid,
      name: '测试同学',
      class_name: '软件2501班'
    })
    await flush()

    expect(view.navigated).toHaveLength(1)
    const payload = view.navigated[0]?.payload
    expect(payload?.module_id).toBe('hecheng_hugongda')
    expect(new URL(payload.preview_url).searchParams.get('class_name')).toBe('软件2501班')
    expect(new URL(payload.open_url).searchParams.get('class_name')).toBe('软件2501班')
    view.unmount()
  })

  it('进入总面板时后台预热玩家资料，但不阻塞总面板打开', async () => {
    const sid = '2025000002'
    const panelUrl = 'https://hbut.6661111.xyz/modules/main/more_panel/v1/index.html'
    const profileDeferred = deferred<{ student_id: string; class_name: string }>()

    mocks.consumeGameOpen.mockReturnValue('')
    mocks.peekGameOpen.mockReturnValue('')
    mocks.invokeNative.mockReturnValue(profileDeferred.promise)
    mocks.fetchModuleManifest.mockResolvedValue({
      module_id: 'more_panel',
      version: '1.0.0',
      package_url: 'https://hbut.6661111.xyz/modules/main/more_panel/v1/bundle.zip',
      open_url: panelUrl,
      url: 'https://hbut.6661111.xyz/modules/main/more_panel/manifest.json'
    })
    mocks.prepareModuleBundle.mockResolvedValue({
      ready: true,
      launch_mode: 'remote',
      module_id: 'more_panel',
      version: '1.0.0',
      open_url: panelUrl,
      preview_url: panelUrl,
      preview_mode: 'remote-site',
      local_ready: false
    })

    const view = mountMoreView(sid)
    await flush()

    expect(mocks.invokeNative).toHaveBeenCalledWith('fetch_student_info')
    expect(view.navigated).toHaveLength(1)
    expect(view.navigated[0]?.payload?.module_id).toBe('more_panel')
    profileDeferred.resolve({ student_id: sid, class_name: '计科2502班' })
    await flush()
    view.unmount()
  })

  it('等待玩家资料期间组件已卸载时，不发出迟到的页面导航', async () => {
    const sid = '2025000003'
    const entryUrl = 'https://hbut.6661111.xyz/modules/main/hecheng_hugongda/v1/index.html'
    const profileDeferred = deferred<{ student_id: string; class_name: string }>()

    mocks.consumeGameOpen.mockReturnValue('hecheng_hugongda')
    mocks.peekGameOpen.mockReturnValue('hecheng_hugongda')
    mocks.invokeNative.mockReturnValue(profileDeferred.promise)
    mocks.fetchModuleManifest.mockResolvedValue({
      module_id: 'hecheng_hugongda',
      version: '1.0.0',
      package_url: 'https://hbut.6661111.xyz/modules/main/hecheng_hugongda/v1/bundle.zip',
      open_url: entryUrl,
      url: 'https://hbut.6661111.xyz/modules/main/hecheng_hugongda/manifest.json'
    })
    mocks.prepareModuleBundle.mockResolvedValue({
      ready: true,
      launch_mode: 'remote',
      module_id: 'hecheng_hugongda',
      version: '1.0.0',
      open_url: entryUrl,
      preview_url: entryUrl,
      preview_mode: 'remote-site',
      local_ready: false
    })

    const view = mountMoreView(sid)
    await flush()
    view.unmount()
    profileDeferred.resolve({ student_id: sid, class_name: '自动化2501班' })
    await flush()

    expect(view.navigated).toHaveLength(0)
  })
})
