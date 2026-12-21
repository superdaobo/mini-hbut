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

    // 未注入 WorkScheduler 回调时：诚实返回 harmony-workscheduler / unavailable，不伪造 ready
    const bgState = await platformBridge.getBackgroundCheckState()
    expect(bgState.supported).toBe(false)
    expect(bgState.enabled).toBe(false)
    expect(bgState.scheduler).toEqual({ kind: 'harmony-workscheduler', status: 'unavailable' })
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

  it('#1503 完整对接 Notification Kit 动态授权、通知点击、reminderAgentManager 代理提醒、WorkScheduler 后台巡检与免宽权导出', async () => {
    const unlistenAction = vi.fn()
    const unlistenBg = vi.fn()
    const listeners = new Map<string, (payload: unknown) => void>()

    const getNotificationPermission = vi.fn(async () => 'prompt')
    const requestNotificationPermission = vi.fn(async () => 'granted')
    const openNotificationSettings = vi.fn(async () => true)
    const scheduleLocalReminder = vi.fn(async () => true)
    const cancelLocalReminders = vi.fn(async () => true)
    const getPendingLocalReminders = vi.fn(async () => [
      { id: 3001, title: '上课提醒', body: '15 分钟后 教2-301', atEpochSecs: 1900000000 }
    ])
    const getBackgroundCheckState = vi.fn(async () => ({
      supported: true,
      enabled: true,
      scheduler: { kind: 'harmony-workscheduler', status: 'ready' },
      auth: { status: 'ready' },
      lastAttemptAt: '2026-12-20T08:00:00Z',
      lastSuccessAt: '2026-12-20T08:00:00Z',
      lastResult: 'changed',
      reason: 'HarmonyOS WorkScheduler 后台静默巡检已就绪',
      updatedAt: '2026-12-20T08:00:00Z'
    }))
    const setBackgroundCheckConfig = vi.fn(async () => ({
      supported: true,
      enabled: true,
      scheduler: { kind: 'harmony-workscheduler', status: 'ready' },
      auth: { status: 'ready' },
      lastAttemptAt: null,
      lastSuccessAt: null,
      lastResult: 'unchanged',
      updatedAt: '2026-12-20T08:05:00Z'
    }))
    const runBackgroundCheckNow = vi.fn(async () => 'changed')
    const syncBackgroundCheckContext = vi.fn(async () => true)
    const clearBackgroundCheckContext = vi.fn(async () => true)
    const consumeBackgroundEvents = vi.fn(async () => [
      {
        id: 'ohos-grade-1',
        type: 'grades-changed',
        detectedAt: '2026-12-20T08:00:00Z',
        source: 'harmony-workscheduler',
        targetView: 'grades',
        presented: true,
        signature: 'grades:2024001503:12',
        meta: { count: 12 },
        // 恶意/敏感字段必须由白名单守卫剥离
        cookie: 'JSESSIONID=secret',
        password: 'leak'
      }
    ])
    const exportFileWithPicker = vi.fn(async () => ({
      ok: true,
      canceled: false,
      uri: 'file://docs/storage/Users/currentUser/Download/schedule.ics',
      savedTo: 'document_picker' as const
    }))
    const listen = vi.fn(async (eventName: string, cb: (payload: unknown) => void) => {
      listeners.set(eventName, cb)
      return eventName === 'harmony://notification-action' ? unlistenAction : unlistenBg
    })

    setHarmonyHost({
      listen,
      getNotificationPermission,
      requestNotificationPermission,
      openNotificationSettings,
      scheduleLocalReminder,
      cancelLocalReminders,
      getPendingLocalReminders,
      getBackgroundCheckState,
      setBackgroundCheckConfig,
      runBackgroundCheckNow,
      syncBackgroundCheckContext,
      clearBackgroundCheckContext,
      consumeBackgroundEvents,
      exportFileWithPicker
    })

    const {
      harmonyBridge,
      scheduleHarmonyLocalReminder,
      readHarmonyPendingReminders,
      cancelHarmonyLocalReminders,
      exportFileOnHarmony
    } = await import('./harmony')

    // 1. Notification Kit 授权、设置页与点击动作监听
    await expect(harmonyBridge.getNotificationPermission()).resolves.toBe('prompt')
    await expect(harmonyBridge.requestNotificationPermission()).resolves.toBe('granted')
    await expect(harmonyBridge.openNotificationSettings()).resolves.toBe(true)

    const clicked: unknown[] = []
    const offAction = await harmonyBridge.addNotificationActionListener((p) => clicked.push(p))
    expect(offAction).toBeTypeOf('function')
    listeners.get('harmony://notification-action')?.({ targetView: 'exams' })
    expect(clicked).toEqual([{ targetView: 'exams' }])
    offAction?.()
    expect(unlistenAction).toHaveBeenCalledTimes(1)

    // 2. reminderAgentManager 代理提醒调度/查询/取消
    await expect(
      scheduleHarmonyLocalReminder({
        id: 3001,
        title: '上课提醒',
        body: '15 分钟后 教2-301',
        targetView: 'schedule',
        atEpochSecs: 1900000000
      })
    ).resolves.toBe(true)
    await expect(readHarmonyPendingReminders()).resolves.toEqual([
      { id: 3001, title: '上课提醒', body: '15 分钟后 教2-301', atEpochSecs: 1900000000 }
    ])
    await expect(cancelHarmonyLocalReminders([3001])).resolves.toBe(true)

    // 3. WorkScheduler 后台巡检全周期与敏感字段剥离
    const state = await harmonyBridge.getBackgroundCheckState()
    expect(state.supported).toBe(true)
    expect(state.enabled).toBe(true)
    expect(state.scheduler).toEqual({ kind: 'harmony-workscheduler', status: 'ready' })

    const configured = await harmonyBridge.setBackgroundCheckConfig({
      enabled: true,
      checkGradeChanges: true,
      checkExamChanges: true,
      checkSchoolInbox: false,
      intervalMinutes: 30,
      schemaVersion: 1
    })
    expect(configured.scheduler).toEqual({ kind: 'harmony-workscheduler', status: 'ready' })
    await expect(harmonyBridge.runBackgroundCheckNow()).resolves.toBe('changed')
    await expect(
      harmonyBridge.syncBackgroundCheckContext({ studentId: '2024001503', loginMethod: 'cas' })
    ).resolves.toBe(true)
    expect(syncBackgroundCheckContext).toHaveBeenCalledWith({
      studentId: '2024001503',
      config: undefined,
      loginMethod: 'cas'
    })

    const receivedEvents: unknown[] = []
    const offBg = await harmonyBridge.consumeBackgroundEvents((ev) => {
      receivedEvents.push(ev)
    })
    expect(receivedEvents).toHaveLength(1)
    expect(receivedEvents[0]).toMatchObject({
      id: 'ohos-grade-1',
      type: 'grades-changed',
      source: 'harmony-workscheduler',
      targetView: 'grades'
    })
    expect('cookie' in (receivedEvents[0] as Record<string, unknown>)).toBe(false)
    expect('password' in (receivedEvents[0] as Record<string, unknown>)).toBe(false)
    offBg?.()
    expect(unlistenBg).toHaveBeenCalledTimes(1)
    await expect(harmonyBridge.clearBackgroundCheckContext()).resolves.toBe(true)

    // 4. DocumentViewPicker / photoAccessHelper 免宽权文件导出
    const exportRes = await exportFileOnHarmony({
      fileName: 'schedule.ics',
      mimeType: 'text/calendar',
      contentBase64: 'QkVHSU46VkNBTEVOREFS',
      preferMedia: false
    })
    expect(exportRes).toEqual({
      ok: true,
      canceled: false,
      uri: 'file://docs/storage/Users/currentUser/Download/schedule.ics',
      savedTo: 'document_picker'
    })
  })

  it('#1503 鸿蒙原生代理提醒、WorkScheduler 直调 .so、Picker 免宽权导出与深色/大屏 UX 源码契约', () => {
    const repoRoot = path.resolve(process.cwd(), '../..')
    const moduleJson5 = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/module.json5'),
      'utf8'
    )
    const reminderSvc = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/ets/notification/ReminderNotificationService.ets'),
      'utf8'
    )
    const workAbility = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/ets/background/BackgroundSyncWorkAbility.ets'),
      'utf8'
    )
    const fileExport = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/ets/export/FileExportService.ets'),
      'utf8'
    )
    const windowMetrics = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/ets/ux/WindowMetricsAdapter.ets'),
      'utf8'
    )
    const entryAbility = readFileSync(
      path.join(repoRoot, 'apps/harmony/entry/src/main/ets/entryability/EntryAbility.ets'),
      'utf8'
    )

    expect(moduleJson5).toContain('"type": "workScheduler"')
    expect(moduleJson5).toContain('ohos.permission.PUBLISH_AGENT_REMINDER')
    expect(moduleJson5).not.toMatch(/READ_MEDIA|WRITE_MEDIA|READ_IMAGEVIDEO|WRITE_IMAGEVIDEO/)

    expect(reminderSvc).toContain('@kit.NotificationKit')
    expect(reminderSvc).toContain('reminderAgentManager.publishReminder')
    expect(reminderSvc).toContain('reminderAgentManager.cancelReminder')
    expect(reminderSvc).toContain('reminderAgentManager.getValidReminders')

    expect(workAbility).toContain('WorkSchedulerExtensionAbility')
    expect(workAbility).toContain("NativeCoreBridge.invokeCommand('run_background_silent_check'")

    expect(fileExport).toContain('DocumentViewPicker')
    expect(fileExport).toContain('photoAccessHelper')

    expect(windowMetrics).toContain('AvoidAreaType.TYPE_CUTOUT')
    expect(windowMetrics).toContain('setWindowSystemBarProperties')
    expect(windowMetrics).toContain('windowSizeChange')
    expect(entryAbility).toContain('onConfigurationUpdate')
  })
})
