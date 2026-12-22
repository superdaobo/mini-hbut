import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  detectRuntime,
  isDesktopLike,
  isHarmonyLike,
  isHarmonyRuntime,
  isMobileLike
} from './runtime'
import { getLocalBridgeBase, isNativeHostRuntime, isTauriRuntime } from './native'
import { handleAuthPost } from '../utils/axios_adapter/auth'
import { post as axiosAdapterPost } from '../utils/axios_adapter/post'
import { get as axiosAdapterGet } from '../utils/axios_adapter/get'
import {
  loadRememberedCredential,
  saveRememberedCredential
} from '../utils/credential_storage'
import {
  bridgeFetch,
  getBridgeSessionToken,
  resetBridgeSessionToken
} from '../utils/bridge_auth'
import { setNightModePreference } from '../utils/night_mode'
import { resolveCampusGuideBaseUrl } from '../features/campus-guide/config'
import { resolveCampusMapDirectionUrl } from '../features/campus-map/services/walking_route_service'
import { resolveTowerGoBaseUrl } from '../utils/towergo_api'
import { buildMediaCapabilityUrl } from '../utils/bridge_media_capability'
import {
  getAppDisplayName,
  setHarmonyStoreBuildOverrideForTests
} from '../config/app_store_policy'
import { SYSTEM_UI_SETTINGS } from '../config/ui_settings'
import { applyUiSettings } from '../utils/ui_settings'

const host = globalThis as Record<string, unknown>

