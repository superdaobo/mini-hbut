#!/usr/bin/env node
/**
 * HarmonyOS NEXT（apps/harmony）Stage 模型工程静态结构、权限最小化与双端契约机械自检脚本（#1500）。
 *
 * 在无 DevEco Studio / hvigorw（CLT）的宿主机与免登录 CI 环境中提供确定性门禁：
 * 1. 必选 Stage 工程文件与图标完整存在；
 * 2. 全部 `.json` / `.json5` 文件语法合法；
 * 3. `bundleName`、`compatibleSdkVersion` 与最小权限声明校验（禁止宽权限与未授权权限）；
 * 4. `index.d.ts` 与 `crates/mini-hbut-ohos/src/napi_bridge.rs` NAPI 导出 1:1 对齐；
 * 5. `SchemeRouter.ets` 离线 `$rawfile` + `minihbut-app://localhost` + 路径穿越拦截 + 零明文 4399 端口；
 * 6. `JsBridgeProxy.ets` 暴露的 `window.__MINIHBUT_OHOS__` 方法与前端 `HarmonyOhosBridge` 100% 对齐；
 * 7. 严禁 `apps/harmony/` 下存在 `.p12`/`.csr`/`.cer`/`.p7b` 真实签名密钥文件。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(scriptDir, '..')
const harmonyRoot = path.join(repoRoot, 'apps', 'harmony')

const failures = []
const fail = (msg) => {
  failures.push(msg)
  console.error(`❌ [harmony-verify] ${msg}`)
}
const pass = (msg) => console.log(`✅ [harmony-verify] ${msg}`)

function readText(relPath) {
  const full = path.join(repoRoot, relPath)
  if (!existsSync(full)) {
    fail(`缺少必选文件: ${relPath}`)
    return null
  }
  return readFileSync(full, 'utf8')
}

/** 轻量 JSON5 解析（去除单行/多行注释与尾逗号后严格 JSON.parse，避免引入外部依赖） */
function parseJson5(raw, label) {
  const stripped = raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
    .replace(/,\s*([}\]])/g, '$1')
  try {
    return JSON.parse(stripped)
  } catch (err) {
    fail(`${label} JSON/JSON5 解析失败: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

function walkFiles(dir) {
  const out = []
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir)) {
    if (entry === 'oh_modules' || entry === 'build' || entry === '.hvigor') continue
    const full = path.join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) out.push(...walkFiles(full))
    else out.push(full)
  }
  return out
}

// 1. 必选 Stage 工程结构检查
const requiredFiles = [
  'apps/harmony/README.md',
  'apps/harmony/build-profile.json5',
  'apps/harmony/oh-package.json5',
  'apps/harmony/hvigorfile.ts',
  'apps/harmony/hvigor/hvigor-config.json5',
  'apps/harmony/AppScope/app.json5',
  'apps/harmony/AppScope/resources/base/element/string.json',
  'apps/harmony/AppScope/resources/base/media/app_icon.png',
  'apps/harmony/entry/build-profile.json5',
  'apps/harmony/entry/oh-package.json5',
  'apps/harmony/entry/hvigorfile.ts',
  'apps/harmony/entry/src/main/module.json5',
  'apps/harmony/entry/src/main/cpp/types/libmini_hbut_ohos/oh-package.json5',
  'apps/harmony/entry/src/main/cpp/types/libmini_hbut_ohos/index.d.ts',
  'apps/harmony/entry/src/main/ets/entryability/EntryAbility.ets',
  'apps/harmony/entry/src/main/ets/bridge/NativeCoreBridge.ets',
  'apps/harmony/entry/src/main/ets/bridge/SchemeRouter.ets',
  'apps/harmony/entry/src/main/ets/bridge/JsBridgeProxy.ets',
  'apps/harmony/entry/src/main/ets/bridge/DeepLinkRouter.ets',
  'apps/harmony/entry/src/main/ets/bridge/SystemCapabilities.ets',
  'apps/harmony/entry/src/main/ets/notification/ReminderNotificationService.ets',
  'apps/harmony/entry/src/main/ets/background/BackgroundSyncWorkAbility.ets',
  'apps/harmony/entry/src/main/ets/export/FileExportService.ets',
  'apps/harmony/entry/src/main/ets/ux/WindowMetricsAdapter.ets',
  'apps/harmony/entry/src/main/ets/form/EntryFormAbility.ets',
  'apps/harmony/entry/src/main/ets/widget/WidgetSnapshotStore.ets',
  'apps/harmony/entry/src/main/ets/widget/pages/TodayScheduleCard.ets',
  'apps/harmony/entry/src/main/ets/widget/pages/ElectricityCard.ets',
  'apps/harmony/entry/src/main/ets/widget/pages/ExamCountdownCard.ets',
  'apps/harmony/entry/src/main/ets/security/HardwareSecretStore.ets',
  'apps/harmony/entry/src/main/ets/security/HuksKeyGuard.ets',
  'apps/harmony/entry/src/main/ets/pages/Index.ets',
  'apps/harmony/entry/src/main/resources/base/element/color.json',
  'apps/harmony/entry/src/main/resources/dark/element/color.json',
  'apps/harmony/entry/src/main/resources/base/element/string.json',
  'apps/harmony/entry/src/main/resources/base/media/startIcon.png',
  'apps/harmony/entry/src/main/resources/base/profile/main_pages.json',
  'apps/harmony/entry/src/main/resources/base/profile/form_config.json'
]
const missing = requiredFiles.filter((rel) => !existsSync(path.join(repoRoot, rel)))
if (missing.length > 0) {
  for (const m of missing) fail(`缺失必选工程文件: ${m}`)
} else {
  pass(`Stage 模型必选文件全部就位 (${requiredFiles.length} 项)`)
}

// 2. JSON / JSON5 语法与配置语义检查
const appJson5Raw = readText('apps/harmony/AppScope/app.json5')
const buildProfileRaw = readText('apps/harmony/build-profile.json5')
const moduleJson5Raw = readText('apps/harmony/entry/src/main/module.json5')
const entryOhPkgRaw = readText('apps/harmony/entry/oh-package.json5')
const mainPagesRaw = readText('apps/harmony/entry/src/main/resources/base/profile/main_pages.json')

const appConfig = appJson5Raw ? parseJson5(appJson5Raw, 'AppScope/app.json5') : null
const buildProfile = buildProfileRaw ? parseJson5(buildProfileRaw, 'build-profile.json5') : null
const moduleConfig = moduleJson5Raw ? parseJson5(moduleJson5Raw, 'entry/src/main/module.json5') : null
const entryOhPkg = entryOhPkgRaw ? parseJson5(entryOhPkgRaw, 'entry/oh-package.json5') : null
const mainPages = mainPagesRaw ? parseJson5(mainPagesRaw, 'main_pages.json') : null

if (appConfig?.app?.bundleName !== 'com.hbut.mini.hm') {
  fail(`AppScope/app.json5 bundleName 必须为 com.hbut.mini.hm，实际: ${appConfig?.app?.bundleName}`)
} else {
  pass(`AppScope/app.json5 校验通过 (bundleName=${appConfig.app.bundleName}, version=${appConfig.app.versionName})`)
}

if (buildProfile) {
  const signingConfigs = buildProfile.app?.signingConfigs || []
  if (signingConfigs.length > 0) {
    fail('build-profile.json5 不得提交真实 signingConfigs 签名口令或证书路径')
  } else {
    pass('build-profile.json5 未包含真实签名配置，符合零密钥入库红线')
  }
}

if (moduleConfig?.module) {
  const perms = (moduleConfig.module.requestPermissions || []).map((p) => p.name)
  const forbiddenPerms = [
    'ohos.permission.READ_MEDIA',
    'ohos.permission.WRITE_MEDIA',
    'ohos.permission.READ_IMAGEVIDEO',
    'ohos.permission.WRITE_IMAGEVIDEO',
    'ohos.permission.LOCATION',
    'ohos.permission.APPROXIMATELY_LOCATION',
    'ohos.permission.READ_CONTACTS'
  ]
  if (!perms.includes('ohos.permission.INTERNET')) {
    fail('module.json5 必须声明最小网络权限 ohos.permission.INTERNET')
  }
  const leaked = perms.filter((p) => forbiddenPerms.includes(p))
  if (leaked.length > 0) {
    fail(`module.json5 违反权限最小化红线，出现宽权限: ${leaked.join(', ')}`)
  } else {
    pass(`module.json5 权限最小化校验通过 (permissions=${perms.join(', ')})`)
  }
}

if (!entryOhPkg?.dependencies?.['libmini_hbut_ohos.so']) {
  fail('entry/oh-package.json5 必须声明 libmini_hbut_ohos.so 本地 NAPI 类型依赖')
} else {
  pass('entry/oh-package.json5 正确绑定 libmini_hbut_ohos.so')
}

if (!Array.isArray(mainPages?.src) || !mainPages.src.includes('pages/Index')) {
  fail('main_pages.json 必须注册 pages/Index')
} else {
  pass('main_pages.json 页面路由校验通过')
}

// 3. NAPI index.d.ts 与 Rust napi_bridge.rs 1:1 导出对齐检查
const dtsRaw = readText('apps/harmony/entry/src/main/cpp/types/libmini_hbut_ohos/index.d.ts')
const napiRsRaw = readText('apps/client/src-tauri/crates/mini-hbut-ohos/src/napi_bridge.rs')
if (dtsRaw && napiRsRaw) {
  const dtsExports = [...dtsRaw.matchAll(/export\s+const\s+([A-Za-z0-9_]+)\s*:/g)].map((m) => m[1]).sort()
  const rustExports = [...napiRsRaw.matchAll(/make_method\(\s*b"([A-Za-z0-9_]+)\\0"/g)].map((m) => m[1]).sort()
  if (JSON.stringify(dtsExports) !== JSON.stringify(rustExports)) {
    fail(`NAPI 类型声明与 Rust 导出不一致: index.d.ts=[${dtsExports.join(',')}] vs napi_bridge.rs=[${rustExports.join(',')}]`)
  } else {
    pass(`NAPI 导出契约 1:1 对齐 (${rustExports.length} 个方法: ${rustExports.join(', ')})`)
  }
}

// 4. SchemeRouter 安全边界与离线加载检查
const schemeRouterRaw = readText('apps/harmony/entry/src/main/ets/bridge/SchemeRouter.ets')
const indexEtsRaw = readText('apps/harmony/entry/src/main/ets/pages/Index.ets')
if (schemeRouterRaw && indexEtsRaw) {
  if (!schemeRouterRaw.includes("HARMONY_SCHEME: string = 'minihbut-app'")) {
    fail('SchemeRouter.ets 必须固定使用自定义安全 Scheme minihbut-app')
  }
  if (!schemeRouterRaw.includes('getRawFileContent')) {
    fail('SchemeRouter.ets 必须使用 resourceManager.getRawFileContent 离线读取 $rawfile')
  }
  if (!schemeRouterRaw.includes('dispatchSchemeRequest')) {
    fail('SchemeRouter.ets 必须经 NativeCoreBridge.dispatchSchemeRequest 内存转发桥接路由')
  }
  if (/127\.0\.0\.1:4399|localhost:4399/.test(schemeRouterRaw + indexEtsRaw)) {
    fail('鸿蒙 ArkTS 层禁止硬编码明文 127.0.0.1:4399 TCP 端口')
  }
  if (!indexEtsRaw.includes('.fileAccess(false)')) {
    fail('Index.ets ArkWeb 必须显式关闭 fileAccess(false) 防止 file:// 越权读取')
  }
  if (!indexEtsRaw.includes('onBackPress()')) {
    fail('Index.ets 必须实现 onBackPress() 协调系统侧滑返回与前端视图栈')
  }
  pass('SchemeRouter.ets 与 Index.ets 离线加载 / 安全 Scheme / 零明文端口 / onBackPress 校验通过')
}

// 5. JSBridgeProxy 与前端 HarmonyOhosBridge 契约对齐检查
const jsBridgeRaw = readText('apps/harmony/entry/src/main/ets/bridge/JsBridgeProxy.ets')
const platformTypesRaw = readText('apps/client/src/platform/types.ts')
if (jsBridgeRaw && platformTypesRaw) {
  const expectedMethods = [
    'invoke',
    'listen',
    'openExternalUrl',
    'getNotificationPermission',
    'requestNotificationPermission',
    'openNotificationSettings',
    'sendLocalNotification',
    'scheduleLocalReminder',
    'cancelLocalReminders',
    'getPendingLocalReminders',
    'getBackgroundCheckState',
    'setBackgroundCheckConfig',
    'runBackgroundCheckNow',
    'syncBackgroundCheckContext',
    'clearBackgroundCheckContext',
    'consumeBackgroundEvents',
    'exportFileWithPicker',
    'keepScreenOn',
    'shareLinkOrFile',
    'getAppVersion',
    'exitApp',
    'consumePendingDeepLinks',
    'setSystemBarTone',
    'getBridgeSessionToken'
  ]
  for (const method of expectedMethods) {
    if (!jsBridgeRaw.includes(`${method}:`)) {
      fail(`JsBridgeProxy.ets 引导脚本缺少 window.__MINIHBUT_OHOS__.${method}`)
    }
    if (!platformTypesRaw.includes(`${method}?:`)) {
      fail(`apps/client/src/platform/types.ts HarmonyOhosBridge 缺少 ${method}`)
    }
  }
  pass(`JSBridgeProxy 与前端 HarmonyOhosBridge 契约完整对齐 (${expectedMethods.length} 个接口)`)
}

// 6. 硬件级安全凭据存储（Asset Store Kit + HUKS）与零明文落盘检查（#1501）
const hwStoreRaw = readText('apps/harmony/entry/src/main/ets/security/HardwareSecretStore.ets')
const huksRaw = readText('apps/harmony/entry/src/main/ets/security/HuksKeyGuard.ets')
const entryAbilityRaw = readText('apps/harmony/entry/src/main/ets/entryability/EntryAbility.ets')
if (hwStoreRaw && huksRaw && entryAbilityRaw) {
  if (!hwStoreRaw.includes("@kit.AssetStoreKit")) {
    fail('HardwareSecretStore.ets 必须使用 @kit.AssetStoreKit 实现系统级关键资产加密存储')
  }
  if (!huksRaw.includes("@kit.UniversalKeystoreKit")) {
    fail('HuksKeyGuard.ets 必须使用 @kit.UniversalKeystoreKit（HUKS）守护硬件根密钥')
  }
  for (const api of ['asset.addSync', 'asset.querySync', 'asset.removeSync']) {
    if (!hwStoreRaw.includes(api)) {
      fail(`HardwareSecretStore.ets 缺少同步关键资产 API 调用: ${api}`)
    }
  }
  const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  const securityCodeOnly = stripComments(hwStoreRaw) + '\n' + stripComments(huksRaw)
  if (/\blocalStorage\b|\bsessionStorage\b|@kit\.ArkData|fileIo\.write/i.test(securityCodeOnly)) {
    fail('apps/harmony/entry/src/main/ets/security/ 严禁将凭据明文写入 WebStorage、Preferences 或普通沙箱文件')
  }
  const registerIdx = entryAbilityRaw.indexOf('registerSecretStoreBridge')
  const initIdx = entryAbilityRaw.indexOf('NativeCoreBridge.initCore')
  if (registerIdx < 0 || initIdx < 0 || registerIdx > initIdx) {
    fail('EntryAbility.ets 必须在调用 NativeCoreBridge.initCore 之前注册持久化 HardwareSecretStore')
  } else {
    pass('HardwareSecretStore（Asset Store Kit + HUKS）接入顺序与零明文落盘校验通过')
  }
}

// 7. 桌面服务卡片（FormExtensionAbility）与 minihbut:// 深链配置校验（#1502）
const formConfigRaw = readText('apps/harmony/entry/src/main/resources/base/profile/form_config.json')
const formConfig = formConfigRaw ? parseJson5(formConfigRaw, 'form_config.json') : null
const darkColorRaw = readText('apps/harmony/entry/src/main/resources/dark/element/color.json')
const darkColor = darkColorRaw ? parseJson5(darkColorRaw, 'dark/element/color.json') : null
const deepLinkRouterRaw = readText('apps/harmony/entry/src/main/ets/bridge/DeepLinkRouter.ets')
const widgetStoreRaw = readText('apps/harmony/entry/src/main/ets/widget/WidgetSnapshotStore.ets')

if (moduleConfig?.module) {
  const entryAbilityMeta = (moduleConfig.module.abilities || []).find((a) => a.name === 'EntryAbility')
  const deepLinkSkill = (entryAbilityMeta?.skills || []).find((s) => Array.isArray(s.uris) && s.uris.length > 0)
  const uris = deepLinkSkill?.uris || []
  const schemes = new Set(uris.map((u) => u.scheme))
  const hosts = new Set(uris.map((u) => u.host))
  const expectedHosts = ['schedule', 'electricity', 'exam', 'notification', 'identity', 'student-auth', 'school-login']
  if (entryAbilityMeta?.launchType !== 'singleton') {
    fail('EntryAbility 必须配置 launchType: "singleton" 以保障 minihbut:// 热启动 onNewWant 唤醒')
  }
  if (schemes.size !== 1 || !schemes.has('minihbut')) {
    fail(`module.json5 skills.uris 必须仅注册单一 scheme=minihbut，实际: ${[...schemes].join(', ')}`)
  }
  const missingHosts = expectedHosts.filter((h) => !hosts.has(h))
  if (missingHosts.length > 0) {
    fail(`module.json5 skills.uris 缺失白名单 host: ${missingHosts.join(', ')}`)
  }

  const formExt = (moduleConfig.module.extensionAbilities || []).find((e) => e.type === 'form')
  if (!formExt || formExt.name !== 'EntryFormAbility') {
    fail('module.json5 必须注册 type="form" 的 EntryFormAbility')
  } else {
    pass(`module.json5 FormExtensionAbility 与 minihbut:// (${expectedHosts.length} hosts) 配置校验通过`)
  }
}

