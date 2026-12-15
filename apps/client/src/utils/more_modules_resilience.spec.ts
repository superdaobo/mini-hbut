import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
  isAndroid: vi.fn(() => true),
  isCapacitor: vi.fn(() => false)
}))

vi.mock('../platform/native', () => ({
  getNativeAppVersion: vi.fn(async () => '1.4.15-beta.691'),
  isCapacitorRuntime: mocks.isCapacitor,
  isLikelyAndroidUserAgent: mocks.isAndroid,
  isTauriRuntime: mocks.isTauri,
  toNativeFileSrc: vi.fn((value: string) => value)
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: mocks.invoke
}))

import {
  deleteCachedManifestSnapshot,
  fetchModuleManifest,
  getModuleCdnBase,
  pickFirstReachableUrl,
  prepareModuleBundle,
  readCachedManifestSnapshot,
  resolveModuleChannel,
  writeCachedManifestSnapshot
} from './more_modules.js'

const createStorage = () => {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, String(value)),
    removeItem: (key: string) => void values.delete(key),
    clear: () => values.clear()
  }
}

describe('#883 remote module resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('localStorage', createStorage())
    mocks.isTauri.mockReturnValue(true)
    mocks.isAndroid.mockReturnValue(true)
    mocks.isCapacitor.mockReturnValue(false)
  })

  it('uses the installed beta channel unless the override is valid', async () => {
    expect(await resolveModuleChannel()).toBe('dev')
    localStorage.setItem('hbu_module_channel', 'invalid')
    expect(await resolveModuleChannel()).toBe('dev')
    localStorage.setItem('hbu_module_channel', 'main')
    expect(await resolveModuleChannel()).toBe('main')
  })

  it('uses a previously cached mirror when the catalog URL is offline', async () => {
    const relative = 'main/example/v1/manifest.json'
    const mirror = `https://superdaobo.github.io/mini-hbut/modules/${relative}`
    writeCachedManifestSnapshot({
      url: mirror, module_id: 'example', version: '1', package_url: new URL('example.zip', mirror).href
    })
    mocks.invoke.mockRejectedValue(new Error('offline fixture'))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline fixture')))
    const result = await fetchModuleManifest(`${getModuleCdnBase()}/${relative}`)
    expect(result).toMatchObject({ from_cache: true, url: mirror, module_id: 'example' })
  })

  it('opens a fresh official Android module through the WebView without native probes', async () => {
    const url = `${getModuleCdnBase()}/main/more_panel/manifest.json`
    const entry = `${getModuleCdnBase()}/main/more_panel/release/site/index.html`
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      module_id: 'more_panel', version: '1', package_url: '1/bundle.zip', open_url: entry
    }))
    vi.stubGlobal('fetch', fetchMock)

    const manifest = await fetchModuleManifest(url)
    const prepared = await prepareModuleBundle({ channel: 'main', manifest })

    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(url), expect.objectContaining({ credentials: 'omit' }))
    expect(prepared).toMatchObject({ launch_mode: 'remote', preview_url: entry })
    expect(mocks.invoke).not.toHaveBeenCalled()

    mocks.invoke.mockResolvedValue({ status: 404, ok: false })
    await expect(prepareModuleBundle({ manifest: { ...manifest, from_cache: true } }))
      .rejects.toMatchObject({ code: 'MODULE_REMOTE_UNAVAILABLE' })
  })

  it('keeps only signed native permissions when preparing a local module', async () => {
    mocks.isAndroid.mockReturnValue(false)
    const manifest = { module_id: 'demo', version: '1', permissions: ['school.portal_page_view'] }
    for (const trusted of [true, false]) {
      mocks.invoke.mockResolvedValueOnce({
        trusted, permissions: ['school.portal_client_ip'], source: 'cache',
        preview_url: 'http://127.0.0.1:4398/module_bundle/content/main/demo/1/index.html'
      })
      await expect(prepareModuleBundle({ channel: 'main', manifest })).resolves.toMatchObject({
        trusted, permissions: trusted ? ['school.portal_client_ip'] : []
      })
    }
  })

  it('passes an Android signed declaration for native verification without presuming trust', async () => {
    const manifest = {
      module_id: 'demo', version: '1', open_url: `${getModuleCdnBase()}/main/demo/index.html`,
      permissions: ['school.portal_client_ip'], signature: { value: 'fixture' }
    }
    const prepared = await prepareModuleBundle({ channel: 'main', manifest })
    expect(prepared).toMatchObject({ remote_manifest: manifest, permissions: manifest.permissions })
    expect(prepared).not.toMatchObject({ trusted: true })
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('Tauri probes HTTP status and skips a 404 primary URL for a healthy fallback', async () => {
    const probe = vi.fn(async (url: string) => !url.includes('primary.example'))
    const selected = await pickFirstReachableUrl(
      [
        'https://primary.example/modules/game/site/index.html',
        'https://fallback.example/modules/game/site/index.html'
      ],
      probe
    )

    expect(selected).toBe('https://fallback.example/modules/game/site/index.html')
    expect(probe).toHaveBeenCalledTimes(2)
  })

  it('returns no iframe URL when every native probe reports unavailable', async () => {
    await expect(
      pickFirstReachableUrl(
        [
          'https://primary.example/old/site/index.html',
          'https://fallback.example/old/site/index.html'
        ],
        async () => false
      )
    ).resolves.toBe('')
  })

  it('can invalidate a cached manifest that points to a pruned version', () => {
    const url = 'https://hbut.6661111.xyz/modules/main/hbut_2048/manifest.json'
    writeCachedManifestSnapshot({
      url,
      module_id: 'hbut_2048',
      module_name: '2048 湖工大版',
      version: 'old-version',
      package_url: 'https://hbut.6661111.xyz/modules/main/hbut_2048/old-version/bundle.zip',
      open_url: 'https://hbut.6661111.xyz/modules/main/hbut_2048/old-version/site/index.html'
    })

    expect(readCachedManifestSnapshot(url)?.version).toBe('old-version')
    expect(deleteCachedManifestSnapshot(url)).toBe(true)
    expect(readCachedManifestSnapshot(url)).toBeNull()
  })
})