describe('HarmonyOS NEXT 全链路一致性契约（登录 / 核心业务 / 凭据 / 状态栏 / 桥接）', () => {
  const originalBridge = host.__MINIHBUT_OHOS__
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    localStorage.clear()
    resetBridgeSessionToken()
    setHarmonyStoreBuildOverrideForTests(null)
  })

  afterEach(() => {
    if (originalBridge === undefined) {
      delete host.__MINIHBUT_OHOS__
    } else {
      host.__MINIHBUT_OHOS__ = originalBridge
    }
    globalThis.fetch = originalFetch
    resetBridgeSessionToken()
    setHarmonyStoreBuildOverrideForTests(null)
    vi.restoreAllMocks()
  })

  it('鸿蒙宿主被识别为移动端原生宿主而非桌面 Web，且本地桥基址严格为 /bridge', () => {
    host.__MINIHBUT_OHOS__ = { invoke: vi.fn() }
    expect(detectRuntime()).toBe('harmony')
    expect(isHarmonyRuntime()).toBe(true)
    expect(isTauriRuntime()).toBe(false)
    expect(isNativeHostRuntime()).toBe(true)
    expect(isHarmonyLike()).toBe(true)
    expect(isMobileLike()).toBe(true)
    expect(isDesktopLike()).toBe(false)
    expect(getLocalBridgeBase()).toBe('/bridge')
    expect(resolveCampusGuideBaseUrl()).toBe('/bridge/campus-guide')
    expect(resolveTowerGoBaseUrl()).toBe('/bridge/towergo')
    expect(resolveCampusMapDirectionUrl()).toBe('/bridge/campus-map/direction')
  })

  it('门户登录、成绩、课表、选课、学习通在鸿蒙下 100% 走 invokeNative，绝不误发 /bridge/login 或 127.0.0.1:4399', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('HarmonyOS 核心业务绝不应回退到 HTTP bridge fetch')
    })
    globalThis.fetch = fetchSpy as unknown as typeof fetch

    const calls: Array<{ cmd: string; args: Record<string, unknown> }> = []
    host.__MINIHBUT_OHOS__ = {
      invoke: vi.fn(async (cmd: string, argsJson: string) => {
        const parsed = JSON.parse(argsJson || '{}') as Record<string, unknown>
        calls.push({ cmd, args: parsed })
        if (cmd === 'login') {
          return JSON.stringify({
            ok: true,
            data: { student_id: '2510621213', student_name: '测试同学', role: 'student' }
          })
        }
        if (cmd === 'sync_grades') {
          return JSON.stringify({ ok: true, data: { success: true, data: [{ course_name: '高等数学' }] } })
        }
        if (cmd === 'sync_schedule') {
          return JSON.stringify({ ok: true, data: { success: true, data: [], meta: { semester: '2026-2027-1' } } })
        }
        if (cmd === 'fetch_semesters') {
          return JSON.stringify({ ok: true, data: { success: true, semesters: ['2026-2027-1'] } })
        }
        if (cmd === 'fetch_course_selection_overview') {
          return JSON.stringify({ ok: true, data: { success: true, rounds: [] } })
        }
        if (cmd === 'chaoxing_fetch_courses') {
          return JSON.stringify({ ok: true, data: { success: true, courses: [] } })
        }
        return JSON.stringify({ ok: true, data: { success: true } })
      })
    }

    const loginRes = (await handleAuthPost('/api/v2/start_login', {
      username: '2510621213',
      password: 'secret-password'
    })) as { data: { success: boolean; data?: { student_id?: string } } }
    expect(loginRes.data.success).toBe(true)
    expect(loginRes.data.data?.student_id).toBe('2510621213')

    const gradesRes = (await axiosAdapterPost('/api/v2/quick_fetch', {})) as {
      data: { success: boolean; data?: Array<{ course_name: string }> }
    }
    expect(gradesRes.data.success).toBe(true)
    expect(gradesRes.data.data?.[0]?.course_name).toBe('高等数学')

    const semRes = (await axiosAdapterGet('/api/v2/semesters')) as {
      data: { success: boolean; semesters?: string[] }
    }
    expect(semRes.data.success).toBe(true)

    await axiosAdapterPost('/api/v2/schedule/query', { semester: '2026-2027-1' })
    await axiosAdapterPost('/api/v2/course_selection/overview', {})
    await axiosAdapterPost('/api/v2/chaoxing/courses', {})

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(calls.map((c) => c.cmd)).toEqual([
      'login',
      'sync_grades',
      'fetch_semesters',
      'sync_schedule',
      'fetch_course_selection_overview',
      'chaoxing_fetch_courses'
    ])
  })

  it('记住密码在鸿蒙下直达 Rust HardwareSecretStore 命令而非降级明文/Web 备份', async () => {
    const vault = new Map<string, string>()
    host.__MINIHBUT_OHOS__ = {
      invoke: vi.fn(async (cmd: string, argsJson: string) => {
        const parsed = JSON.parse(argsJson || '{}') as Record<string, string>
        const key = parsed.accountKey || parsed.account_key || ''
        if (cmd === 'save_remembered_credential') {
          if (parsed.password) vault.set(key, parsed.password)
          else vault.delete(key)
          return JSON.stringify({ ok: true, data: null })
        }
        if (cmd === 'load_remembered_credential') {
          return JSON.stringify({ ok: true, data: vault.get(key) ?? null })
        }
        return JSON.stringify({ ok: true, data: null })
      })
    }

    const saved = await saveRememberedCredential('hbut:2510621213', 'hw-protected-secret')
    expect(saved).toBe(true)
    expect(vault.get('hbut:2510621213')).toBe('hw-protected-secret')

    const loaded = await loadRememberedCredential('hbut:2510621213')
    expect(loaded).toBe('hw-protected-secret')
  })

  it('深浅色模式切换同步调用鸿蒙原生 setSystemBarTone，避免白底白字状态栏', () => {
    const setSystemBarTone = vi.fn(() => true)
    host.__MINIHBUT_OHOS__ = {
      invoke: vi.fn(),
      setSystemBarTone
    }

    setNightModePreference('light')
    expect(setSystemBarTone).toHaveBeenLastCalledWith('light')

    setNightModePreference('dark')
    expect(setSystemBarTone).toHaveBeenLastCalledWith('dark')
  })

  it('鸿蒙内存态 /bridge 请求自动附带高熵 Bearer 令牌且媒体能力串默认走 /bridge', async () => {
    const fetchSpy = vi.fn(
      async (_input: unknown, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 })
    )
    globalThis.fetch = fetchSpy as unknown as typeof fetch

    host.__MINIHBUT_OHOS__ = {
      invoke: vi.fn(async (cmd: string) => {
        if (cmd === 'bridge_session_token') {
          return JSON.stringify({ ok: true, data: 'ohos-session-token-xyz' })
        }
        return JSON.stringify({ ok: true, data: null })
      })
    }

    expect(await getBridgeSessionToken()).toBe('ohos-session-token-xyz')
    await bridgeFetch('/bridge/health')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const callInit = fetchSpy.mock.calls[0]?.[1] as { headers?: Record<string, string> } | undefined
    expect(callInit?.headers?.Authorization).toBe('Bearer ohos-session-token-xyz')

    const mediaUrl = await buildMediaCapabilityUrl('https://s1.ananas.chaoxing.com/video/demo.mp4', {
      now: 1700000000
    })
    expect(mediaUrl.startsWith('/bridge/proxy/video?url=')).toBe(true)
    expect(mediaUrl).not.toContain('127.0.0.1:4399')
  })

  it('应用前台品牌名仅在鸿蒙商店构建下切为「觅里校园」，其余五端保持 Mini-HBUT', () => {
    setHarmonyStoreBuildOverrideForTests(false)
    expect(getAppDisplayName()).toBe('Mini-HBUT')

    setHarmonyStoreBuildOverrideForTests(true)
    expect(getAppDisplayName()).toBe('觅里校园')
  })

  it('鸿蒙运行时启用液态玻璃单层硬件快车道，其余端保持原管线零回归', () => {
    const attrs = new Map<string, string>()
    const stubDoc = {
      documentElement: {
        style: { setProperty: vi.fn(), removeProperty: vi.fn() },
        classList: { contains: () => false, add: vi.fn(), remove: vi.fn() },
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        removeAttribute: (k: string) => attrs.delete(k),
        getAttribute: (k: string) => attrs.get(k) ?? null
      },
      getElementById: () => null
    }
    vi.stubGlobal('document', stubDoc)
    try {
      delete host.__MINIHBUT_OHOS__
      applyUiSettings({ ...SYSTEM_UI_SETTINGS, appearanceTheme: 'liquid-glass' })
      expect(attrs.get('data-ui-glass-engine')).toBeUndefined()

      host.__MINIHBUT_OHOS__ = { invoke: vi.fn() }
      applyUiSettings({ ...SYSTEM_UI_SETTINGS, appearanceTheme: 'liquid-glass' })
      expect(attrs.get('data-ui-glass-engine')).toBe('hw-single-layer')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
