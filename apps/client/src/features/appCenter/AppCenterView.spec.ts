// src/features/appCenter/AppCenterView.spec.ts
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../platform/native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../platform/native')>()
  return {
    ...actual,
    invokeNative: vi.fn()
  }
})

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn()
}))

import { listen as listenTauriEvent } from '@tauri-apps/api/event'
import { invokeNative } from '../../platform/native'
import {
  APP_CENTER_SCHOOL_LOGIN_EVENT,
  createAppCenterController,
  extractDisplayHost,
  isCasdoorApp,
  parseAppCenterLoginEventPayload
} from './appCenterController'
import type { AppCenterEntry } from './appCatalog'
import { rememberAppLogin, type RememberedAppsStorageLike } from './rememberedApps'

const REQUEST_ID = 'slr_' + 'A'.repeat(22)
const CODE = 'B'.repeat(22)
const LOGIN_URL = `minihbut://school-login?request_id=${REQUEST_ID}&code=${CODE}`

const sampleEntry: AppCenterEntry = {
  appId: 'forum',
  name: '校园论坛',
  description: '工大学生社区',
  iconUrl: 'https://forum.hbut.site/icon.png',
  launchUrl: 'https://forum.hbut.site/',
  allowedOrigins: ['https://forum.hbut.site'],
  loginMode: 'casdoor_oidc',
  source: 'casdoor',
  casdoorClientId: 'abc123',
  updatedAt: 1760000000
}

const createMemoryStorage = (): RememberedAppsStorageLike => {
  const map = new Map<string, string>()
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, String(v))
    },
    removeItem: (k) => {
      map.delete(k)
    }
  }
}