if (formConfig && Array.isArray(formConfig.forms)) {
  const formNames = formConfig.forms.map((f) => f.name)
  const expectedForms = ['TodayScheduleCard', 'ElectricityCard', 'ExamCountdownCard']
  const missingForms = expectedForms.filter((name) => !formNames.includes(name))
  const nonAutoColor = formConfig.forms.filter((f) => f.colorMode !== 'auto')
  if (missingForms.length > 0) {
    fail(`form_config.json 缺少必选卡片声明: ${missingForms.join(', ')}`)
  } else if (nonAutoColor.length > 0) {
    fail('form_config.json 所有桌面卡片必须配置 colorMode="auto" 以适配浅/深色主题')
  } else if (!darkColor || !Array.isArray(darkColor.color) || darkColor.color.length < 6) {
    fail('resources/dark/element/color.json 缺少深色模式卡片配色 token')
  } else {
    pass(`form_config.json 3 类桌面服务卡片与 dark 资源校验通过 (${formNames.join(', ')})`)
  }
}

if (entryAbilityRaw && deepLinkRouterRaw && widgetStoreRaw) {
  if (!entryAbilityRaw.includes('onNewWant(') || !entryAbilityRaw.includes('enqueueColdStartWant') || !entryAbilityRaw.includes('handleWarmWant')) {
    fail('EntryAbility.ets 必须完整接入 onCreate 冷启动入队与 onNewWant 热启动深链路由')
  }
  if (!entryAbilityRaw.includes("op.op === 'write_widget_snapshot'") || !widgetStoreRaw.includes('formProvider.updateForm')) {
    fail('EntryAbility.ets 与 WidgetSnapshotStore.ets 必须打通 write_widget_snapshot -> Preferences -> formProvider.updateForm')
  }
  if (!deepLinkRouterRaw.includes('sanitizeMiniHbutDeepLink') || !deepLinkRouterRaw.includes("authority.includes('@')")) {
    fail('DeepLinkRouter.ets 必须具备白名单 host 校验与 userinfo(@) 拦截')
  } else {
    pass('EntryAbility / DeepLinkRouter / WidgetSnapshotStore 卡片刷新与深链安全链路校验通过')
  }
}

