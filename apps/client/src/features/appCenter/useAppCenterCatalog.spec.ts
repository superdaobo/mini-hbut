// src/features/appCenter/useAppCenterCatalog.spec.ts
import { effectScope, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  setAppStoreBuildOverrideForTests,
  setAppStoreSessionOverrideForTests
} from '../../config/app_store_policy'
import type { AppCenterCatalogResult, AppCenterEntry } from './appCatalog'
import {
  APP_CENTER_CATALOG_CACHE_KEY,
  APP_CENTER_FOREGROUND_COOLDOWN_MS,
  APP_CENTER_REFRESH_INTERVAL_MS,
  BUILTIN_PLAYGROUND_APP_ID,
  REMOTE_PLAYGROUND_APP_ID,
  launchRecommendedApp,
  readCachedAppCenterCatalog,
  resetAppCenterCatalogForTest,
  useAppCenterCatalog,
  type AppCenterCatalogStorageLike
} from './useAppCenterCatalog'

const createMemoryStorage = (initial: Record<string, string> = {}): AppCenterCatalogStorageLike => {
  const store = new Map<string, string>(Object.entries(initial))
  return {
    getItem: (key) => (store.has(key) ? store.get(key)! : null),
    setItem: (key, value) => {
      store.set(key, String(value))
    },
    removeItem: (key) => {
      store.delete(key)
    }
  }
}

const casdoorForumApp: AppCenterEntry = {
  appId: 'forum',
  name: '工大社区论坛',
  description: '校园问答与二手互助社区',
  iconUrl: 'https://forum.hbut.site/icon.png',
  launchUrl: 'https://forum.hbut.site/',
  allowedOrigins: ['https://forum.hbut.site'],
  loginMode: 'casdoor_oidc',
  source: 'casdoor',
  casdoorClientId: 'forum-client',
  updatedAt: 1760000100
}

const publicWikiApp: AppCenterEntry = {
  appId: 'campus-wiki',
  name: '湖工百科指南',
  description: '新生入学与校园生活百科（免登录）',
  iconUrl: '',
  launchUrl: 'https://wiki.hbut.site/',
  allowedOrigins: ['https://wiki.hbut.site'],
  loginMode: 'none',
  source: 'public',
  casdoorClientId: '',
  updatedAt: 1760000200
}

type ListenerMap = Map<string, Set<EventListener>>

const installDomEventStub = () => {
  const winListeners: ListenerMap = new Map()
  const docListeners: ListenerMap = new Map()
  let visibilityState: 'visible' | 'hidden' = 'visible'

  const makeTarget = (map: ListenerMap) => ({
    addEventListener: (type: string, cb: EventListener) => {
      if (!map.has(type)) map.set(type, new Set())
      map.get(type)!.add(cb)
    },
    removeEventListener: (type: string, cb: EventListener) => {
      map.get(type)?.delete(cb)
    },
    dispatch: (type: string) => {
      for (const cb of [...(map.get(type) ?? [])]) {
        cb(new Event(type))
      }
    },
    listenerCount: (type: string) => map.get(type)?.size ?? 0
  })

  const winTarget = makeTarget(winListeners)
  const docTarget = makeTarget(docListeners)

  vi.stubGlobal('window', {
    addEventListener: winTarget.addEventListener,
    removeEventListener: winTarget.removeEventListener,
    dispatchEvent: (ev: Event) => {
      winTarget.dispatch(ev.type)
      return true
    }
  })

  vi.stubGlobal('document', {
    get visibilityState() {
      return visibilityState
    },
    addEventListener: docTarget.addEventListener,
    removeEventListener: docTarget.removeEventListener
  })

  return {
    setVisibility(next: 'visible' | 'hidden') {
      visibilityState = next
      docTarget.dispatch('visibilitychange')
    },
    focusWindow() {
      winTarget.dispatch('focus')
    },
    totalListeners() {
      return (
        winTarget.listenerCount('focus') +
        docTarget.listenerCount('visibilitychange')
      )
    }
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  resetAppCenterCatalogForTest()
  setAppStoreBuildOverrideForTests(null)
  setAppStoreSessionOverrideForTests(null)
})

