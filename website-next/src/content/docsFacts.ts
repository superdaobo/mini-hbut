/**
 * Mini-HBUT 官网文档中心单一事实字典（Single Source of Truth）。
 *
 * 设计目的：
 * 1. 统一收敛客户端版本号、工具链基线、本地端口、权威域名、五端构建产物与模块规模常量；
 * 2. 避免 30 篇文档视图各自硬编码导致版本升级或架构演进后出现前后矛盾；
 * 3. 供自动化文档契约门禁（check-docs-contracts.mjs）直接读取校验。
 */

/** 产品与正式版发布基线（对齐 origin/main v1.5.0） */
export const PRODUCT_FACTS = {
  name: 'Mini-HBUT',
  bundleId: 'com.hbut.mini',
  version: '1.5.0',
  versionTag: 'v1.5.0',
  previousVersionTag: 'v1.4.15',
  releaseDate: '2026-12-16',
  license: 'GPL-3.0-or-later',
  appStoreId: '6787857278',
  deepLinkScheme: 'minihbut://',
  schoolLoginDeepLink: 'minihbut://school-login',
  appCenterWindowUa: 'MiniHBUT-AppCenter/1.0',
  demoReviewerAccount: 'reviewer',
} as const;

/** 开发工具链与核心框架版本基线（对齐 .nvmrc、package.json 与 Cargo.toml） */
export const TOOLCHAIN_FACTS = {
  nodeMajor: '22',
  nodeRequirement: 'Node.js 22+（见根目录 .nvmrc）',
  rustToolchain: 'Rust stable（Edition 2021）',
  tauriVersion: '2.11',
  vueVersion: '3.5',
  piniaVersion: '4.0',
  viteVersion: '6.4',
  tailwindVersion: '4.3',
  uiPrimitives: 'Reka UI 2.10',
  nextVersion: '15.5',
  reactVersion: '19.2',
  sqliteCrate: 'rusqlite 0.41（bundled + backup + serialize）',
} as const;

/** 本地开发端口与运行时回环端口契约 */
export const PORT_FACTS = {
  /** 客户端 Vite 默认开发端口（避开 Windows Hyper-V 1408-1507 保留段） */
  clientViteDev: 5173,
  clientViteEnvVar: 'TAURI_DEV_VITE_PORT',
  /** 正式官网 website-next 本地预览端口 */
  websiteNextDev: 3001,
  /** 官网 dev:live 真机热更新联调客户端端口 */
  liveDemoViteDev: 1421,
  /** 全平台默认启用的本地业务 HTTP Bridge（仅绑定 Loopback） */
  httpBridgeHost: '127.0.0.1',
  httpBridgePort: 4399,
  httpBridgeOrigin: 'http://127.0.0.1:4399',
  httpBridgePortEnvVar: 'HBUT_HTTP_BRIDGE_PORT',
  httpBridgeEnableEnvVar: 'HBUT_HTTP_BRIDGE_ENABLED',
  /** 动态模块独立静态内容服务端口（与 4399 跨源隔离） */
  moduleContentPort: 4398,
  moduleContentOrigin: 'http://127.0.0.1:4398',
  moduleContentPortEnvVar: 'HBUT_MODULE_CONTENT_PORT',
} as const;

/** 线上权威站点、云端容灾组与统一身份认证域名契约 */
export const ENDPOINT_FACTS = {
  officialSite: 'https://hbut.6661111.xyz',
  githubPagesSite: 'https://superdaobo.github.io/mini-hbut',
  githubRepo: 'https://github.com/superdaobo/mini-hbut',
  /** backend.groups 主备两域原子故障转移组 */
  primaryBackend: 'https://mini.hbut.site',
  fallbackBackend: 'https://mini-hbut-ocr-service.hf.space',
  failoverCooldownSeconds: 300,
  /** Casdoor 4.20 统一学生身份权威 OIDC Issuer */
  casdoorIssuer: 'https://sso.hbut.site',
  casdoorDiscovery: 'https://sso.hbut.site/.well-known/openid-configuration',
  /** 应用中心公开只读目录接口 */
  appCatalogEndpoint: 'https://mini.hbut.site/school/apps/catalog',
  /** 客户端运行时远程静态宿舍数据清单（三级回退首站） */
  dormitoryManifestUrl: 'https://hbut.6661111.xyz/app-resources/dormitory/manifest.json',
  /** 动态模块与多源更新清单根地址 */
  modulesBaseUrl: 'https://hbut.6661111.xyz/modules',
  releasesLatestManifest: 'https://hbut.6661111.xyz/releases/latest.json',
} as const;

/** 五大平台发布构建矩阵与编译裁剪边界 */
export type PlatformArtifactFact = {
  platform: string;
  arch: string;
  runtime: string;
  artifacts: readonly string[];
  cargoFeatures: string;
  notes: string;
};

