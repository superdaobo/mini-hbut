import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error The public modules facade is still JavaScript.
import * as modules from './core.js'

describe('module snapshot storage', () => {
  const cache = new Map<string, string>()
  beforeEach(() => {
    cache.clear()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => cache.get(key) ?? null,
      setItem: (key: string, value: string) => cache.set(key, value)
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each(['[1]', 'null', 'not-json'])('repairs a malformed cache map (%s) on first write', (json) => {
    cache.set(modules.MODULE_STATE_STORAGE_KEY, json)
    modules.updateModuleState('alpha', { enabled: true })
    expect(modules.getLocalModuleState('alpha')).toMatchObject({ enabled: true })
    expect(modules.deleteModuleState('alpha')).toBe(true)
    expect(modules.getLocalModuleState('alpha')).toBeNull()
  })

  it('treats all module ids as ordinary data', () => {
    expect(modules.deleteModuleState('constructor')).toBe(false)
    modules.updateModuleState('__proto__', { version: '1' })
    expect(modules.getLocalModuleState('__proto__')).toMatchObject({ version: '1' })
    expect(modules.getLocalModuleState('other')).toBeNull()
    expect(modules.deleteModuleState('__proto__')).toBe(true)
    expect(modules.getLocalModuleState('__proto__')).toBeNull()
  })

  it('keeps offline metadata, channel and package identity through the public facade', () => {
    const url = 'https://example.invalid/latest/manifest.json'
    const manifest = {
      url, version: '2', module_id: 'alpha', package_url: 'https://example.invalid/p.zip',
      signature: { key_id: 'test' }, publisher_key_id: 'test', release_seq: 0, permissions: ['local']
    }
    modules.writeCachedManifestSnapshot(manifest)
    expect(modules.readCachedManifestSnapshot(url)).toMatchObject(manifest)
    expect(modules.readCachedManifestSnapshot(url + '?different')).toBeNull()
    modules.deleteCachedManifestSnapshot(url)
    expect(modules.readCachedManifestSnapshot(url)).toBeNull()
    const catalog = { modules: [{ id: 'alpha' }] }
    modules.writeCachedCatalogSnapshot('dev', { catalog })
    expect(modules.readCachedCatalogSnapshot('dev')).toMatchObject({ channel: 'dev', catalog })
    expect(modules.readCachedCatalogSnapshot('main')).toBeNull()
  })
})