afterEach(() => {
  resetAppCenterCatalogForTest()
  setAppStoreBuildOverrideForTests(null)
  setAppStoreSessionOverrideForTests(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const flushMicrotasks = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
}

describe('useAppCenterCatalog SWR 缓存与安全清洗', () => {
  it('冷启动同步水合本地缓存实现首帧零闪烁，并在后台静默同步最新目录与下架变更', async () => {
    const storage = createMemoryStorage({
      [APP_CENTER_CATALOG_CACHE_KEY]: JSON.stringify({
        updatedAtMs: 1000,
        apps: [casdoorForumApp]
      })
    })

    let resolveRemote!: (value: AppCenterCatalogResult) => void
    const loadCatalog = vi.fn(
      () =>
        new Promise<AppCenterCatalogResult>((resolve) => {
          resolveRemote = resolve
        })
    )

    const scope = effectScope()
    const catalog = scope.run(() =>
      useAppCenterCatalog({
        role: 'student',
        storage,
        loadCatalog,
        now: () => 5000
      })
    )!

    // 网络请求尚未完成前，首帧仅展示上次云端缓存（绝无本地内置游乐场）
    expect(loadCatalog).toHaveBeenCalledTimes(1)
    expect(catalog.remoteApps.value.map((a) => a.appId)).toEqual(['forum'])
    expect(catalog.visibleApps.value.map((a) => a.appId)).toEqual(['forum'])

    // 后台返回新上架应用列表 → 自动更新响应式列表与持久化缓存
    resolveRemote({
      status: 'remote',
      apps: [casdoorForumApp, publicWikiApp]
    })
    await Promise.resolve()
    await nextTick()

    expect(catalog.remoteApps.value.map((a) => a.appId)).toEqual(['forum', 'campus-wiki'])
    const persisted = JSON.parse(storage.getItem(APP_CENTER_CATALOG_CACHE_KEY) || '{}')
    expect(persisted.updatedAtMs).toBe(5000)
    expect(persisted.apps.map((a: AppCenterEntry) => a.appId)).toEqual(['forum', 'campus-wiki'])

    // 后台将全部应用下架（status === 'empty'）→ 列表与缓存同步清空，显示空状态（绝不回退内置）
    loadCatalog.mockResolvedValueOnce({ status: 'empty', apps: [] })
    await catalog.refresh()
    expect(catalog.remoteApps.value).toEqual([])
    expect(catalog.visibleApps.value).toEqual([])
    expect(JSON.parse(storage.getItem(APP_CENTER_CATALOG_CACHE_KEY) || '{}').apps).toEqual([])

    scope.stop()
  })

  it('后台刷新遇到网络错误或畸形响应时保留已缓存应用，不清空 UI', async () => {
    const storage = createMemoryStorage({
      [APP_CENTER_CATALOG_CACHE_KEY]: JSON.stringify({
        updatedAtMs: 1000,
        apps: [casdoorForumApp]
      })
    })
    const loadCatalog = vi.fn().mockResolvedValue({
      status: 'error',
      apps: [],
      reason: 'network_error'
    })

    const scope = effectScope()
    const catalog = scope.run(() =>
      useAppCenterCatalog({
        role: 'student',
        storage,
        loadCatalog
      })
    )!

    await Promise.resolve()
    await nextTick()

    expect(catalog.status.value).toBe('error')
    expect(catalog.remoteApps.value.map((a) => a.appId)).toEqual(['forum'])
    expect(catalog.visibleApps.value.map((a) => a.appId)).toEqual(['forum'])

    scope.stop()
  })

  it('端到端契约：上架→落盘缓存→下架返回空→列表/缓存/首页搜索全部清空，网络失败时才保留上次云端缓存', async () => {
    const remotePlayground: AppCenterEntry = {
      appId: REMOTE_PLAYGROUND_APP_ID,
      name: '湖工游乐场',
      description: '校园休闲小游戏与漂流瓶',
      iconUrl: '',
      launchUrl: 'https://playground.xn--vhq74jc2fzpchter27a.com/',
      allowedOrigins: ['https://playground.xn--vhq74jc2fzpchter27a.com'],
      loginMode: 'none',
      source: 'manual',
      casdoorClientId: '',
      updatedAt: 1760000300
    }
    const storage = createMemoryStorage()
    const loadCatalog = vi
      .fn<() => Promise<AppCenterCatalogResult>>()
      .mockResolvedValueOnce({ status: 'remote', apps: [remotePlayground] })

    const scope = effectScope()
    const catalog = scope.run(() =>
      useAppCenterCatalog({ role: 'student', storage, loadCatalog })
    )!
    await flushMicrotasks()

    expect(catalog.visibleApps.value.map((a) => a.appId)).toEqual([REMOTE_PLAYGROUND_APP_ID])
    expect(JSON.parse(storage.getItem(APP_CENTER_CATALOG_CACHE_KEY) || '{}').apps).toHaveLength(1)

    // 管理员下架游乐场，云端返回 apps: []（status = empty）
    loadCatalog.mockResolvedValueOnce({ status: 'empty', apps: [] })
    await catalog.refresh({ force: true })
    expect(catalog.visibleApps.value).toEqual([])
    expect(JSON.parse(storage.getItem(APP_CENTER_CATALOG_CACHE_KEY) || '{}').apps).toEqual([])

    // 下架后重启 App：即使本地只剩空快照，也绝不再冒出游乐场
    resetAppCenterCatalogForTest()
    const loadAfterRestart = vi.fn().mockResolvedValue({ status: 'error', apps: [], reason: 'timeout' })
    const scope2 = effectScope()
    const catalogAfterRestart = scope2.run(() =>
      useAppCenterCatalog({ role: 'student', storage, loadCatalog: loadAfterRestart })
    )!
    await flushMicrotasks()
    expect(catalogAfterRestart.visibleApps.value).toEqual([])
    scope2.stop()
    scope.stop()
  })

  it('本地缓存读取强制重过 normalizeAppCenterEntry + canLaunchApp，拒绝被篡改的危险 URL 与注入字段', () => {
    const secretMarker = 'MUST_NEVER_SURVIVE_CACHE_READ_999'
    const tamperedStorage = createMemoryStorage({
      [APP_CENTER_CATALOG_CACHE_KEY]: JSON.stringify({
        updatedAtMs: 2000,
        apps: [
          {
            ...casdoorForumApp,
            client_secret: secretMarker,
            token: secretMarker,
            isBuiltin: false,
            builtinTargetView: undefined
          },
          {
            ...casdoorForumApp,
            appId: 'evil-js',
            launchUrl: 'javascript:alert(1)',
            allowedOrigins: ['https://forum.hbut.site']
          },
          {
            ...casdoorForumApp,
            appId: 'evil-origin',
            launchUrl: 'https://phishing.example.com/login',
            allowedOrigins: ['https://forum.hbut.site']
          },
          {
            ...casdoorForumApp,
            appId: 'evil-http',
            launchUrl: 'http://forum.hbut.site/',
            allowedOrigins: ['http://forum.hbut.site']
          },
          {
            ...casdoorForumApp,
            appId: BUILTIN_PLAYGROUND_APP_ID
          },
          {
            ...casdoorForumApp,
            appId: 'fake-builtin-flag',
            isBuiltin: true
          }
        ]
      })
    })

    const snapshot = readCachedAppCenterCatalog(tamperedStorage)
    expect(snapshot).not.toBeNull()
    expect(snapshot!.apps).toHaveLength(1)
    expect(snapshot!.apps[0].appId).toBe('forum')
    expect(JSON.stringify(snapshot)).not.toContain(secretMarker)
    const firstCleaned = snapshot!.apps[0] as unknown as Record<string, unknown>
    expect(firstCleaned.isBuiltin).toBeUndefined()
    expect(firstCleaned.builtinTargetView).toBeUndefined()
  })
})

describe('useAppCenterCatalog 5 分钟定时刷新、切前台节流与卸载清理', () => {
  it('每 5 分钟自动静默刷新，切回前台遵循 15 秒最小冷却，且全部订阅卸载后清理定时器与监听', async () => {
    const dom = installDomEventStub()
    let nowMs = 10_000
    const storage = createMemoryStorage()
    const loadCatalog = vi
      .fn<() => Promise<AppCenterCatalogResult>>()
      .mockResolvedValue({ status: 'remote', apps: [casdoorForumApp] })

    const scope1 = effectScope()
    const scope2 = effectScope()

    scope1.run(() =>
      useAppCenterCatalog({
        storage,
        loadCatalog,
        now: () => nowMs
      })
    )
    // 第二个订阅者复用同一共享状态，不重复触发冷启动请求
    scope2.run(() =>
      useAppCenterCatalog({
        storage,
        loadCatalog,
        now: () => nowMs
      })
    )

    await flushMicrotasks()
    expect(loadCatalog).toHaveBeenCalledTimes(1)
    expect(dom.totalListeners()).toBeGreaterThan(0)

    // 5 秒内连续 focus / visibilitychange：受 15 秒冷却保护，不重复打请求
    nowMs += 5_000
    dom.focusWindow()
    dom.setVisibility('hidden')
    dom.setVisibility('visible')
    await flushMicrotasks()
    expect(loadCatalog).toHaveBeenCalledTimes(1)

    // 超过 15 秒冷却后切回前台 → 静默刷新 1 次
    nowMs += APP_CENTER_FOREGROUND_COOLDOWN_MS
    dom.setVisibility('visible')
    await flushMicrotasks()
    expect(loadCatalog).toHaveBeenCalledTimes(2)

    // 推进 5 分钟定时器 → 自动静默刷新
    nowMs += APP_CENTER_REFRESH_INTERVAL_MS
    vi.advanceTimersByTime(APP_CENTER_REFRESH_INTERVAL_MS)
    await flushMicrotasks()
    expect(loadCatalog).toHaveBeenCalledTimes(3)

    // 卸载第一个订阅者：仍有活跃订阅者，定时器继续工作
    scope1.stop()
    expect(dom.totalListeners()).toBeGreaterThan(0)

    // 卸载最后一个订阅者：定时器与事件监听全部清零
    scope2.stop()
    expect(dom.totalListeners()).toBe(0)

    nowMs += APP_CENTER_REFRESH_INTERVAL_MS * 2
    vi.advanceTimersByTime(APP_CENTER_REFRESH_INTERVAL_MS * 2)
    dom.focusWindow()
    dom.setVisibility('visible')
    await Promise.resolve()
    expect(loadCatalog).toHaveBeenCalledTimes(3)
  })
})

describe('useAppCenterCatalog 纯云端目录（零本地兜底）、App Store 合规与教师身份过滤', () => {
  it('旧缓存或接口伪造内置游乐场条目一律被过滤，无远端数据时 visibleApps 为空', async () => {
    const storage = createMemoryStorage({
      [APP_CENTER_CATALOG_CACHE_KEY]: JSON.stringify({
        updatedAtMs: 1000,
        apps: [
          {
            app_id: BUILTIN_PLAYGROUND_APP_ID,
            name: '湖工游乐场',
            launch_url: 'https://playground.example.com/',
            allowed_origins: ['https://playground.example.com'],
            source: 'builtin'
          },
          {
            ...casdoorForumApp,
            app_id: casdoorForumApp.appId,
            appId: undefined,
            isBuiltin: true,
            builtinTargetView: 'more'
          }
        ]
      })
    })
    const loadCatalog = vi.fn().mockResolvedValue({ status: 'empty', apps: [] })
    const scope = effectScope()
    const catalog = scope.run(() => useAppCenterCatalog({ role: 'student', storage, loadCatalog }))!
    expect(catalog.visibleApps.value).toEqual([])
    await flushMicrotasks()
    expect(catalog.visibleApps.value).toEqual([])
    scope.stop()
  })

  it('App Store 合规审核模式（未登录/演示会话）隐藏游乐场与远端应用；真实已登录会话正常展示', async () => {
    const storage = createMemoryStorage({
      [APP_CENTER_CATALOG_CACHE_KEY]: JSON.stringify({
        updatedAtMs: 1000,
        apps: [casdoorForumApp]
      })
    })
    const loadCatalog = vi.fn().mockResolvedValue({
      status: 'remote',
      apps: [casdoorForumApp]
    })
    const session = ref({ isLoggedIn: false, isDemoSession: false })

    setAppStoreBuildOverrideForTests(true)

    const scope = effectScope()
    const catalog = scope.run(() =>
      useAppCenterCatalog({
        role: 'student',
        session,
        storage,
        loadCatalog
      })
    )!
    await flushMicrotasks()

    expect(catalog.visibleApps.value).toEqual([])

    // 演示账号同样保持全空隐藏
    session.value = { isLoggedIn: true, isDemoSession: true }
    await nextTick()
    expect(catalog.visibleApps.value).toEqual([])

    // 真实已验证学生会话放开展示
    session.value = { isLoggedIn: true, isDemoSession: false }
    await nextTick()
    expect(catalog.visibleApps.value.map((a) => a.appId)).toEqual(['forum'])

    scope.stop()
  })

  it('教师模式过滤依赖学生学籍的 Casdoor OIDC 应用，仅保留免登录公共应用（不补内置游乐场）', async () => {
    const role = ref('student')
    const storage = createMemoryStorage()
    const loadCatalog = vi.fn().mockResolvedValue({
      status: 'remote',
      apps: [casdoorForumApp, publicWikiApp]
    })

    const scope = effectScope()
    const catalog = scope.run(() =>
      useAppCenterCatalog({
        role,
        storage,
        loadCatalog
      })
    )!
    await Promise.resolve()
    await nextTick()

    expect(catalog.visibleApps.value.map((a) => a.appId)).toEqual(['forum', 'campus-wiki'])

    role.value = 'teacher'
    await nextTick()
    expect(catalog.visibleApps.value.map((a) => a.appId)).toEqual(['campus-wiki'])

    scope.stop()
  })

  it('远端网页游乐场上架时正常展示；下架或返回空列表后彻底消失，绝不回退本地内置入口', async () => {
    const remotePlayground: AppCenterEntry = {
      ...publicWikiApp,
      appId: REMOTE_PLAYGROUND_APP_ID,
      name: '湖工游乐场',
      launchUrl: 'https://playground.xn--vhq74jc2fzpchter27a.com/',
      allowedOrigins: ['https://playground.xn--vhq74jc2fzpchter27a.com'],
      loginMode: 'external',
      source: 'manual'
    }
    const storage = createMemoryStorage()
    const loadCatalog = vi.fn()
      .mockResolvedValueOnce({ status: 'remote', apps: [remotePlayground, publicWikiApp] })
      .mockResolvedValueOnce({ status: 'remote', apps: [publicWikiApp] })
    const scope = effectScope()
    const catalog = scope.run(() => useAppCenterCatalog({ role: 'student', storage, loadCatalog }))!
    await Promise.resolve()
    await nextTick()

    // 上架期间：可见列表只有一张「游乐场」卡片（远端新卡），不再出现内置老入口
    expect(catalog.visibleApps.value.map((a) => a.appId)).toEqual([
      REMOTE_PLAYGROUND_APP_ID,
      'campus-wiki'
    ])
    const openExternalUrl = vi.fn().mockResolvedValue(true)
    const outcome = await launchRecommendedApp(catalog.visibleApps.value[0], {
      isDesktopTauri: () => false,
      isMobileTauri: () => false,
      openExternalUrl,
      notify: vi.fn(),
      t: (k: string) => k
    })
    expect(outcome).toBe('external')
    expect(openExternalUrl).toHaveBeenCalledWith('https://playground.xn--vhq74jc2fzpchter27a.com/')

    // 下架清空：游乐场卡片彻底消失，只剩云端仍上架的 campus-wiki
    await catalog.refresh({ force: true })
    expect(catalog.visibleApps.value.map((a) => a.appId)).toEqual(['campus-wiki'])

    // 云端连 campus-wiki 也下架（返回空数组）：显示纯空列表
    loadCatalog.mockResolvedValueOnce({ status: 'empty', apps: [] })
    await catalog.refresh({ force: true })
    expect(catalog.visibleApps.value).toEqual([])
    scope.stop()
  })

  it('未升级的移动端应用只向系统标签页传递经过校验的入口，不携带桌面账户信息', async () => {
    const openWindow = vi.fn().mockResolvedValue({ ok: true })
    const openExternalUrl = vi.fn()
    const outcome = await launchRecommendedApp(casdoorForumApp, {
      isMobileTauri: () => true,
      isDesktopTauri: () => true,
      studentId: 'sample-local-account',
      openWindow, openExternalUrl
    })

    expect(outcome).toBe('browser-tab')
    expect(openWindow).toHaveBeenCalledWith({
      appId: casdoorForumApp.appId,
      title: casdoorForumApp.name,
      launchUrl: casdoorForumApp.launchUrl,
      allowedOrigins: casdoorForumApp.allowedOrigins
    })
    expect(openExternalUrl).not.toHaveBeenCalled()
  })

  it('系统标签页不可用时等待用户主动打开浏览器，拒绝未批准的初始来源', async () => {
    const openWindow = vi.fn()
      .mockResolvedValueOnce({ ok: false, fallback: 'external_browser' })
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce(undefined)
    const openExternalUrl = vi.fn()
    const notify = vi.fn()
    const deps = {
      isMobileTauri: () => true, openWindow, openExternalUrl, notify, t: (key: string) => key
    }
    for (let i = 0; i < 3; i++) {
      expect(await launchRecommendedApp(casdoorForumApp, deps)).toBe('failed')
      expect(notify).toHaveBeenLastCalledWith('appCenter.toast.tabUnavailable', 'warning')
    }
    expect(await launchRecommendedApp({
      ...casdoorForumApp, launchUrl: 'https://not-in-catalog.invalid/'
    }, deps)).toBe('invalid')
    expect(openWindow).toHaveBeenCalledTimes(3)
    expect(openExternalUrl).not.toHaveBeenCalled()
  })

  it('launchRecommendedApp 拒绝本地内置游乐场导航，仅启动远端桌面窗口/系统浏览器', async () => {
    const navigate = vi.fn()
    const openWindow = vi.fn().mockResolvedValueOnce({ ok: true })
    const openExternalUrl = vi.fn().mockResolvedValue(true)
    const notify = vi.fn()

    const builtinOutcome = await launchRecommendedApp({
      ...casdoorForumApp,
      appId: BUILTIN_PLAYGROUND_APP_ID,
      isBuiltin: true,
      builtinTargetView: 'more'
    }, { navigate, openWindow, openExternalUrl, notify })
    expect(builtinOutcome).toBe('invalid')
    expect(navigate).not.toHaveBeenCalled()
    expect(openWindow).not.toHaveBeenCalled()

    // 2) 桌面 Tauri → app_center_open_window
    const windowOutcome = await launchRecommendedApp(casdoorForumApp, {
      navigate,
      isDesktopTauri: () => true,
      openWindow,
      openExternalUrl,
      notify
    })
    expect(windowOutcome).toBe('window')
    expect(openWindow).toHaveBeenCalledWith({
      appId: 'forum',
      title: '工大社区论坛',
      launchUrl: 'https://forum.hbut.site/',
      allowedOrigins: ['https://forum.hbut.site']
    })

    // 3) 非桌面端或窗口不可用 → openExternal 降级
    const externalOutcome = await launchRecommendedApp(casdoorForumApp, {
      navigate,
      isDesktopTauri: () => false,
      openWindow,
      openExternalUrl,
      notify
    })
    expect(externalOutcome).toBe('external')
    expect(openExternalUrl).toHaveBeenCalledWith('https://forum.hbut.site/')
  })

  it('已上架远端游乐场在桌面/移动 Tauri 原生环境打开受控容器，使用云端下发的 URL 与域名白名单', async () => {
    const navigate = vi.fn()
    const openMiniAppContainer = vi.fn().mockResolvedValue({ ok: true })
    const openWindow = vi.fn()
    const openExternalUrl = vi.fn().mockResolvedValue(true)
    const notify = vi.fn()
    const remotePlayground = {
      ...casdoorForumApp,
      appId: REMOTE_PLAYGROUND_APP_ID,
      name: '湖工游乐场',
      launchUrl: 'https://playground.xn--vhq74jc2fzpchter27a.com/',
      allowedOrigins: ['https://playground.xn--vhq74jc2fzpchter27a.com']
    }

    const desktopOutcome = await launchRecommendedApp(remotePlayground, {
      navigate,
      isDesktopTauri: () => true,
      isMobileTauri: () => false,
      openMiniAppContainer,
      openWindow,
      openExternalUrl,
      notify
    })
    expect(desktopOutcome).toBe('window')
    expect(openMiniAppContainer).toHaveBeenCalledWith({
      appId: 'mini-hbut-playground',
      title: '湖工游乐场',
      launchUrl: 'https://playground.xn--vhq74jc2fzpchter27a.com/',
      allowedOrigins: ['https://playground.xn--vhq74jc2fzpchter27a.com']
    })
    expect(navigate).not.toHaveBeenCalled()

    openMiniAppContainer.mockClear()
    const mobileOutcome = await launchRecommendedApp(remotePlayground, {
      navigate,
      isDesktopTauri: () => false,
      isMobileTauri: () => true,
      openMiniAppContainer,
      openWindow,
      openExternalUrl,
      notify
    })
    expect(mobileOutcome).toBe('window')
    expect(openMiniAppContainer).toHaveBeenCalledTimes(1)
    expect(navigate).not.toHaveBeenCalled()

    openMiniAppContainer.mockClear()
    const webOutcome = await launchRecommendedApp(remotePlayground, {
      navigate,
      isDesktopTauri: () => false,
      isMobileTauri: () => false,
      openMiniAppContainer,
      openWindow,
      openExternalUrl,
      notify
    })
    expect(webOutcome).toBe('external')
    expect(openExternalUrl).toHaveBeenCalledWith('https://playground.xn--vhq74jc2fzpchter27a.com/')
    expect(navigate).not.toHaveBeenCalled()
    expect(openMiniAppContainer).not.toHaveBeenCalled()
  })
})
