import { normalizeChannel, safeText, toAbsoluteUrl, toUniqueTextList } from './module_source'

export const MODULE_STATE_STORAGE_KEY = 'hbu_more_module_state_v1'
export const MODULE_CATALOG_CACHE_STORAGE_KEY = 'hbu_more_module_catalog_cache_v1'
export const MODULE_MANIFEST_CACHE_STORAGE_KEY = 'hbu_more_module_manifest_cache_v1'

export const readStorageJson = (key, fallback = null) => {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch {
    return fallback
  }
}

export const writeStorageJson = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ignore storage failure
  }
}

// Only records can be maps. Treat every key as data, including keys inherited by plain objects.
const readMap = (key) => {
  const data = readStorageJson(key)
  return Object.assign(Object.create(null), Array.isArray(data) ? null : data)
}

export const readModuleStateMap = () => readMap(MODULE_STATE_STORAGE_KEY)

export const writeModuleStateMap = (nextMap) => writeStorageJson(MODULE_STATE_STORAGE_KEY, nextMap || {})

export const updateModuleState = (moduleId, patch) => {
  const id = safeText(moduleId)
  if (!id) return
  const map = readModuleStateMap()
  map[id] = {
    ...(map[id] && typeof map[id] === 'object' ? map[id] : {}),
    ...(patch && typeof patch === 'object' ? patch : {}),
    updated_at: new Date().toISOString()
  }
  writeModuleStateMap(map)
}

export const deleteModuleState = (moduleId) => {
  const id = safeText(moduleId)
  if (!id) return false
  const map = readModuleStateMap()
  if (!(id in map)) return false
  delete map[id]
  writeModuleStateMap(map)
  return true
}

export const getLocalModuleState = (moduleId) => {
  const id = safeText(moduleId)
  if (!id) return null
  const map = readModuleStateMap()
  const value = map[id]
  return value && typeof value === 'object' ? value : null
}

export const readCachedCatalogSnapshot = (channel) => {
  const id = safeText(channel)
  if (!id) return null
  const cacheMap = readMap(MODULE_CATALOG_CACHE_STORAGE_KEY)
  const snapshot = cacheMap?.[id]
  if (!snapshot || typeof snapshot !== 'object') return null
  const modules = Array.isArray(snapshot?.catalog?.modules) ? snapshot.catalog.modules : []
  if (!modules.length) return null
  return {
    channel: normalizeChannel(snapshot.channel || id),
    url: safeText(snapshot.url),
    catalog: {
      schema_version: Number(snapshot?.catalog?.schema_version || 1),
      generated_at: safeText(snapshot?.catalog?.generated_at || snapshot?.catalog?.generatedAt || ''),
      modules
    },
    from_cache: true
  }
}

export const writeCachedCatalogSnapshot = (channel, payload) => {
  const id = safeText(channel)
  if (!id || !payload?.catalog || !Array.isArray(payload.catalog.modules) || !payload.catalog.modules.length) return
  const cacheMap = readMap(MODULE_CATALOG_CACHE_STORAGE_KEY)
  cacheMap[id] = {
    channel: normalizeChannel(payload.channel || id),
    url: safeText(payload.url),
    stored_at: new Date().toISOString(),
    catalog: {
      schema_version: Number(payload?.catalog?.schema_version || 1),
      generated_at: safeText(payload?.catalog?.generated_at || payload?.catalog?.generatedAt || ''),
      modules: payload.catalog.modules
    }
  }
  writeStorageJson(MODULE_CATALOG_CACHE_STORAGE_KEY, cacheMap)
}

export const buildManifestCacheKey = (url) => safeText(toAbsoluteUrl(url))

export const readCachedManifestSnapshot = (url) => {
  const cacheKey = buildManifestCacheKey(url)
  if (!cacheKey) return null
  const cacheMap = readMap(MODULE_MANIFEST_CACHE_STORAGE_KEY)
  const snapshot = cacheMap?.[cacheKey]
  if (!snapshot || typeof snapshot !== 'object') return null
  if (!safeText(snapshot.module_id) || !safeText(snapshot.version) || !safeText(snapshot.package_url)) return null
  return {
    ...snapshot,
    url: cacheKey,
    from_cache: true
  }
}

export const writeCachedManifestSnapshot = (manifest) => {
  const cacheKey = buildManifestCacheKey(manifest?.url)
  if (!cacheKey || !safeText(manifest?.module_id) || !safeText(manifest?.version) || !safeText(manifest?.package_url)) {
    return
  }
  const cacheMap = readMap(MODULE_MANIFEST_CACHE_STORAGE_KEY)
  cacheMap[cacheKey] = {
    url: cacheKey,
    stored_at: new Date().toISOString(),
    schema_version: Number(manifest?.schema_version || 1),
    module_id: safeText(manifest?.module_id),
    module_name: safeText(manifest?.module_name || manifest?.module_id),
    version: safeText(manifest?.version),
    package_url: safeText(manifest?.package_url),
    package_urls: toUniqueTextList(manifest?.package_urls),
    package_sha256: safeText(manifest?.package_sha256),
    package_size: Number(manifest?.package_size || 0),
    channel: safeText(manifest?.channel),
    entry_path: safeText(manifest?.entry_path || 'index.html'),
    min_compatible_version: safeText(manifest?.min_compatible_version),
    published_at: safeText(manifest?.published_at),
    release_notes: safeText(manifest?.release_notes),
    open_url: safeText(manifest?.open_url),
    // 保留全部参与 Ed25519 验签的安全元数据，避免离线/弱网回落本地缓存时触发 MODULE_SIGNATURE_MISSING
    ...(manifest?.signature && typeof manifest.signature === 'object' ? { signature: manifest.signature } : {}),
    ...(manifest?.compat && typeof manifest.compat === 'object' ? { compat: manifest.compat } : {}),
    ...(manifest?.publisher_key_id ? { publisher_key_id: safeText(manifest.publisher_key_id) } : {}),
    ...(manifest?.release_seq !== null &&
    manifest?.release_seq !== undefined &&
    String(manifest.release_seq).trim() !== '' &&
    Number.isFinite(Number(manifest.release_seq))
      ? { release_seq: Number(manifest.release_seq) }
      : {}),
    ...(Array.isArray(manifest?.permissions) ? { permissions: manifest.permissions } : {}),
    ...(manifest?.protocol_version !== undefined ? { protocol_version: manifest.protocol_version } : {}),
    ...(manifest?.sdk_version ? { sdk_version: safeText(manifest.sdk_version) } : {}),
    ...(manifest?.sdk_sha256 ? { sdk_sha256: safeText(manifest.sdk_sha256) } : {}),
    ...(manifest?.sdk_protocol_version !== undefined ? { sdk_protocol_version: manifest.sdk_protocol_version } : {})
  }
  writeStorageJson(MODULE_MANIFEST_CACHE_STORAGE_KEY, cacheMap)
}

export const deleteCachedManifestSnapshot = (url) => {
  const cacheKey = buildManifestCacheKey(url)
  if (!cacheKey) return false
  const cacheMap = readMap(MODULE_MANIFEST_CACHE_STORAGE_KEY)
  if (!cacheMap || typeof cacheMap !== 'object' || !(cacheKey in cacheMap)) return false
  delete cacheMap[cacheKey]
  writeStorageJson(MODULE_MANIFEST_CACHE_STORAGE_KEY, cacheMap)
  return true
}