export const PLATFORM_ARTIFACTS: readonly PlatformArtifactFact[] = [
  {
    platform: 'Windows',
    arch: 'x64',
    runtime: 'Tauri v2 Desktop (WebView2)',
    artifacts: ['Mini-HBUT_<ver>_x64-setup.exe', 'Mini-HBUT_<ver>_x64_zh-CN.msi'],
    cargoFeatures: 'custom-protocol, mobile-full, bridge',
    notes: 'NSIS 与 WiX 双安装器，支持单实例深链转发与开机自启。',
  },
  {
    platform: 'macOS',
    arch: 'Universal (Apple Silicon + Intel)',
    runtime: 'Tauri v2 Desktop (WKWebView)',
    artifacts: ['Mini-HBUT_<ver>_universal.dmg'],
    cargoFeatures: 'custom-protocol, mobile-full, bridge',
    notes: '通用二进制 DMG 镜像，凭据接入 macOS Keychain。',
  },
  {
    platform: 'Linux',
    arch: 'x86_64 (amd64)',
    runtime: 'Tauri v2 Desktop (WebKitGTK 4.1)',
    artifacts: ['Mini-HBUT_<ver>_amd64.AppImage'],
    cargoFeatures: 'custom-protocol, mobile-full, bridge',
    notes: '仅构建便携式 .AppImage（不产出 .deb），凭据接入 Secret Service (GNOME Keyring / KWallet)。',
  },
  {
    platform: 'Android',
    arch: 'arm64 (aarch64)',
    runtime: 'Tauri v2 Mobile',
    artifacts: ['Mini-HBUT_<ver>_arm64.apk'],
    cargoFeatures: 'custom-protocol, mobile-slim, bridge',
    notes: '注入 VITE_EXCLUDE_HIDDEN_VIEWS=1 裁剪隐藏页，集成 AndroidKeyStore、WorkManager 后台与原生桌面小组件。',
  },
  {
    platform: 'iOS',
    arch: 'arm64 (iOS 15.0+)',
    runtime: 'Tauri v2 Mobile',
    artifacts: ['Apple App Store (ID 6787857278)', 'TestFlight 官方公测', 'Mini-HBUT_<ver>_iOS.ipa (自签备选)'],
    cargoFeatures: 'custom-protocol, mobile-slim, bridge',
    notes: 'App Store / TestFlight 渠道注入 VITE_APP_STORE_BUILD=1 合规门禁，真实教务登录后按角色恢复全功能。',
  },
] as const;

/** 客户端导航、视觉系统与视图注册规模常量 */
export const CLIENT_SCALE_FACTS = {
  mainTabs: ['首页', '课表', '通知', '我的'] as const,
  themes: ['经典', '液态玻璃'] as const,
  homeLayouts: ['简约', '此刻', '单手'] as const,
  supportedLanguages: ['简体中文', 'English', '日本語'] as const,
  studentCategories: [
    { name: '教务服务', count: 12 },
    { name: '学习通', count: 5 },
    { name: '一码通', count: 5 },
    { name: '校园资源', count: 6 },
  ] as const,
  studentDashboardModuleCount: 28,
  totalRegisteredViews: 71,
  studentAndCommonViews: 53,
  teacherReadonlyViews: 18,
  signedMiniGamesCount: 12,
  tauriCommandsCount: '210+',
  httpBridgeRouteModules: 12,
  offlineSnapshotTablesAdded: 7,
  rustWorkspaceMembers: [
    'crates/hbut-domain',
    'crates/hbut-android-runtime',
    'plugins/tauri-plugin-hbut-background',
  ] as const,
} as const;

/** 各操作系统敏感凭据存储实现真相表 */
export const CREDENTIAL_STORE_FACTS = [
  {
    os: 'Windows',
    backend: 'Windows Credential Manager（keyring windows-native）',
    detail: '支持 >2560B 超长凭据自动分片读写；SQLite user_sessions.encrypted_password 仅存 "__keyring__" 哨兵。',
  },
  {
    os: 'macOS / iOS',
    backend: 'Apple Keychain（keyring apple-native）',
    detail: '依托系统钥匙串硬件隔离保护教务密码、主密钥信封与 Ed25519 设备身份私钥。',
  },
  {
    os: 'Linux',
    backend: 'Secret Service D-Bus（keyring sync-secret-service）',
    detail: '对接 GNOME Keyring 或 KDE KWallet 持久化密钥环（不采用重启即失效的 keyutils 会话环）。',
  },
  {
    os: 'Android',
    backend: 'AndroidKeyStore（crates/hbut-android-runtime）',
    detail: 'v1.5.0 起在宿主启动前注册原生 AndroidKeyStore 后端，脱离 UI 线程持久化并支持原子会话恢复。',
  },
] as const;
