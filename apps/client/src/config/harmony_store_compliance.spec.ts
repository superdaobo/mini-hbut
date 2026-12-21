import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  HARMONY_STORE_BLOCKED_MODULE_IDS,
  allowsInAppGithubUpdater,
  filterAllowedModules,
  getFeaturePolicy,
  getUpdateCheckMode,
  isAiChatAllowed,
  isAppStoreBuild,
  isCustomJavaScriptAllowed,
  isDeepLinkAllowed,
  isGameCenterAllowed,
  isHarmonyStoreBuild,
  isHotUpdateAllowed,
  isModuleAllowed,
  isRemoteModulesAllowed,
  isSponsorEntryAllowed,
  isViewAllowed,
  setAppStoreBuildOverrideForTests,
  setAppStoreSessionOverrideForTests,
  setHarmonyStoreBuildOverrideForTests
} from './app_store_policy'
import {
  acceptPrivacyConsent,
  hasPrivacyConsent,
  isBackgroundNetworkAllowed,
  revokePrivacyConsent,
  setPrivacyConsentRequiredOverrideForTests
} from '../utils/privacy_consent'
import {
  applyAppStoreRemoteConfigClamp,
  fetchRemoteConfig,
  normalizeRemoteConfig,
  refreshRemoteConfigFromNetwork
} from '../utils/remote_config.js'
import { checkForUpdates, downloadUpdate } from '../utils/updater.js'
import { runUsageStatsUpload, sendUsageHeartbeat } from '../utils/usage_uploader.js'
import { wipeAllLocalUserData } from '../utils/local_data_wipe'
import { markTestAccountSession, clearTestAccountSession } from '../utils/test_account.js'

const createMemoryStorage = () => {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, String(value))
    },
    removeItem: (key: string) => {
      map.delete(key)
    },
    clear: () => {
      map.clear()
    },
    _map: map
  }
}

