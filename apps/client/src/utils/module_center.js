const DEFAULT_MODULE_CDN_BASE = 'https://hbut.6661111.xyz/modules'

export const DEFAULT_MODULE_CENTER = Object.freeze({
  channel: 'main',
  modules: Object.freeze([])
})

const safeText = (value) => String(value ?? '').trim()
const firstNonEmpty = (...values) => {
  for (const value of values) {
    const text = safeText(value)
    if (text) return text
  }
  return ''
}
const toBool = (value) => value === true || value === 1 || value === '1'
const safeNumber = (value, fallback = 0) => {
  const num = Number(value)
  return Number.isFinite(num) ? num : fallback
}

export const normalizeModuleCenterChannel = (value, fallback = 'main') => {
  const normalized = safeText(value).toLowerCase()
  if (normalized === 'latest') return 'latest'
  if (normalized === 'dev') return 'dev'
  if (normalized === 'main') return 'main'
  return fallback === 'dev' || fallback === 'latest' ? fallback : 'main'
}

export const buildModuleManifestUrl = ({
  rawUrl = '',
  channel = DEFAULT_MODULE_CENTER.channel,
  moduleId = '',
  moduleCdnBase = DEFAULT_MODULE_CDN_BASE
} = {}) => {
  const explicit = safeText(rawUrl)
  const normalizedChannel = normalizeModuleCenterChannel(channel)
  const id = safeText(moduleId)
  const base = safeText(moduleCdnBase).replace(/\/+$/, '') || DEFAULT_MODULE_CDN_BASE
  if (explicit) {
    try {
      return new URL(explicit, `${base}/${normalizedChannel}/`).toString()
    } catch {
      return explicit
    }
  }
  return id ? `${base}/${normalizedChannel}/${id}/manifest.json` : ''
}

export const normalizeModuleCenterEntry = (
  value,
  index = 0,
  channel = DEFAULT_MODULE_CENTER.channel,
  options = {}
) => {
  const raw = value && typeof value === 'object' ? value : {}
  const id = firstNonEmpty(raw.id, raw.module_id)
  if (!id) return null

  const kindText = safeText(raw.kind || raw.type).toLowerCase()
  const kind = kindText === 'internal' || id === 'shuake' ? 'internal' : 'remote'
  const view = firstNonEmpty(raw.view, raw.route, id === 'shuake' ? 'more_shuake' : '')
  const order = safeNumber(raw.order, index + 1)

  return {
    id,
    name: firstNonEmpty(raw.name, raw.module_name, raw.title, id),
    icon: firstNonEmpty(raw.icon, id === 'shuake' ? '🔐' : kind === 'remote' ? '📦' : '🧩'),
    description: firstNonEmpty(raw.description, raw.desc),
    key_required: id === 'shuake' || toBool(raw.key_required || raw.keyRequired),
    kind,
    view,
    order,
    min_compatible_version: firstNonEmpty(raw.min_compatible_version, raw.minCompatibleVersion),
    // #1168 T07：新契约字段（可选）。旧条目缺省时保持 undefined/0，消费方按「未知」处理，
    // 不得因此把条目判成可信或可本地加载。
    release_seq: safeNumber(raw.release_seq ?? raw.releaseSeq, 0),
    permissions: Array.isArray(raw.permissions)
      ? raw.permissions.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim())
      : [],
    publisher_key_id: firstNonEmpty(raw.publisher_key_id, raw.publisherKeyId),
    bridge_protocol: safeNumber(raw.bridge_protocol ?? raw.bridgeProtocol, 0),
    manifest_url:
      kind === 'remote'
        ? buildModuleManifestUrl({
            rawUrl: firstNonEmpty(raw.manifest_url, raw.manifestUrl),
            channel,
            moduleId: id,
            moduleCdnBase: options.moduleCdnBase
          })
        : ''
  }
}

const mergeRemoteCatalogFields = (item, catalogItem, channel, moduleCdnBase) => {
  if (!item || item.kind !== 'remote' || !catalogItem) return item
  return {
    ...catalogItem,
    ...item,
    kind: 'remote',
    manifest_url: firstNonEmpty(
      catalogItem.manifest_url,
      catalogItem.manifestUrl,
      item.manifest_url,
      buildModuleManifestUrl({ channel, moduleId: item.id, moduleCdnBase })
    )
  }
}

export const buildModuleCenterCards = ({
  channel = DEFAULT_MODULE_CENTER.channel,
  configuredModules = [],
  catalogModules = [],
  moduleCdnBase = DEFAULT_MODULE_CDN_BASE
} = {}) => {
  const normalizedChannel = normalizeModuleCenterChannel(channel)
  const normalize = (item, index) =>
    normalizeModuleCenterEntry(item, index, normalizedChannel, { moduleCdnBase })

  const normalizedCatalogModules = (Array.isArray(catalogModules) ? catalogModules : [])
    .map(normalize)
    .filter(Boolean)
  const catalogMap = new Map(normalizedCatalogModules.map((item) => [item.id, item]))

  const normalizedConfiguredModules = (Array.isArray(configuredModules) ? configuredModules : [])
    .map(normalize)
    .filter(Boolean)

  // 模块展示只来自云端配置与云端 catalog，不再注入任何本地默认游戏。
  const mergedById = new Map()
  for (const item of normalizedConfiguredModules) {
    const catalogItem = catalogMap.get(item.id)
    mergedById.set(
      item.id,
      mergeRemoteCatalogFields(item, catalogItem, normalizedChannel, moduleCdnBase)
    )
  }
  for (const item of normalizedCatalogModules) {
    if (mergedById.has(item.id)) continue
    mergedById.set(item.id, item)
  }

  return [...mergedById.values()].sort((a, b) => {
    const orderDelta = safeNumber(a.order, 999) - safeNumber(b.order, 999)
    if (orderDelta !== 0) return orderDelta
    if (a.kind === 'internal' && b.kind !== 'internal') return -1
    if (a.kind !== 'internal' && b.kind === 'internal') return 1
    return safeText(a.id).localeCompare(safeText(b.id))
  })
}