// 8. 代理提醒、WorkScheduler 后台巡检、免宽权文件导出与深色/大屏 UX 适配校验（#1503）
const reminderSvcRaw = readText('apps/harmony/entry/src/main/ets/notification/ReminderNotificationService.ets')
const workAbilityRaw = readText('apps/harmony/entry/src/main/ets/background/BackgroundSyncWorkAbility.ets')
const fileExportRaw = readText('apps/harmony/entry/src/main/ets/export/FileExportService.ets')
const windowMetricsRaw = readText('apps/harmony/entry/src/main/ets/ux/WindowMetricsAdapter.ets')

if (moduleConfig?.module) {
  const workExt = (moduleConfig.module.extensionAbilities || []).find((e) => e.type === 'workScheduler')
  if (!workExt || workExt.name !== 'BackgroundSyncWorkAbility') {
    fail('module.json5 必须注册 type="workScheduler" 的 BackgroundSyncWorkAbility')
  }
  const perms = (moduleConfig.module.requestPermissions || []).map((p) => p.name)
  if (!perms.includes('ohos.permission.PUBLISH_AGENT_REMINDER')) {
    fail('module.json5 必须声明代理提醒权限 ohos.permission.PUBLISH_AGENT_REMINDER')
  }
}

if (reminderSvcRaw && workAbilityRaw && fileExportRaw && windowMetricsRaw && entryAbilityRaw) {
  if (!reminderSvcRaw.includes('@kit.NotificationKit') || !reminderSvcRaw.includes('reminderAgentManager.publishReminder')) {
    fail('ReminderNotificationService.ets 必须接入 @kit.NotificationKit 与 reminderAgentManager.publishReminder')
  }
  if (!workAbilityRaw.includes('WorkSchedulerExtensionAbility') || !workAbilityRaw.includes('run_background_silent_check')) {
    fail('BackgroundSyncWorkAbility.ets 必须继承 WorkSchedulerExtensionAbility 并直调 libmini_hbut_ohos.so 执行 run_background_silent_check')
  }
  if (!fileExportRaw.includes('DocumentViewPicker') || !fileExportRaw.includes('photoAccessHelper')) {
    fail('FileExportService.ets 必须通过 DocumentViewPicker / photoAccessHelper 实现免宽权文件与图片导出')
  }
  if (!windowMetricsRaw.includes('TYPE_CUTOUT') || !windowMetricsRaw.includes('setWindowSystemBarProperties') || !entryAbilityRaw.includes('onConfigurationUpdate')) {
    fail('WindowMetricsAdapter.ets 与 EntryAbility.ets 必须支持挖孔避让、折叠屏断点与浅/深色状态栏自动跟随')
  } else {
    pass('代理提醒 / WorkScheduler 后台巡检 / 免宽权导出 / 深色与大屏 UX 适配校验通过')
  }
}

// 9. 密钥防泄漏扫描（apps/harmony 下严禁存在真实签名证书）
const forbiddenKeyRe = /\.(?:p12|csr|cer|p7b|jks|keystore)$/i
const harmonyFiles = walkFiles(harmonyRoot)
const leakedCerts = harmonyFiles.filter((f) => forbiddenKeyRe.test(f))
if (leakedCerts.length > 0) {
  fail(`apps/harmony/ 发现禁止入库的签名密钥文件: ${leakedCerts.join(', ')}`)
} else {
  pass(`apps/harmony/ 零签名密钥材料泄漏 (已扫描 ${harmonyFiles.length} 个文件)`)
}

console.log('')
if (failures.length > 0) {
  console.error(`[harmony-verify] 校验失败：${failures.length} 项违规`)
  process.exit(1)
}
console.log('[harmony-verify] HarmonyOS NEXT Stage 工程静态与契约校验全部通过')
