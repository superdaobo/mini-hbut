import { shallowRef } from 'vue'
import type { HomeNoticeEntry } from './home_notice_center'
import { HOME_NOTICE_READ_KEY } from './home_notice_constants'

export { HOME_NOTICE_READ_KEY, HOME_NOTICE_OPENED_EVENT } from './home_notice_constants'
const LIMIT = 500
type ReadStorage = Pick<Storage, 'getItem' | 'setItem'>

/** FNV-1a 只用于辨别公告的内容版本，不是安全签名。 */
export function homeNoticeHash(value: string) {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619)
  return (hash >>> 0).toString(36)
}

export function homeNoticeFingerprint(entry: HomeNoticeEntry) {
  const fields = ['title', 'name', 'summary', 'content', 'body', 'image', 'link']
  const version = homeNoticeHash(JSON.stringify(fields.map(key => String(entry.raw[key] ?? ''))))
  return `${entry.key}::${entry.updatedAt}::${version}`
}

/** 搜索会复制公告并补一个展示摘要。按原始详情版本匹配，不拿搜索生成的摘要计算指纹。 */
export function findOpenedHomeNotice<T extends HomeNoticeEntry>(items: T[], input: unknown): T | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return
  const raw = input as Record<string, unknown>
  const id = String(raw.id ?? raw.key ?? '').trim()
  return items.find(entry => {
    if (entry.raw === raw) return true
    if (String(entry.raw.id ?? entry.raw.key ?? '').trim() !== id) return false
    return ['title', 'name', 'content', 'body', 'updated_at', 'updatedAt', 'date', 'image', 'link']
      .every(key => (entry.raw[key] ?? '') === (raw[key] ?? '')) &&
      (!entry.raw.summary || entry.raw.summary === raw.summary)
  })
}

/** 只存普通“看过”状态，绝不写强确认记录；存储不可用时本次浏览仍可正常标记。 */
export function createHomeNoticeReads(getStorage: () => ReadStorage = () => window.localStorage) {
  let visible = new Set<string>()
  let transient = new Set<string>()
  const readDisk = (): string[] | null => {
    try {
      const raw: unknown = JSON.parse(getStorage().getItem(HOME_NOTICE_READ_KEY) || '[]')
      return Array.isArray(raw) ? [...new Set(raw.filter((s): s is string => typeof s === 'string'))].slice(-LIMIT) : []
    } catch { return null }
  }
  const known = shallowRef(new Set(readDisk() || []))
  const refresh = () => {
    const disk = readDisk()
    if (disk) known.value = new Set([...disk, ...transient])
  }
  const setVisible = (fingerprints: string[]) => {
    visible = new Set(fingerprints)
    transient = new Set([...transient].filter(key => visible.has(key)))
    refresh()
  }
  const mark = (fingerprints: string[]) => {
    if (!fingerprints.length) return
    // 最新磁盘内容保留别的窗口刚读过的条目。超过 500 时仅本页可见条目在内存里继续有效。
    const ordered = [...new Set([...transient, ...(readDisk() ?? known.value), ...fingerprints])]
    const persisted = ordered.slice(-LIMIT)
    try {
      getStorage().setItem(HOME_NOTICE_READ_KEY, JSON.stringify(persisted))
      transient = new Set(ordered.slice(0, ordered.length - persisted.length).filter(key => visible.has(key)))
    } catch {
      transient = new Set(ordered.filter(key => visible.has(key)))
    }
    known.value = new Set([...persisted, ...transient])
  }
  return { has: (fingerprint: string) => known.value.has(fingerprint), setVisible, mark, refresh }
}
