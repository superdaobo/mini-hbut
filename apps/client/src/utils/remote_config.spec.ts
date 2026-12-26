import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DEFAULT_CHAOXING_INVITE_CODE,
  getChaoxingClassConfig,
  normalizeChaoxingClassConfig,
  normalizeRemoteConfig,
  persistChaoxingInviteCode,
  resolveChaoxingInviteCode
} from './remote_config'
import { DEFAULT_CONFIG, REMOTE_CONFIG_SNAPSHOT_KEY } from './remote_config_defaults'

describe('remote config module center defaults', () => {
  it('does not inject local game modules when remote config is missing or empty', () => {
    expect(normalizeRemoteConfig({}).module_center.modules).toEqual([])
    expect(normalizeRemoteConfig({ module_center: { modules: [] } }).module_center.modules).toEqual([])
    expect(normalizeRemoteConfig({ more_modules: { modules: [] } }).module_center.modules).toEqual([])
    expect(normalizeRemoteConfig(DEFAULT_CONFIG).module_center.modules).toEqual([])
  })

  it('returns only modules explicitly provided by remote config', () => {
    const config = normalizeRemoteConfig({
      module_center: {
        modules: [
          { id: 'hbut_gomoku', name: '湖工五子棋', order: 2 },
          { id: 'hecheng_hugongda', name: '合成湖工大', order: 1 }
        ]
      }
    })

    expect(config.module_center.modules.map((item) => item.id)).toEqual([
      'hbut_gomoku',
      'hecheng_hugongda'
    ])
  })

  it('keeps the default game platform disabled without overriding explicit remote values', () => {
    expect(normalizeRemoteConfig(DEFAULT_CONFIG).game_platform.enabled).toBe(false)
    expect(normalizeRemoteConfig({ game_platform: { enabled: false } }).game_platform.enabled).toBe(
      false
    )
    expect(normalizeRemoteConfig({ game_platform: { enabled: true } }).game_platform.enabled).toBe(
      true
    )
  })
})

describe('remote config module center snapshot fallback', () => {
  const createMemoryStorage = () => {
    const map = new Map<string, string>()
    return {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(String(key), String(value))
      },
      removeItem: (key: string) => {
        map.delete(key)
      }
    }
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('keeps cached snapshot modules when remote config fetch fails', async () => {
    const storage = createMemoryStorage()
    storage.setItem(
      REMOTE_CONFIG_SNAPSHOT_KEY,
      JSON.stringify({
        module_center: {
          channel: 'main',
          modules: [{ id: 'hbut_gomoku', name: '湖工五子棋', order: 8 }]
        }
      })
    )
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline')
      })
    )
    vi.resetModules()

    const { fetchRemoteConfig: fetchWithFreshState } = await import('./remote_config')
    const config = await fetchWithFreshState({ force: true })

    expect(config.module_center.modules.map((item) => item.id)).toEqual(['hbut_gomoku'])
  })

  it('returns no modules when all requests fail without a snapshot', async () => {
    vi.stubGlobal('localStorage', createMemoryStorage())
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline')
      })
    )
    vi.resetModules()

    const { fetchRemoteConfig: fetchWithFreshState } = await import('./remote_config')
    const config = await fetchWithFreshState({ force: true })

    expect(config.module_center.modules).toEqual([])
  })
})

describe('remote config chaoxing_class (invite-only)', () => {
  beforeEach(() => {
    try {
      localStorage.removeItem('hbu_chaoxing_invite_code_cache_v1')
    } catch {
      /* ignore */
    }
  })

  it('defaults to built-in invite 18853572 without hardcoded course meta', () => {
    const config = normalizeRemoteConfig({})
    expect(config.chaoxing_class.invite_code).toBe(DEFAULT_CHAOXING_INVITE_CODE)
    expect(config.chaoxing_class.invite_code).toBe('18853572')
    expect(config.chaoxing_class.course_id || '').toBe('')
    expect(config.chaoxing_class.course_name || '').toBe('')
  })

  it('accepts remote invite_code only', () => {
    const config = normalizeRemoteConfig({
      chaoxing_class: {
        invite_code: '99990001'
      }
    })
    expect(config.chaoxing_class.invite_code).toBe('99990001')
    expect(config.chaoxing_class.course_id || '').toBe('')
  })

  it('normalizeChaoxingClassConfig accepts camelCase inviteCode', () => {
    const block = normalizeChaoxingClassConfig({
      inviteCode: '88880002'
    })
    expect(block.invite_code).toBe('88880002')
  })

  it('getChaoxingClassConfig reads invite from provided config', () => {
    const got = getChaoxingClassConfig({
      chaoxing_class: { invite_code: '77770003' }
    })
    expect(got.invite_code).toBe('77770003')
  })

  it('uses cached invite when remote block empty', () => {
    persistChaoxingInviteCode('55550001')
    expect(resolveChaoxingInviteCode({})).toBe('55550001')
    expect(normalizeChaoxingClassConfig({}).invite_code).toBe('55550001')
  })

  it('persists explicit invite when requested', () => {
    normalizeChaoxingClassConfig({ invite_code: '44440001' }, { persistInvite: true })
    expect(resolveChaoxingInviteCode({})).toBe('44440001')
  })
})