describe('AppCenterView 控制器行为', () => {
  beforeEach(() => {
    vi.mocked(invokeNative).mockReset()
    vi.mocked(listenTauriEvent).mockReset()
  })

  it('加载目录清晰区分 remote / empty / error 三态并支持重试', async () => {
    const loadCatalog = vi
      .fn()
      .mockResolvedValueOnce({ status: 'error' as const, apps: [], reason: 'malformed_response' })
      .mockResolvedValueOnce({ status: 'empty' as const, apps: [] })
      .mockResolvedValueOnce({ status: 'remote' as const, apps: [sampleEntry] })

    const ctrl = createAppCenterController({
      getStudentId: () => '2025000001',
      t: (k) => k,
      loadCatalog,
      isTauri: () => false,
      isDesktopTauri: () => false,
      notify: vi.fn(),
      storage: createMemoryStorage()
    })

    await ctrl.mount()
    expect(ctrl.status.value).toBe('error')
    expect(ctrl.apps.value).toEqual([])

    await ctrl.refreshCatalog()
    expect(ctrl.status.value).toBe('empty')
    expect(ctrl.apps.value).toEqual([])

    await ctrl.refreshCatalog()
    expect(ctrl.status.value).toBe('remote')
    expect(ctrl.apps.value).toHaveLength(1)
    expect(ctrl.apps.value[0].appId).toBe('forum')

    ctrl.unmount()
  })

  it('桌面端 Tauri 点击打开调用 app_center_open_window；命令不可用时平滑降级为外部浏览器', async () => {
    const openWindow = vi.fn().mockResolvedValueOnce({ ok: true })
    const openExternalUrl = vi.fn().mockResolvedValue(true)
    const notify = vi.fn()

    const ctrl = createAppCenterController({
      getStudentId: () => '2025000001',
      t: (k) => k,
      loadCatalog: async () => ({ status: 'remote', apps: [sampleEntry] }),
      isTauri: () => true,
      isDesktopTauri: () => true,
      openWindow,
      openExternalUrl,
      listenSchoolLoginEvent: async () => () => {},
      notify,
      storage: createMemoryStorage()
    })

    expect(await ctrl.launchApp(sampleEntry)).toBe('window')
    expect(openWindow).toHaveBeenCalledWith({
      appId: 'forum',
      title: '校园论坛',
      launchUrl: 'https://forum.hbut.site/',
      allowedOrigins: ['https://forum.hbut.site']
    })
    expect(openExternalUrl).not.toHaveBeenCalled()

    // 若独立窗口命令抛出未注册错误，自动降级为系统外部浏览器并给用户友好提示
    openWindow.mockRejectedValueOnce(new Error('command app_center_open_window not found'))
    expect(await ctrl.launchApp(sampleEntry)).toBe('external')
    expect(openExternalUrl).toHaveBeenCalledWith('https://forum.hbut.site/')
    expect(notify).toHaveBeenLastCalledWith('appCenter.toast.fallbackExternal', 'info')
  })

  it('非桌面端（如移动端）直接降级为系统外部浏览器打开，并拒绝非法 URL 条目', async () => {
    const openWindow = vi.fn()
    const openExternalUrl = vi.fn().mockResolvedValue(true)
    const notify = vi.fn()

    const ctrl = createAppCenterController({
      getStudentId: () => '2025000001',
      t: (k) => k,
      loadCatalog: async () => ({ status: 'remote', apps: [sampleEntry] }),
      isTauri: () => true,
      isDesktopTauri: () => false,
      openWindow,
      openExternalUrl,
      listenSchoolLoginEvent: async () => () => {},
      notify,
      storage: createMemoryStorage()
    })

    expect(await ctrl.launchApp(sampleEntry)).toBe('external')
    expect(openWindow).not.toHaveBeenCalled()
    expect(openExternalUrl).toHaveBeenCalledWith('https://forum.hbut.site/')

    // 非法 launchUrl 在打开前被 canLaunchApp 拦截
    const badEntry: AppCenterEntry = {
      ...sampleEntry,
      launchUrl: 'javascript:alert(1)'
    }
    expect(await ctrl.launchApp(badEntry)).toBe('invalid')
    expect(openExternalUrl).toHaveBeenCalledTimes(1)
  })

  it('监听 app-center://school-login-request 并将独立子窗口事件转交给 openSchoolLogin', async () => {
    let emittedHandler: ((payload: unknown) => void) | null = null
    const unlisten = vi.fn()
    const triggerSchoolLogin = vi.fn().mockResolvedValue(undefined)

    const ctrl = createAppCenterController({
      getStudentId: () => '2025000001',
      t: (k) => k,
      loadCatalog: async () => ({ status: 'remote', apps: [sampleEntry] }),
      isTauri: () => true,
      isDesktopTauri: () => true,
      listenSchoolLoginEvent: async (handler) => {
        emittedHandler = handler
        return unlisten
      },
      triggerSchoolLogin,
      notify: vi.fn(),
      storage: createMemoryStorage()
    })

    await ctrl.mount()
    expect(emittedHandler).not.toBeNull()

    // 合法事件（URL 形态 + appId）→ 带 source='app-center' 转发
    emittedHandler!({ url: LOGIN_URL, appId: 'forum' })
    expect(triggerSchoolLogin).toHaveBeenCalledWith(
      { requestId: REQUEST_ID, code: CODE },
      { source: 'app-center', appId: 'forum', studentId: '2025000001' }
    )

    // 畸形事件被静默丢弃
    emittedHandler!({ url: 'minihbut://school-login?request_id=bad&code=bad', appId: 'forum' })
    expect(triggerSchoolLogin).toHaveBeenCalledTimes(1)

    ctrl.unmount()
    expect(unlisten).toHaveBeenCalledTimes(1)
  })

  it('支持展示已记住自动授权徽章并在应用中心撤销自动授权', async () => {
    const store = createMemoryStorage()
    rememberAppLogin('2025000001', 'forum', '校园论坛', store, 1000)
    const notify = vi.fn()

    const ctrl = createAppCenterController({
      getStudentId: () => '2025000001',
      t: (k) => k,
      loadCatalog: async () => ({ status: 'remote', apps: [sampleEntry] }),
      isTauri: () => false,
      isDesktopTauri: () => false,
      notify,
      storage: store
    })

    await ctrl.mount()
    expect(ctrl.isRemembered('forum')).toBe(true)

    ctrl.revokeRemember(sampleEntry)
    expect(ctrl.isRemembered('forum')).toBe(false)
    expect(notify).toHaveBeenCalledWith('appCenter.toast.revokedRemember', 'success')
  })

  it('辅助函数解析事件载荷、来源标识与展示域名', () => {
    expect(APP_CENTER_SCHOOL_LOGIN_EVENT).toBe('app-center://school-login-request')
    expect(parseAppCenterLoginEventPayload({ url: LOGIN_URL, app_id: 'forum' })).toEqual({
      request: { requestId: REQUEST_ID, code: CODE },
      appId: 'forum'
    })
    expect(parseAppCenterLoginEventPayload({ request_id: REQUEST_ID, code: CODE, appId: 'wiki' })).toEqual({
      request: { requestId: REQUEST_ID, code: CODE },
      appId: 'wiki'
    })
    expect(parseAppCenterLoginEventPayload(LOGIN_URL)).toEqual({
      request: { requestId: REQUEST_ID, code: CODE },
      appId: ''
    })
    expect(parseAppCenterLoginEventPayload({ url: 'https://evil.example' })).toBeNull()
    expect(extractDisplayHost('https://forum.hbut.site/path')).toBe('forum.hbut.site')
    expect(extractDisplayHost('not-a-url')).toBe('')
    expect(isCasdoorApp(sampleEntry)).toBe(true)
    expect(isCasdoorApp({ source: 'external', loginMode: 'none' })).toBe(false)
  })

  it('#1410 生产模式不重复注册局部 Tauri 事件监听，且默认 openWindow 透传当前 studentId', async () => {
    vi.mocked(invokeNative).mockResolvedValueOnce({ ok: true })

    const ctrl = createAppCenterController({
      getStudentId: () => ' 2025000001 ',
      t: (k) => k,
      loadCatalog: async () => ({ status: 'remote', apps: [sampleEntry] }),
      isTauri: () => true,
      isDesktopTauri: () => true,
      notify: vi.fn(),
      storage: createMemoryStorage()
    })

    await ctrl.mount()
    // 生产路径未显式注入 listenSchoolLoginEvent 时，由 NotificationCoordinator 全局监听，不在页面内重复订阅
    expect(listenTauriEvent).not.toHaveBeenCalled()

    expect(await ctrl.launchApp(sampleEntry)).toBe('window')
    expect(invokeNative).toHaveBeenCalledWith('app_center_open_window', {
      appId: 'forum',
      title: '校园论坛',
      launchUrl: 'https://forum.hbut.site/',
      allowedOrigins: ['https://forum.hbut.site'],
      studentId: '2025000001'
    })

    ctrl.unmount()
  })
})

describe('AppCenterView.vue 视图结构与安全契约', () => {
  const sfc = readFileSync(
    path.join(process.cwd(), 'src/features/appCenter/AppCenterView.vue'),
    'utf8'
  )

  it('包含 TPageHeader、加载/空态/失败重试/卡片列表、取消自动授权与暗色模式适配', () => {
    expect(sfc).toContain('<TPageHeader')
    expect(sfc).toContain("t('appCenter.title')")
    expect(sfc).toContain("t('appCenter.intro')")
    expect(sfc).toContain("status === 'loading'")
    expect(sfc).toContain("status === 'error'")
    expect(sfc).toContain("status === 'empty'")
    expect(sfc).toContain("t('appCenter.action.open')")
    expect(sfc).toContain("t('appCenter.action.revokeRemember')")
    expect(sfc).toContain("t('appCenter.badge.remembered')")
    expect(sfc).toContain('referrerpolicy="no-referrer"')
    expect(sfc).toContain('html.dark .app-center-view')
  })
})
