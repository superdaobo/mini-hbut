// src/features/appCenter/rememberedApps.spec.ts
import { describe, expect, it } from 'vitest'

import {
  clearRememberedAppLogins,
  forgetAppLogin,
  isAppLoginRemembered,
  listRememberedAppLogins,
  rememberAppLogin,
  type RememberedAppsStorageLike
} from './rememberedApps'

const createMemoryStorage = (): RememberedAppsStorageLike & { dump: () => Record<string, string> } => {
  const map = new Map<string, string>()
  return {
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    setItem: (key, value) => {
      map.set(key, String(value))
    },
    removeItem: (key) => {
      map.delete(key)
    },
    dump: () => Object.fromEntries(map.entries())
  }
}

describe('rememberedApps 按学号隔离与最小持久化', () => {
  it('按 (studentId, appKey) 记住、查询、列表、撤销与清空', () => {
    const store = createMemoryStorage()

    expect(isAppLoginRemembered('2025000001', 'forum', store)).toBe(false)
    expect(rememberAppLogin('2025000001', 'forum', '校园论坛', store, 1760000100)).toBe(true)
    expect(rememberAppLogin('2025000001', 'wiki', '校园百科', store, 1760000200)).toBe(true)

    expect(isAppLoginRemembered('2025000001', 'forum', store)).toBe(true)
    expect(listRememberedAppLogins('2025000001', store)).toEqual([
      { appId: 'wiki', appName: '校园百科', rememberedAt: 1760000200 },
      { appId: 'forum', appName: '校园论坛', rememberedAt: 1760000100 }
    ])

    // 重复记住同一应用只更新一条，不产生重复项
    expect(rememberAppLogin('2025000001', 'forum', '校园论坛新版', store, 1760000300)).toBe(true)
    expect(listRememberedAppLogins('2025000001', store)).toEqual([
      { appId: 'forum', appName: '校园论坛新版', rememberedAt: 1760000300 },
      { appId: 'wiki', appName: '校园百科', rememberedAt: 1760000200 }
    ])

    // 撤销单个应用
    expect(forgetAppLogin('2025000001', 'forum', store)).toBe(true)
    expect(isAppLoginRemembered('2025000001', 'forum', store)).toBe(false)
    expect(isAppLoginRemembered('2025000001', 'wiki', store)).toBe(true)
    expect(forgetAppLogin('2025000001', 'not-exists', store)).toBe(false)

    // 清空该学号全部记录
    clearRememberedAppLogins('2025000001', store)
    expect(listRememberedAppLogins('2025000001', store)).toEqual([])
  })

  it('不同学号分桶完全隔离，切换账号互不干扰', () => {
    const store = createMemoryStorage()

    rememberAppLogin('2025000001', 'forum', '校园论坛', store, 100)
    expect(isAppLoginRemembered('2025000001', 'forum', store)).toBe(true)
    expect(isAppLoginRemembered('2025000002', 'forum', store)).toBe(false)

    rememberAppLogin('2025000002', 'wiki', '校园百科', store, 200)
    clearRememberedAppLogins('2025000001', store)

    expect(isAppLoginRemembered('2025000001', 'forum', store)).toBe(false)
    expect(isAppLoginRemembered('2025000002', 'wiki', store)).toBe(true)
  })

  it('只存储公开元数据（appId / appName / rememberedAt），绝不含 token / code / secret', () => {
    const store = createMemoryStorage()
    rememberAppLogin('2025000001', 'forum', '校园论坛', store, 1760000500)

    const dump = store.dump()
    const keys = Object.keys(dump)
    expect(keys).toHaveLength(1)
    const saved = JSON.parse(dump[keys[0]])
    expect(saved).toHaveLength(1)
    expect(Object.keys(saved[0]).sort()).toEqual(['appId', 'appName', 'rememberedAt'])
  })

  it('空学号 / 空 appKey / 损坏 JSON / 受限存储均安全降级不抛错', () => {
    const store = createMemoryStorage()
    expect(rememberAppLogin('', 'forum', '校园论坛', store)).toBe(false)
    expect(rememberAppLogin('2025000001', '   ', '校园论坛', store)).toBe(false)
    expect(isAppLoginRemembered('', 'forum', store)).toBe(false)
    expect(listRememberedAppLogins('', store)).toEqual([])

    store.setItem('hbu_app_center_remembered_apps_v1:2025000001', '{broken-json')
    expect(listRememberedAppLogins('2025000001', store)).toEqual([])

    const throwingStore: RememberedAppsStorageLike = {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
      removeItem: () => {
        throw new Error('SecurityError')
      }
    }
    expect(isAppLoginRemembered('2025000001', 'forum', throwingStore)).toBe(false)
    expect(rememberAppLogin('2025000001', 'forum', '校园论坛', throwingStore)).toBe(false)
    expect(forgetAppLogin('2025000001', 'forum', throwingStore)).toBe(false)
    expect(() => clearRememberedAppLogins('2025000001', throwingStore)).not.toThrow()
  })
})
