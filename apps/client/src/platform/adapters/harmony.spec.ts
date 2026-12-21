import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HarmonyOhosBridge } from '../types'

const setHarmonyHost = (bridge: HarmonyOhosBridge) => {
  vi.resetModules()
  Object.defineProperty(globalThis, 'window', {
    value: {
      location: { protocol: 'https:', host: 'localhost' },
      open: vi.fn(),
      close: vi.fn()
    },
    configurable: true
  })
  Object.defineProperty(globalThis, 'navigator', {
    value: { userAgent: 'Mozilla/5.0 (OpenHarmony 5.0; ArkWeb)' },
    configurable: true
  })
  Object.defineProperty(globalThis, '__MINIHBUT_OHOS__', {
    value: bridge,
    configurable: true
  })
}

const clearHarmonyHost = () => {
  vi.resetModules()
  Reflect.deleteProperty(globalThis, '__MINIHBUT_OHOS__')
  Reflect.deleteProperty(globalThis, 'window')
  Reflect.deleteProperty(globalThis, 'navigator')
}

describe('HarmonyOS NEXT 平台适配层（#1479）', () => {
  afterEach(() => {
    clearHarmonyHost()
  })

  it('platformBridge 在 __MINIHBUT_OHOS__ 存在时自动路由到 harmonyBridge 并转发宿主能力', async () => {
    const openExternalUrl = vi.fn(async () => true)
    const sendLocalNotification = vi.fn(async () => true)
    const keepScreenOn = vi.fn(async () => true)
    const shareLinkOrFile = vi.fn(async () => true)

    setHarmonyHost({
      openExternalUrl,
      sendLocalNotification,
      keepScreenOn,
      shareLinkOrFile
    })

    const { getRuntime, platformBridge } = await import('../index')

    expect(getRuntime()).toBe('harmony')
    await expect(platformBridge.openHttp('https://hbut.6661111.xyz')).resolves.toBe(true)
    expect(openExternalUrl).toHaveBeenCalledWith('https://hbut.6661111.xyz')

    await expect(platformBridge.getNotificationPermission()).resolves.toBe('granted')
    await expect(
      platformBridge.sendLocalNotification({ title: '提醒', body: '明天早八' })
    ).resolves.toBe(true)
    expect(sendLocalNotification).toHaveBeenCalledWith(
      JSON.stringify({ title: '提醒', body: '明天早八' })
    )

    await expect(platformBridge.keepScreenOn(true)).resolves.toBe(true)
    expect(keepScreenOn).toHaveBeenCalledWith(true)

    await expect(platformBridge.shareLinkOrFile('https://mini.hbut.site', '分享')).resolves.toBe(
      true
    )
    expect(shareLinkOrFile).toHaveBeenCalledWith('https://mini.hbut.site', '分享')

    // Phase 1 后台调度尚未接入：必须诚实返回 unsupported，不伪造 ready
    const bgState = await platformBridge.getBackgroundCheckState()
    expect(bgState.supported).toBe(false)
    expect(bgState.enabled).toBe(false)
    expect(bgState.scheduler).toEqual({ kind: 'unsupported', status: 'unavailable' })
  })

  it('harmonyBridge 在宿主未实现可选钩子时安全降级不抛异常', async () => {
    setHarmonyHost({})
    const { harmonyBridge } = await import('./harmony')

    await expect(harmonyBridge.getNotificationPermission()).resolves.toBe('prompt')
    await expect(harmonyBridge.sendLocalNotification({ title: '测试' })).resolves.toBe(false)
    await expect(harmonyBridge.keepScreenOn(true)).resolves.toBe(false)
    await expect(harmonyBridge.openBatteryOptimizationSettings()).resolves.toBe(false)
    await expect(harmonyBridge.openNotificationSettings()).resolves.toBe(false)
    await expect(harmonyBridge.runBackgroundCheckNow()).resolves.toBe('unknown')
    await expect(harmonyBridge.syncBackgroundCheckContext({ studentId: '20260001' })).resolves.toBe(
      false
    )
    await expect(harmonyBridge.clearBackgroundCheckContext()).resolves.toBe(false)
    await expect(harmonyBridge.consumeBackgroundEvents(vi.fn())).resolves.toBeNull()
  })

  it('invokeNative 与 listenNativeEvent 在 harmony 运行时通过 __MINIHBUT_OHOS__ 完成 JSON 序列化转发', async () => {
    const invoke = vi.fn(async (_cmd: string, argsJson: string) =>
      JSON.stringify({ ok: true, echo: JSON.parse(argsJson) })
    )
    const unlisten = vi.fn()
    const listenerHolder: { cb: ((payload: unknown) => void) | null } = { cb: null }
    const listen = vi.fn(async (_event: string, cb: (payload: unknown) => void) => {
      listenerHolder.cb = cb
      return unlisten
    })

    setHarmonyHost({ invoke, listen, getAppVersion: async () => '1.5.0-ohos' })

    const {
      getIdentityDeviceDisplayName,
      getNativeAppVersion,
      invokeNative,
      isHarmonyRuntime,
      listenNativeEvent
    } = await import('../native')

    expect(isHarmonyRuntime()).toBe(true)
    expect(getIdentityDeviceDisplayName()).toBe('HarmonyOS 设备')
    await expect(getNativeAppVersion()).resolves.toBe('1.5.0-ohos')

    const res = await invokeNative<{ ok: boolean; echo: { semester: string } }>('fetch_grades', {
      semester: '2026-2027-1'
    })
    expect(invoke).toHaveBeenCalledWith('fetch_grades', JSON.stringify({ semester: '2026-2027-1' }))
    expect(res).toEqual({ ok: true, echo: { semester: '2026-2027-1' } })

    const received: unknown[] = []
    const off = await listenNativeEvent<{ id: number }>('demo://event', (event) => {
      received.push(event)
    })
    expect(listen).toHaveBeenCalledWith('demo://event', expect.any(Function))
    listenerHolder.cb?.({ id: 42 })
    expect(received).toEqual([{ event: 'demo://event', payload: { id: 42 } }])
    off()
    expect(unlisten).toHaveBeenCalledTimes(1)
  })

  it('非 Tauri 环境可安全导入 hot_update.js 且 fs_bridge 返回清晰不支持信号', async () => {
    setHarmonyHost({})
    const { isNativeFsSupported, nativeFsExists } = await import('../fs_bridge')
    expect(isNativeFsSupported()).toBe(false)
    await expect(nativeFsExists('hot-update/state.json', { baseDir: 'AppData' })).rejects.toThrow(
      '当前运行时不支持本地受控文件系统操作'
    )

    // 模块导入阶段不得因顶层静态依赖 @tauri-apps/plugin-fs 崩溃
    // @ts-expect-error hot_update.js 为纯 JS 模块，无独立类型声明文件
    const hotUpdate = await import('../../utils/hot_update.js')
    expect(hotUpdate.getHotUpdateStorageLayout().statePath).toBe('hot-update/state.json')
    await expect(hotUpdate.readHotBundleState()).rejects.toThrow('当前运行时不支持本地热更新框架')
  })

  it('#1500 自动解包 mini-hbut-ohos 标准成功信封并将错误信封转为带 code 的 reject', async () => {
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === 'get_semester_catalog') {
        return JSON.stringify({
          ok: true,
          data: { current: '2026-2027-1', semesters: ['2026-2027-1'] }
        })
      }
      return JSON.stringify({
        ok: false,
        code: 'UNSUPPORTED_ON_HARMONY',
        error: `当前 HarmonyOS NEXT 宿主不支持该命令: ${cmd}`
      })
    })
    setHarmonyHost({ invoke })

    const { invokeNative } = await import('../native')
    const catalog = await invokeNative<{ current: string; semesters: string[] }>(
      'get_semester_catalog'
    )
    expect(catalog).toEqual({ current: '2026-2027-1', semesters: ['2026-2027-1'] })

    await expect(invokeNative('exit_app')).rejects.toMatchObject({
      message: '当前 HarmonyOS NEXT 宿主不支持该命令: exit_app',
      code: 'UNSUPPORTED_ON_HARMONY'
    })
  })

  it('#1500 演示账号在 HarmonyOS 运行时下 100% 离线命中本地 fixture，零触发原生 invoke', async () => {
    const invoke = vi.fn(async () => JSON.stringify({ ok: true, data: {} }))
    setHarmonyHost({ invoke })
    const store = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k)
      },
      configurable: true
    })

    try {
      const { markTestAccountSession, clearTestAccountSession, TEST_ACCOUNT } = await import(
        '../../utils/test_account.js'
      )
      markTestAccountSession()
      const { invokeNative } = await import('../native')
      const grades = await invokeNative<Record<string, unknown>>('get_grades_local', {
        studentId: TEST_ACCOUNT.studentId
      })
      expect(grades).toBeTruthy()
      expect(invoke).not.toHaveBeenCalled()
      clearTestAccountSession()
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })

  it('#1500 ArkTS JsBridgeProxy / SchemeRouter 与前端 HarmonyOhosBridge 协议 1:1 对齐', () => {
    const repoRoot = path.resolve(process.cwd(), '../..')
    const jsBridge = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/ets/bridge/JsBridgeProxy.ets'),
      'utf8'
    )
    const schemeRouter = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/ets/bridge/SchemeRouter.ets'),
      'utf8'
    )
    const indexEts = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/ets/pages/Index.ets'),
      'utf8'
    )

    expect(jsBridge).toContain("JS_BRIDGE_PUBLIC_NAME: string = '__MINIHBUT_OHOS__'")
    for (const method of [
      'invoke',
      'listen',
      'openExternalUrl',
      'sendLocalNotification',
      'keepScreenOn',
      'shareLinkOrFile',
      'getAppVersion',
      'exitApp'
    ]) {
      expect(jsBridge).toContain(`${method}:`)
    }
    expect(schemeRouter).toContain("HARMONY_SCHEME: string = 'minihbut-app'")
    expect(schemeRouter).toContain('getRawFileContent')
    expect(schemeRouter).toContain('dispatchSchemeRequest')
    expect(schemeRouter).not.toContain('127.0.0.1:4399')
    expect(indexEts).toContain('.fileAccess(false)')
    expect(indexEts).toContain('onBackPress()')
  })

  it('#1501 鸿蒙硬件安全凭据模块使用 Asset Store Kit + HUKS 且先于 initCore 注册、零明文落盘', () => {
    const repoRoot = path.resolve(process.cwd(), '../..')
    const hwStore = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/ets/security/HardwareSecretStore.ets'),
      'utf8'
    )
    const huksGuard = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/ets/security/HuksKeyGuard.ets'),
      'utf8'
    )
    const entryAbility = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/ets/entryability/EntryAbility.ets'),
      'utf8'
    )

    expect(hwStore).toContain("@kit.AssetStoreKit")
    expect(hwStore).toContain('asset.addSync')
    expect(hwStore).toContain('asset.querySync')
    expect(hwStore).toContain('asset.removeSync')
    expect(hwStore).toContain("case 'get':")
    expect(hwStore).toContain("case 'set':")
    expect(hwStore).toContain("case 'delete':")
    expect(hwStore).toContain("case 'clear_all':")
    expect(huksGuard).toContain("@kit.UniversalKeystoreKit")
    expect(hwStore + huksGuard).not.toMatch(/localStorage|sessionStorage|@kit\.ArkData|fileIo\.write/i)

    const registerIdx = entryAbility.indexOf('registerSecretStoreBridge')
    const initIdx = entryAbility.indexOf('NativeCoreBridge.initCore')
    expect(registerIdx).toBeGreaterThan(-1)
    expect(initIdx).toBeGreaterThan(registerIdx)
    expect(entryAbility).toContain('HardwareSecretStore.handleBridgeOperation')
  })

  it('#1502 鸿蒙 3 类 FormExtensionAbility 桌面服务卡片、Preferences 刷新与 minihbut:// 深链白名单契约', () => {
    const repoRoot = path.resolve(process.cwd(), '../..')
    const moduleJson5 = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/module.json5'),
      'utf8'
    )
    const formConfig = JSON.parse(
      readFileSync(
        path.join(repoRoot, 'apps/harmony/entry/src/main/resources/base/profile/form_config.json'),
        'utf8'
      )
    ) as { forms: Array<{ name: string; colorMode: string; src: string }> }
    const darkColors = JSON.parse(
      readFileSync(
        path.join(repoRoot, 'apps/harmony/entry/src/main/resources/dark/element/color.json'),
        'utf8'
      )
    ) as { color: Array<{ name: string; value: string }> }
    const deepLinkRouter = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/ets/bridge/DeepLinkRouter.ets'),
      'utf8'
    )
    const widgetStore = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/ets/widget/WidgetSnapshotStore.ets'),
      'utf8'
    )
    const entryAbility = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/ets/entryability/EntryAbility.ets'),
      'utf8'
    )
    const entryFormAbility = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/ets/form/EntryFormAbility.ets'),
      'utf8'
    )

    // 1. 3 类卡片均配置 colorMode=auto 且存在对应 ArkUI 视图与深色资源
    expect(formConfig.forms.map((f) => f.name)).toEqual([
      'TodayScheduleCard',
      'ElectricityCard',
      'ExamCountdownCard'
    ])
    for (const form of formConfig.forms) {
      expect(form.colorMode).toBe('auto')
      const cardCode = readFileSync(
        path.join(repoRoot, 'apps/harmony/entry/src/main', form.src.replace(/^\.\//, '')),
        'utf8'
      )
      expect(cardCode).toContain('postCardAction')
      expect(cardCode).toContain('minihbut://')
      expect(cardCode).toContain('app.color.widget_card_bg')
    }
    expect(darkColors.color.map((c) => c.name)).toContain('widget_card_bg')

    // 2. module.json5 声明 singleton、FormExtensionAbility 与 7 个 minihbut:// host
    expect(moduleJson5).toContain('"launchType": "singleton"')
    expect(moduleJson5).toContain('"type": "form"')
    expect(moduleJson5).toContain('"scheme": "minihbut"')
    for (const host of [
      'schedule',
      'electricity',
      'exam',
      'notification',
      'identity',
      'student-auth',
      'school-login'
    ]) {
      expect(moduleJson5).toContain(`"host": "${host}"`)
      expect(deepLinkRouter).toContain(`'${host}'`)
    }

    // 3. write_widget_snapshot -> Preferences -> formProvider.updateForm 与冷/热启动深链闭环
    expect(widgetStore).toContain('formProvider.updateForm')
    expect(widgetStore).toContain('preferences.getPreferencesSync')
    expect(entryFormAbility).toContain('refreshSingleForm')
    expect(entryAbility).toContain("op.op === 'write_widget_snapshot'")
    expect(entryAbility).toContain('DeepLinkRouter.enqueueColdStartWant')
    expect(entryAbility).toContain('DeepLinkRouter.handleWarmWant')
    expect(deepLinkRouter).toContain("authority.includes('@')")
  })
})
