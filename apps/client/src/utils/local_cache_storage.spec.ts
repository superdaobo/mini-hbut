import { afterEach, describe, expect, it, vi } from 'vitest'
import { persistCacheEntry, readStoredEntry } from './local_cache_storage'

const setup = (count = 0) => {
  const entries = new Map<string, string>()
  for (let i = 0; i < count; i += 1) {
    entries.set('cache:entry' + i, JSON.stringify({ data: {}, timestamp: i + 1 }))
  }
  entries.set('unrelated', 'preferences')
  const storage = {
    get length() { return entries.size },
    key: vi.fn((index: number) => [...entries.keys()][index]),
    getItem: vi.fn((key: string) => entries.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { entries.set(key, value) }),
    removeItem: vi.fn((key: string) => { entries.delete(key) })
  }
  vi.stubGlobal('localStorage', storage)
  return { entries, storage }
}

describe('客户端本地缓存写入成本与隔离', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('未超预算时写入不读取任何已有缓存，包括总键数超过上限但缓存数未超限的情况', () => {
    for (const count of [0, 100, 219]) {
      const { storage } = setup(count)
      persistCacheEntry('schedule:a', { data: {}, timestamp: 400 })
      expect(storage.getItem).not.toHaveBeenCalled()
      if (count < 219) expect(storage.key).not.toHaveBeenCalled()
    }
  })

  it('超限才扫描一次，优先淘汰损坏和最旧条目，不碰其他键', () => {
    const { storage, entries } = setup(220)
    entries.set('cache:broken', '{')
    persistCacheEntry('new', { data: true, timestamp: 900 })
    expect(storage.getItem).toHaveBeenCalledTimes(222)
    expect([...entries.keys()]).not.toContain('cache:broken')
    expect(entries.has('cache:entry0')).toBe(false)
    expect(entries.size).toBe(221)
    expect(entries.get('unrelated')).toBe('preferences')
    expect(readStoredEntry('new')?.data).toBe(true)
  })

  it('超配额只重试一次，禁用存储时不抛异常', () => {
    const { storage, entries } = setup(50)
    storage.setItem.mockImplementationOnce(() => { throw new DOMException('', 'QuotaExceededError') })
    persistCacheEntry('grades:a', { data: { success: true }, timestamp: 500 })
    expect(storage.setItem).toHaveBeenCalledTimes(2)
    expect(entries.get('unrelated')).toBe('preferences')
    expect(entries.size).toBe(12)
    storage.getItem.mockImplementation(() => { throw new Error('denied') })
    expect(readStoredEntry('grades:a')).toBeNull()
  })

  it('只存内存的教室记录跳过序列化，静态资源与普通数据的上限分别生效', () => {
    const { storage } = setup()
    const toJSON = vi.fn()
    persistCacheEntry('classroom:1', { data: { toJSON }, timestamp: 50 })
    expect(toJSON).not.toHaveBeenCalled()
    const entry = { data: 'a'.repeat(200 * 1024), timestamp: 52 }
    persistCacheEntry('grades:1', entry)
    persistCacheEntry('static_resource:x', entry)
    expect(storage.setItem).toHaveBeenCalledTimes(1)
    expect(readStoredEntry('grades:1')).toBeNull()
    expect(readStoredEntry('static_resource:x')).toEqual(entry)
  })
})
