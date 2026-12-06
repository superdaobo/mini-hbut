import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchModuleManifest } from '../more_modules.js'

describe('fetchModuleManifest 安全元数据透传 (#1436)', () => {
  const stored = new Map<string, string>()

  beforeEach(() => {
    stored.clear()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key)
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('完整保留 signature / release_seq / permissions / compat / publisher_key_id 字段', async () => {
    const remotePayload = {
      schema_version: 1,
      module_id: 'hecheng_hugongda',
      module_name: '合成湖工大',
      version: '1.2.0',
      channel: 'main',
      entry_path: 'index.html',
      package_url: 'https://hbut.6661111.xyz/modules/main/hecheng_hugongda/1.2.0/bundle.zip',
      package_sha256: 'a'.repeat(64),
      package_size: 12345,
      open_url: 'https://hbut.6661111.xyz/modules/main/hecheng_hugongda/1.2.0/site/index.html',
      release_seq: 42,
      permissions: ['game.score'],
      publisher_key_id: 'pub-2026-01',
      compat: { host_min: '1.4.0', bridge_protocol: 1 },
      signature: {
        alg: 'ed25519',
        key_id: 'pub-2026-01',
        value: 'sig-base64url-placeholder'
      }
    }

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => remotePayload
      })
    )

    const manifest = await fetchModuleManifest(
      'https://hbut.6661111.xyz/modules/main/hecheng_hugongda/manifest.json',
      { allowCache: false }
    )

    expect(manifest.release_seq).toBe(42)
    expect(manifest.permissions).toEqual(['game.score'])
    expect(manifest.publisher_key_id).toBe('pub-2026-01')
    expect(manifest.compat).toEqual({ host_min: '1.4.0', bridge_protocol: 1 })
    expect(manifest.signature).toEqual({
      alg: 'ed25519',
      key_id: 'pub-2026-01',
      value: 'sig-base64url-placeholder'
    })
  })

  it('弱网回落本地 manifest 缓存时同样保留 signature / package_size / release_seq 等验签字段', async () => {
    const manifestUrl = 'https://hbut.6661111.xyz/modules/main/more_panel/manifest.json'
    const remotePayload = {
      schema_version: 1,
      module_id: 'more_panel',
      module_name: '湖工游乐场',
      version: '20261206040000-abcdef1',
      channel: 'main',
      entry_path: 'index.html',
      package_url: 'https://hbut.6661111.xyz/modules/main/more_panel/20261206040000-abcdef1/bundle.zip',
      package_sha256: 'c'.repeat(64),
      package_size: 88210,
      open_url: 'https://hbut.6661111.xyz/modules/main/more_panel/20261206040000-abcdef1/site/index.html',
      min_compatible_version: '',
      release_seq: 1796532000,
      permissions: [],
      publisher_key_id: 'prod-2026-01',
      compat: { host_min: '', bridge_protocol: 1 },
      signature: {
        alg: 'ed25519',
        key_id: 'prod-2026-01',
        value: 'cached-sig-base64url'
      }
    }

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => remotePayload
      })
    )
    await fetchModuleManifest(manifestUrl, { allowCache: true })

    // 模拟断网，强制走 readCachedManifestSnapshot
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network offline')))
    const cached = await fetchModuleManifest(manifestUrl, { allowCache: true })

    expect(cached.from_cache).toBe(true)
    expect(cached.package_size).toBe(88210)
    expect(cached.release_seq).toBe(1796532000)
    expect(cached.publisher_key_id).toBe('prod-2026-01')
    expect(cached.permissions).toEqual([])
    expect(cached.compat).toEqual({ host_min: '', bridge_protocol: 1 })
    expect(cached.signature).toEqual({
      alg: 'ed25519',
      key_id: 'prod-2026-01',
      value: 'cached-sig-base64url'
    })
  })

  it('上游 release_seq 为 null 或空串时不会误写为 0', async () => {
    for (const badSeq of [null, '', '   ', undefined]) {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({
            schema_version: 1,
            module_id: 'hbut_2048',
            module_name: '2048',
            version: '1.0.0',
            channel: 'main',
            entry_path: 'index.html',
            package_url: 'https://hbut.6661111.xyz/modules/main/hbut_2048/1.0.0/bundle.zip',
            package_sha256: 'b'.repeat(64),
            open_url: 'https://hbut.6661111.xyz/modules/main/hbut_2048/1.0.0/site/index.html',
            release_seq: badSeq
          })
        })
      )

      const manifest = await fetchModuleManifest(
        'https://hbut.6661111.xyz/modules/main/hbut_2048/manifest.json',
        { allowCache: false }
      )
      expect(Object.prototype.hasOwnProperty.call(manifest, 'release_seq')).toBe(false)
    }
  })
})
