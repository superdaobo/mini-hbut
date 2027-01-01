// src/features/appCenter/AppCenterView.spec.ts
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createRenderer, createSSRApp, h, nextTick, ref, ssrContextKey } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
import { ensureLocaleMessages, messages } from '../../utils/app_i18n'
import AppCenterView from './AppCenterView.vue'
import { launchApprovedApp } from './appLaunch'
import * as catalog from './useAppCenterCatalog'
import * as policy from '../../config/app_store_policy'
import {
  APP_CENTER_SCHOOL_LOGIN_EVENT,
  createAppCenterController,
  extractDisplayHost,
  filterAppsBySearchQuery,
  isCasdoorApp,
  parseAppCenterLoginEventPayload
} from './appCenterController'
import type { AppCenterEntry, RecommendedAppEntry } from './appCatalog'
import { rememberAppLogin, type RememberedAppsStorageLike } from './rememberedApps'
import {
  resetAppCenterCatalogForTest,
  useAppCenterCatalog
} from './useAppCenterCatalog'

const remotePlaygroundEntry: RecommendedAppEntry = {
  appId: 'mini-hbut-playground',
  name: '湖工游乐场',
  description: '校园休闲小游戏',
  iconUrl: '',
  launchUrl: 'https://playground.xn--vhq74jc2fzpchter27a.com/',
  allowedOrigins: ['https://playground.xn--vhq74jc2fzpchter27a.com'],
  loginMode: 'external',
  source: 'manual',
  casdoorClientId: '',
  updatedAt: 1760000300
}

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

