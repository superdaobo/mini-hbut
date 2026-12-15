/** 前端缓存的落盘策略。这里只处理 cache: 命名空间，WebView 的凭据和用户设置不参与淘汰。 */
export interface CacheEnvelope<T = unknown> {
  data: T
  timestamp: number
}

const MAX_LOCAL_CACHE_ENTRIES = 220
const MAX_LOCAL_CACHE_VALUE_BYTES = 180 * 1024

export function getCacheKey(key: unknown): string {
  return `cache:${key}`
}

export function readStoredEntry<T>(key: string): CacheEnvelope<T> | null {
  try {
    const raw = localStorage.getItem(getCacheKey(key))
    if (!raw) return null
    const entry = JSON.parse(raw)
    if (!entry || typeof entry !== 'object' || !('data' in entry)) return null
    const timestamp = Number(entry.timestamp)
    // 旧版用 0 表示仅可离线回看的过期快照，不能丢弃或当成刚刚同步。
    if (!Number.isFinite(timestamp) || timestamp < 0) return null
    return { data: entry.data, timestamp }
  } catch {
    return null
  }
}

function isQuotaExceeded(error: unknown) {
  if (!error || typeof error !== 'object') return false
  const { name, message, code } = error as { name?: unknown; message?: unknown; code?: unknown }
  return code === 22 || /quota|domexception 22/i.test(String(name) + ' ' + String(message))
}

function trimCache(minimumToFree = 0) {
  // 常规写入不能解码全部缓存。只有条数或磁盘配额确实超限时才按时间排序。
  const size = localStorage.length
  if (!minimumToFree && size <= MAX_LOCAL_CACHE_ENTRIES) return
  const keys: string[] = []
  for (let i = 0; i < size; i += 1) {
    const key = localStorage.key(i)
    if (key?.startsWith('cache:')) keys.push(key)
  }
  const count = Math.max(minimumToFree, keys.length - MAX_LOCAL_CACHE_ENTRIES)
  if (count <= 0) return
  const entries = keys.map(key => ({ key, timestamp: readStoredEntry(key.slice(6))?.timestamp ?? 0 }))
  entries.sort((a, b) => a.timestamp - b.timestamp)
  for (const { key } of entries.slice(0, count)) localStorage.removeItem(key)
}

export function persistCacheEntry(key: string, entry: CacheEnvelope): void {
  // 空教室由 SQLite 负责持久化，无须为大结果集在主线程上做序列化。
  if (key.startsWith('classroom:')) return
  let payload: string
  try {
    payload = JSON.stringify(entry)
  } catch {
    return
  }
  const budget = key.startsWith('static_resource:') ? 2.5 * 1024 * 1024 : MAX_LOCAL_CACHE_VALUE_BYTES
  if (payload.length > budget) return
  const storageKey = getCacheKey(key)
  try {
    try {
      localStorage.setItem(storageKey, payload)
    } catch (error) {
      if (!isQuotaExceeded(error)) return
      trimCache(40)
      localStorage.setItem(storageKey, payload)
    }
    trimCache()
  } catch {
    // 配额重试仍失败或系统禁用了存储时，调用方已保留内存副本。
  }
}