describe('HarmonyOS 商店全会话合规裁剪与隐私门控（#1498）', () => {
  afterEach(() => {
    setAppStoreBuildOverrideForTests(null)
    setHarmonyStoreBuildOverrideForTests(null)
    setAppStoreSessionOverrideForTests(null)
    setPrivacyConsentRequiredOverrideForTests(null)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('VITE_HARMONY_STORE_BUILD=1 在未登录 / 演示 / 真实登录三会话态全量禁止高风险能力（零 AB 面）', () => {
    setHarmonyStoreBuildOverrideForTests(true)
    setAppStoreBuildOverrideForTests(false)

    const sessions = [
      { label: 'guest', isLoggedIn: false, isDemoSession: false },
      { label: 'demo', isLoggedIn: true, isDemoSession: true },
      { label: 'real-student', isLoggedIn: true, isDemoSession: false }
    ]

    const blockedIds = [
      'more',
      'more_module_host',
      'game_center',
      'app_center',
      'ai',
      'forum',
      'config',
      'service_stats'
    ]

    for (const session of sessions) {
      setAppStoreSessionOverrideForTests({
        isLoggedIn: session.isLoggedIn,
        isDemoSession: session.isDemoSession
      })
      expect(isHarmonyStoreBuild(), session.label).toBe(true)
      expect(isAppStoreBuild(), session.label).toBe(false)
      expect(allowsInAppGithubUpdater(), session.label).toBe(false)
      expect(getUpdateCheckMode(), session.label).toBe('huawei_appgallery')

      const policy = getFeaturePolicy(session)
      expect(policy.remoteCode, session.label).toBe(false)
      expect(policy.remoteModules, session.label).toBe(false)
      expect(policy.customJavaScript, session.label).toBe(false)
      expect(policy.externalAI, session.label).toBe(false)
      expect(policy.userGeneratedContent, session.label).toBe(false)
      expect(policy.debugTools, session.label).toBe(false)
      expect(policy.serviceStats, session.label).toBe(false)

      expect(isHotUpdateAllowed(), session.label).toBe(false)
      expect(isRemoteModulesAllowed(), session.label).toBe(false)
      expect(isCustomJavaScriptAllowed(), session.label).toBe(false)
      expect(isAiChatAllowed(), session.label).toBe(false)
      expect(isGameCenterAllowed(), session.label).toBe(false)
      expect(
        isSponsorEntryAllowed({
          isLoggedIn: session.isLoggedIn,
          isDemoSession: session.isDemoSession
        }),
        session.label
      ).toBe(false)

      for (const id of blockedIds) {
        expect(HARMONY_STORE_BLOCKED_MODULE_IDS.has(id), id).toBe(true)
        expect(isModuleAllowed(id, session), `${session.label}:module:${id}`).toBe(false)
        expect(isViewAllowed(id, session), `${session.label}:view:${id}`).toBe(false)
        expect(isDeepLinkAllowed(id, session), `${session.label}:deeplink:${id}`).toBe(false)
      }

      // 合法核心校园模块仍全态可用（含课表、成绩、考试、电费、图书、隐私与数据管理）
      const visible = filterAllowedModules(
        [
          { id: 'schedule' },
          { id: 'grades' },
          { id: 'exams' },
          { id: 'electricity' },
          { id: 'library' },
          { id: 'privacy_data' },
          { id: 'ai' },
          { id: 'game_center' },
          { id: 'more' }
        ],
        session
      )
      expect(visible.map((m) => m.id), session.label).toEqual([
        'schedule',
        'grades',
        'exams',
        'electricity',
        'library',
        'privacy_data'
      ])
    }
  })

  it('鸿蒙商店模式短路 checkForUpdates 与 downloadUpdate，不触发任何网络请求', async () => {
    setHarmonyStoreBuildOverrideForTests(true)
    setAppStoreSessionOverrideForTests({ isLoggedIn: true, isDemoSession: false })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('不应触发任何网络请求')
    })

    const result = await checkForUpdates('1.5.0')
    expect(result.mode).toBe('huawei_appgallery')
    expect(result.hasUpdate).toBe(false)
    expect(result.error).toBe(false)
    expect(result.message || '').toContain('华为应用市场')
    expect(fetchSpy).not.toHaveBeenCalled()

    await expect(downloadUpdate(['https://github.com/superdaobo/mini-hbut/releases'])).rejects.toThrow(
      /禁用第三方安装包下载/
    )
  })

  it('鸿蒙商店模式下运行期热更新与远程模块入口即使真实登录也硬抛错拦截', async () => {
    setHarmonyStoreBuildOverrideForTests(true)
    setAppStoreSessionOverrideForTests({ isLoggedIn: true, isDemoSession: false })

    // @ts-expect-error 纯 JS 模块无独立 d.ts
    const hotUpdate = await import('../utils/hot_update.js')
    await expect(hotUpdate.checkHotBundleManifest('https://example.com/manifest.json')).rejects.toThrow(
      /禁用热更新/
    )

    // @ts-expect-error 纯 JS 模块无独立 d.ts
    const moreCore = await import('../utils/more_modules/core.js')
    expect(() => moreCore.assertRemoteModulesAllowed()).toThrow(/禁用远程模块/)
  })

  it('applyAppStoreRemoteConfigClamp 在鸿蒙商店包真实登录态下依然强制锁死远程模块/小游戏/AI/第三方更新链接', () => {
    setHarmonyStoreBuildOverrideForTests(true)
    setAppStoreSessionOverrideForTests({ isLoggedIn: true, isDemoSession: false })

    const raw = normalizeRemoteConfig({
      module_center: {
        channel: 'main',
        modules: [{ id: 'hbut_2048', name: '2048', kind: 'remote' }]
      },
      forum: { enabled: true },
      ai_models: [{ label: 'DeepSeek', value: 'ds' }],
      config_admin_ids: ['2024000001'],
      force_update: {
        min_version: '2.0.0',
        message: 'please update',
        download_url: 'https://github.com/superdaobo/mini-hbut/releases/latest'
      },
      game_platform: {
        enabled: true,
        api_base: 'https://game.example.com',
        allowed_game_origins: ['https://game.example.com'],
        flags: {
          game_center_enabled: true,
          drift_bottle_enabled: true
        }
      }
    })

    const clamped = applyAppStoreRemoteConfigClamp(raw)
    expect(clamped.module_center.modules).toEqual([])
    expect(clamped.forum.enabled).toBe(false)
    expect(clamped.ai_models).toEqual([])
    expect(clamped.config_admin_ids).toEqual([])
    expect(clamped.game_platform.enabled).toBe(false)
    expect(clamped.game_platform.allowed_game_origins).toEqual([])
    expect(clamped.game_platform.flags.game_center_enabled).toBe(false)
    expect(clamped.force_update.download_url).toBe('')
  })

  it('首启隐私协议未同意前硬阻断远程配置拉取、统计上传与设备 ID 生成；同意后恢复正常并持久化', async () => {
    const storage = createMemoryStorage()
    vi.stubGlobal('localStorage', storage)
    setHarmonyStoreBuildOverrideForTests(true)
    setPrivacyConsentRequiredOverrideForTests(true)
    revokePrivacyConsent()

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('同意隐私前严禁发起任何 fetch')
    })

    expect(hasPrivacyConsent()).toBe(false)
    expect(isBackgroundNetworkAllowed()).toBe(false)

    // 1. 远程配置拉取被硬阻断，0 次 fetch
    const cfg = await fetchRemoteConfig({ force: true })
    expect(cfg).toBeTruthy()
    const refreshRes = await refreshRemoteConfigFromNetwork()
    expect(refreshRes.source).toBe('consent_blocked')
    expect(refreshRes.changed).toBe(false)

    // 2. 使用统计上报与心跳被硬阻断，且绝不生成设备标识
    const uploadRes = await runUsageStatsUpload({ studentId: '2024001498', force: true })
    expect(uploadRes.success).toBe(false)
    expect(uploadRes.error).toContain('隐私协议未同意')

    const hbRes = await sendUsageHeartbeat({
      studentId: '2024001498',
      event: { event_id: 'e1', event_type: 'page_view' }
    })
    expect(hbRes.success).toBe(false)
    expect(hbRes.error).toContain('隐私协议未同意')
    expect(storage.getItem('hbu_cloud_sync_device_id')).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()

    // 3. 用户点击同意后：持久化记录生效、背景网络闸门打开
    const record = acceptPrivacyConsent()
    expect(record.accepted).toBe(true)
    expect(hasPrivacyConsent()).toBe(true)
    expect(isBackgroundNetworkAllowed()).toBe(true)
  })

  it('wipeAllLocalUserData 彻底清空 localStorage、sessionStorage、演示会话与隐私同意并安全容错原生清理', async () => {
    const localStore = createMemoryStorage()
    const sessionStore = createMemoryStorage()
    vi.stubGlobal('localStorage', localStore)
    vi.stubGlobal('sessionStorage', sessionStore)

    localStore.setItem('hbu_username', '2024001498')
    localStore.setItem('hbu_cloud_sync_device_id', 'dev-abc')
    localStore.setItem('cache:grades', '{"list":[]}')
    sessionStore.setItem('temp_token', 'secret')
    markTestAccountSession()
    setPrivacyConsentRequiredOverrideForTests(true)
    acceptPrivacyConsent()
    expect(hasPrivacyConsent()).toBe(true)

    const report = await wipeAllLocalUserData()
    expect(report.clearedStorageKeys).toBeGreaterThanOrEqual(4)
    expect(report.clearedSessionStorage).toBe(true)
    expect(localStore.length).toBe(0)
    expect(sessionStore.length).toBe(0)
    expect(hasPrivacyConsent()).toBe(false)
    clearTestAccountSession()
  })

  it('HarmonyOS 运行时下 wipeAllLocalUserData 联动停止 WorkScheduler 后台上下文并取消已登记代理提醒', async () => {
    const localStore = createMemoryStorage()
    const sessionStore = createMemoryStorage()
    vi.stubGlobal('localStorage', localStore)
    vi.stubGlobal('sessionStorage', sessionStore)

    const invoke = vi.fn(async () => JSON.stringify({ ok: true, data: null }))
    const clearBackgroundCheckContext = vi.fn(async () => true)
    const cancelLocalReminders = vi.fn(async () => true)
    vi.stubGlobal('__MINIHBUT_OHOS__', {
      invoke,
      clearBackgroundCheckContext,
      cancelLocalReminders
    })

    localStore.setItem('hbu_username', '2024001503')
    localStore.setItem('hbu_local_reminder_active_scope', '2024001503')
    localStore.setItem(
      'hbu_local_reminder_ledger:2024001503',
      JSON.stringify({
        scope: '2024001503',
        updatedAt: '2026-12-20T00:00:00Z',
        entries: [{ id: 8801, fingerprint: 'fp', type: 'class', atEpochMs: 1900000000000 }]
      })
    )

    try {
      const report = await wipeAllLocalUserData()
      expect(clearBackgroundCheckContext).toHaveBeenCalledTimes(1)
      expect(cancelLocalReminders).toHaveBeenCalledWith(JSON.stringify([8801]))
      expect(report.nativeStepsSucceeded).toContain('clear_background_context')
      expect(report.nativeStepsSucceeded).toContain('clear_local_reminders')
      expect(localStore.length).toBe(0)
    } finally {
      Reflect.deleteProperty(globalThis, '__MINIHBUT_OHOS__')
    }
  })

  it('默认构建与 iOS App Store 构建行为 100% 保持原样零回归', () => {
    setHarmonyStoreBuildOverrideForTests(false)
    setAppStoreBuildOverrideForTests(false)
    expect(allowsInAppGithubUpdater()).toBe(true)
    expect(getUpdateCheckMode()).toBe('github_cdn')
    expect(isModuleAllowed('ai')).toBe(true)
    expect(isModuleAllowed('game_center')).toBe(true)
    expect(isModuleAllowed('more')).toBe(true)

    setAppStoreBuildOverrideForTests(true)
    setAppStoreSessionOverrideForTests({ isLoggedIn: true, isDemoSession: false })
    expect(allowsInAppGithubUpdater()).toBe(false)
    expect(getUpdateCheckMode()).toBe('apple_storefront')
    expect(isModuleAllowed('ai')).toBe(true)
    expect(isSponsorEntryAllowed({ isLoggedIn: true, isDemoSession: false })).toBe(true)
  })
})