const publicDocsEntry: AppCenterEntry = {
  appId: 'campus-wiki',
  name: '湖工百科',
  description: '公开校园新生指南',
  iconUrl: '',
  launchUrl: 'https://wiki.hbut.site/',
  allowedOrigins: ['https://wiki.hbut.site'],
  loginMode: 'none',
  source: 'public',
  casdoorClientId: '',
  updatedAt: 1760000100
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

const extractVisibleText = (html: string): string => {
  let out = ''
  let i = 0
  while (i < html.length) {
    if (html.startsWith('<!--', i)) {
      const endComment = html.indexOf('-->', i + 4)
      i = endComment >= 0 ? endComment + 3 : html.length
      continue
    }
    if (html[i] === '<') {
      const endTag = html.indexOf('>', i + 1)
      out += ' '
      i = endTag >= 0 ? endTag + 1 : html.length
      continue
    }
    out += html[i]
    i += 1
  }
  return out.replace(/\s+/g, ' ').trim()
}

interface ExposedAppCenterView {
  enterApp: (id: string) => Promise<void>
  searchQuery: { value: string } | string
  selectedApp: { value: RecommendedAppEntry | null } | RecommendedAppEntry | null
  openAppDetail: (entry: RecommendedAppEntry) => void
  closeAppDetail: () => void
  clearSearch: () => void
  handleRefresh: () => void
  handleRetry: () => void
}

const renderView = async (props: Record<string, unknown>) => {
  const app = createSSRApp({
    render: () => h(AppCenterView, props)
  })
  const html = await renderToString(app)
  return {
    html,
    text: extractVisibleText(html)
  }
}

const mountViewExposed = (props: Record<string, unknown>) => {
  const exposedRef = ref<ExposedAppCenterView | null>(null)
  const noopRenderer = createRenderer<Record<string, unknown>, Record<string, unknown>>({
    createElement: () => ({}),
    createText: () => ({}),
    createComment: () => ({}),
    setText: () => {},
    setElementText: () => {},
    insert: () => {},
    remove: () => {},
    parentNode: () => null,
    nextSibling: () => null,
    patchProp: () => {}
  })
  const InteractiveWrapper = { ...(AppCenterView as object), render: () => null }
  const app = noopRenderer.createApp({
    render: () => h(InteractiveWrapper, { ref: exposedRef, ...props })
  })
  app.provide(ssrContextKey, {})
  app.mount({})
  return {
    exposed: exposedRef.value!,
    unmount: () => app.unmount()
  }
}

describe('AppCenterView 控制器行为', () => {
  beforeEach(() => {
    vi.mocked(invokeNative).mockReset()
    vi.mocked(listenTauriEvent).mockReset()
    resetAppCenterCatalogForTest()
  })

  afterEach(() => {
    resetAppCenterCatalogForTest()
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

    emittedHandler!({ url: LOGIN_URL, appId: 'forum' })
    expect(triggerSchoolLogin).toHaveBeenCalledWith(
      { requestId: REQUEST_ID, code: CODE },
      { source: 'app-center', appId: 'forum', studentId: '2025000001' }
    )

    emittedHandler!({ url: 'minihbut://school-login?request_id=bad&code=bad', appId: 'forum' })
    expect(triggerSchoolLogin).toHaveBeenCalledTimes(1)

    ctrl.unmount()
    expect(unlisten).toHaveBeenCalledTimes(1)
  })

  it('支持展示已记住自动授权状态并在控制器内撤销自动授权', async () => {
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

  it('辅助函数解析事件载荷、来源标识、展示域名与搜索过滤', () => {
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

    const allApps: RecommendedAppEntry[] = [
      remotePlaygroundEntry,
      sampleEntry,
      publicDocsEntry
    ]
    expect(filterAppsBySearchQuery(allApps, '').map((a) => a.appId)).toEqual([
      'mini-hbut-playground',
      'forum',
      'campus-wiki'
    ])
    expect(filterAppsBySearchQuery(allApps, '漂流瓶').map((a) => a.appId)).toEqual([])
    expect(filterAppsBySearchQuery(allApps, 'forum.hbut.site').map((a) => a.appId)).toEqual([
      'forum'
    ])
    expect(filterAppsBySearchQuery(allApps, '新生 指南').map((a) => a.appId)).toEqual([
      'campus-wiki'
    ])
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

describe('AppCenterView.vue 宽屏纯净网格、搜索、二级弹窗与角色门禁（#1408）', () => {
  beforeEach(() => {
    vi.mocked(invokeNative).mockReset()
    vi.mocked(listenTauriEvent).mockReset()
    resetAppCenterCatalogForTest()
  })

  afterEach(() => {
    resetAppCenterCatalogForTest()
  })

  it('渲染纯净「图标 + 名称」多列网格，严禁在网格瓷砖上出现「打开」「校园统一登录」「Casdoor 认证」等文字噪音', async () => {
    const apps: RecommendedAppEntry[] = [
      remotePlaygroundEntry,
      sampleEntry,
      publicDocsEntry
    ]

    const { html, text } = await renderView({
      studentId: '2025000001',
      role: 'student',
      apps,
      catalogStatus: 'remote',
      updatedAtMs: 1760000000000
    })

    expect(html).toContain('grid-cols-4 sm:grid-cols-5 md:grid-cols-6')
    expect(html).toContain(`data-app-id="${remotePlaygroundEntry.appId}"`)
    expect(html).toContain('data-app-id="forum"')
    expect(html).toContain('aria-label="校园论坛 · 更多"')
    expect(html).toContain('data-app-id="campus-wiki"')
    expect(html).toContain('referrerpolicy="no-referrer"')
    expect(html).toContain('placeholder="搜索应用名称或简介…"')

    expect(text).toContain('应用中心')
    expect(text).toContain('湖工游乐场')
    expect(text).toContain('校园论坛')
    expect(text).toContain('湖工百科')

    for (const forbiddenNoise of [
      '打开应用',
      '校园统一登录',
      'Casdoor 认证',
      '外部应用',
      '已开启快捷免确认登录',
      '取消记住'
    ]) {
      expect(text).not.toContain(forbiddenNoise)
    }
    // 同样不得出现独立「打开」按钮字样
    expect(text).not.toContain(' 打开 ')
  })

  it('教师模式进入应用中心自动过滤 Casdoor 学生应用，仅保留远端游乐场与公开外部应用', async () => {
    const apps: RecommendedAppEntry[] = [
      remotePlaygroundEntry,
      sampleEntry,
      publicDocsEntry
    ]

    const { html, text } = await renderView({
      studentId: '20000001',
      role: 'teacher',
      apps,
      catalogStatus: 'remote'
    })

    expect(html).toContain(`data-app-id="${remotePlaygroundEntry.appId}"`)
    expect(html).toContain('data-app-id="campus-wiki"')
    expect(html).not.toContain('data-app-id="forum"')
    expect(text).not.toContain('校园论坛')
  })

  it('保留清晰的首屏加载态、全空错误重试态、云端缓存在场时的行内远端错误条与空目录态', async () => {
    const loadingView = await renderView({
      apps: [],
      catalogStatus: 'loading',
      catalogLoading: true
    })
    expect(loadingView.text).toContain('正在加载已审核应用目录')

    const fullErrorView = await renderView({
      apps: [],
      catalogStatus: 'error',
      catalogLoading: false
    })
    expect(fullErrorView.text).toContain('应用目录加载失败')
    expect(fullErrorView.text).toContain('重试')

    const inlineErrorView = await renderView({
      apps: [remotePlaygroundEntry],
      catalogStatus: 'error',
      catalogLoading: false
    })
    expect(inlineErrorView.text).toContain('湖工游乐场')
    expect(inlineErrorView.text).toContain('远端目录同步失败，当前展示最近一次云端目录快照')

    const emptyView = await renderView({
      apps: [],
      catalogStatus: 'empty',
      catalogLoading: false
    })
    expect(emptyView.text).toContain('暂无已审核应用')
  })

  it('直接启动仍校验当前上架、角色和渠道限制，重复点击只启动一次', async () => {
    const launch = vi.spyOn(catalog, 'launchRecommendedApp').mockResolvedValue('window')
    const gate = vi.spyOn(policy, 'isViewAllowed').mockReturnValue(true)
    const view = mountViewExposed({ apps: [sampleEntry, publicDocsEntry], role: 'teacher' })
    try {
      await view.exposed.enterApp('removed')
      await view.exposed.enterApp(sampleEntry.appId)
      gate.mockReturnValue(false)
      await view.exposed.enterApp(publicDocsEntry.appId)
      expect(launch).not.toHaveBeenCalled()
      gate.mockReturnValue(true)
      await Promise.all([view.exposed.enterApp(publicDocsEntry.appId), view.exposed.enterApp(publicDocsEntry.appId)])
      expect(launch).toHaveBeenCalledExactlyOnceWith(publicDocsEntry, expect.objectContaining({ role: 'teacher' }))
    } finally {
      gate.mockRestore()
      launch.mockRestore()
      view.unmount()
    }
  })

  it('更多按钮打开统一二级详情弹窗 AppDetailModal，且手动刷新联动共享目录', async () => {
    const loadCatalog = vi.fn().mockResolvedValue({
      status: 'remote' as const,
      apps: [sampleEntry]
    })
    // 预注入共享目录加载器
    const seed = useAppCenterCatalog({
      loadCatalog,
      storage: createMemoryStorage(),
      autoSubscribe: false
    })
    await seed.refresh({ force: true })
    expect(loadCatalog).toHaveBeenCalledTimes(1)

    const onNavigate = vi.fn()
    const view = mountViewExposed({
      studentId: '2025000001',
      role: 'student',
      onNavigate
    })
    await Promise.resolve()
    await nextTick()
    const callsAfterMount = loadCatalog.mock.calls.length
    expect(callsAfterMount).toBeGreaterThanOrEqual(1)

    // 更多按钮只打开详情。
    view.exposed.openAppDetail(sampleEntry)
    await nextTick()
    const currentSelected =
      'value' in (view.exposed.selectedApp as object)
        ? (view.exposed.selectedApp as { value: RecommendedAppEntry | null }).value
        : (view.exposed.selectedApp as RecommendedAppEntry | null)
    expect(currentSelected?.appId).toBe('forum')
    expect(invokeNative).not.toHaveBeenCalled()

    // 手动刷新触发共享目录强制同步
    view.exposed.handleRefresh()
    await Promise.resolve()
    await nextTick()
    expect(loadCatalog).toHaveBeenCalledTimes(callsAfterMount + 1)

    view.exposed.closeAppDetail()
    view.unmount()
  })

  it('SFC 移除旧 560px 窄条限制、遵守暗色门禁且三语 key 对齐', async () => {
    const sfc = readFileSync(
      path.join(process.cwd(), 'src/features/appCenter/AppCenterView.vue'),
      'utf8'
    )
    expect(sfc).not.toContain('max-width: 560px')
    expect(sfc).toContain('max-width: 960px')
    expect(sfc).toContain('<AppDetailModal')
    expect(sfc).not.toMatch(/(?:::v-global|:global)\(\s*html/)
    expect(sfc).toContain('html.dark .app-center-view')

    await ensureLocaleMessages('en')
    await ensureLocaleMessages('ja')
    for (const key of [
      'appCenter.searchPlaceholder',
      'appCenter.searchClearAria',
      'appCenter.searchEmpty',
      'appCenter.syncedAt',
      'appCenter.remoteErrorInline'
    ]) {
      expect(messages['zh-CN'][key], `zh-CN 缺少 ${key}`).toBeTruthy()
      expect(messages.en[key], `en 缺少 ${key}`).toBeTruthy()
      expect(messages.ja[key], `ja 缺少 ${key}`).toBeTruthy()
    }
  })
})

it('approved standalone Playground opens the native controlled container (not external browser) on desktop and mobile', async () => {
  const openWindow = vi.fn()
  const openMiniAppContainer = vi.fn().mockResolvedValue({ ok: true, windowLabel: 'mini-app-playground' })
  const openExternalUrl = vi.fn().mockResolvedValue(true)
  const entry = {...sampleEntry, appId:'mini-hbut-playground', launchUrl:'https://playground.xn--vhq74jc2fzpchter27a.com/', allowedOrigins:['https://playground.xn--vhq74jc2fzpchter27a.com']}
  for (const isDesktop of [true,false]) {
    expect(await launchApprovedApp(entry,{t:key=>key,notify:vi.fn(),openWindow,openMiniAppContainer,openExternalUrl,
      isDesktopTauri:()=>isDesktop,isMobileTauri:()=>!isDesktop})).toBe('window')
  }
  expect(openWindow).not.toHaveBeenCalled()
  expect(openMiniAppContainer).toHaveBeenCalledTimes(2)
  expect(openExternalUrl).not.toHaveBeenCalled()
})

it('Playground falls back to system browser only outside Tauri (plain web)', async () => {
  const openWindow = vi.fn()
  const openMiniAppContainer = vi.fn()
  const openExternalUrl = vi.fn().mockResolvedValue(true)
  const entry = {...sampleEntry, appId:'mini-hbut-playground', launchUrl:'https://playground.xn--vhq74jc2fzpchter27a.com/', allowedOrigins:['https://playground.xn--vhq74jc2fzpchter27a.com']}
  expect(await launchApprovedApp(entry,{t:key=>key,notify:vi.fn(),openWindow,openMiniAppContainer,openExternalUrl,
    isDesktopTauri:()=>false,isMobileTauri:()=>false})).toBe('external')
  expect(openMiniAppContainer).not.toHaveBeenCalled()
  expect(openExternalUrl).toHaveBeenCalledWith(entry.launchUrl)
})

it('本地内置游乐场卡（builtin-hbut-playground）在原生 Tauri 一律拒绝打开，不再映射到容器', async () => {
  const openWindow = vi.fn()
  const openMiniAppContainer = vi.fn().mockResolvedValue({ ok: true })
  const openExternalUrl = vi.fn().mockResolvedValue(true)
  const builtin = {
    ...sampleEntry,
    appId: 'builtin-hbut-playground',
    name: '湖工游乐场',
    launchUrl: '',
    allowedOrigins: []
  }
  for (const isDesktop of [true, false]) {
    expect(
      await launchApprovedApp(builtin, {
        t: (key: string) => key,
        notify: vi.fn(),
        openWindow,
        openMiniAppContainer,
        openExternalUrl,
        isDesktopTauri: () => isDesktop,
        isMobileTauri: () => !isDesktop
      })
    ).toBe('invalid')
  }
  expect(openMiniAppContainer).not.toHaveBeenCalled()
  expect(openWindow).not.toHaveBeenCalled()
  expect(openExternalUrl).not.toHaveBeenCalled()
})
