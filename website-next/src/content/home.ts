/**
 * 首页全部文案、Lusion 编辑结构与真实软件模块映射（唯一来源）。
 */
import type { LiveAppViewId } from '@/lib/liveApp';
import { PRODUCT_FACTS } from './docsFacts';

export const SITE_URL = 'https://hbut.6661111.xyz';
export const GITHUB_URL = 'https://github.com/superdaobo/mini-hbut';
export const BACKUP_SITE_URL = 'https://superdaobo.github.io/mini-hbut/';
export const ICP_TEXT = '萌ICP备20266111号';
export const ICP_URL = 'https://icp.gov.moe/?keyword=20266111';
export const LICENSE_URL = 'https://www.gnu.org/licenses/gpl-3.0.html';
export const CURRENT_VERSION = PRODUCT_FACTS.versionTag;

/* ---------- App Store ---------- */
export const APP_STORE_APP_ID = '6787857278';
export const APP_STORE_PAGE_PATH = `cn/app/mini-hbut/id${APP_STORE_APP_ID}`;
export const APP_STORE_LINKS = {
  itmsApps: `itms-apps://apps.apple.com/${APP_STORE_PAGE_PATH}`,
  https: `https://apps.apple.com/${APP_STORE_PAGE_PATH}`,
  testFlight: `itms-beta://beta.itunes.apple.com/v1/app/${APP_STORE_APP_ID}`,
} as const;

/** iOS/iPadOS 优先 itms-apps 深链，其它环境用网页 */
export function resolveAppStoreOpenUrl(userAgent?: string | null): string {
  const ua = String(userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : ''));
  const isAppleMobile = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && /Mobile/i.test(ua));
  return isAppleMobile ? APP_STORE_LINKS.itmsApps : APP_STORE_LINKS.https;
}

/* ---------- 导航 ---------- */
export const NAV_LINKS = [
  { label: '首页', href: '/' },
  { label: '真机演示', href: '/#live-app' },
  { label: '核心功能', href: '/#features' },
  { label: '下载安装', href: '/#download' },
  { label: '文档中心', href: '/docs' },
  { label: '版本记录', href: '/releases' },
] as const;

/* ---------- Hero 顶部陈述 + 5 版候选主标题 ---------- */
export type Headline = { title: [string, string]; sub: string; statement: string; note: string };

export const HERO_HEADLINES: Headline[] = [
  {
    title: ['你的校园，', '一屏装下。'],
    statement: '专为湖北工业大学打造的开源校园客户端，将课表、成绩、考试与日常校园生活服务，全部收进同一套离线可用的本地原生体验。',
    sub: '所有请求由你的设备直接发往教务系统，数据只留在本地。全平台免费开源，现在就可以在网页里直接上手操作真实软件。',
    note: 'Lusion 建筑感开篇陈述 + 与真机演示直接呼应（默认）',
  },
  {
    title: ['上课、查分、交电费，', '不用再开五个网页。'],
    statement: '把湖工大分散在各个系统里的教务与生活服务，收进一个开源、免费、全平台的本地客户端。',
    sub: '支持 Windows、macOS、Linux、Android 与 iOS，本地缓存离线可用。',
    note: '讲痛点，最口语化',
  },
  {
    title: ['成绩一出，', '你先知道。'],
    statement: '后台安静检查新成绩、调课变动、考试倒计时与宿舍电量，有变化才推送提醒。',
    sub: '其余时间不打扰，所有数据仅保存在你的设备本地。',
    note: '用一个具体功能做钩子',
  },
  {
    title: ['湖工大的一天，', '从这里打开。'],
    statement: '早八在哪间教室、这周还剩几场考试、宿舍还有多少电，打开就能一眼看清。',
    sub: '基于 Tauri 2 + Vue 3 + Rust 构建，快而克制。',
    note: '场景感强，偏温和',
  },
  {
    title: ['写给湖工人的', '校园客户端。'],
    statement: '由在校学生开发并长期开源维护，不经过第三方服务器中转，不收集你的任何教务数据。',
    sub: 'GPL-3.0 协议全部开源，欢迎在下方真机窗口直接体验。',
    note: '强调独立开发者身份与信任感',
  },
];

export const HERO_HEADLINE_INDEX = 0;
export const HERO = HERO_HEADLINES[HERO_HEADLINE_INDEX];

export const HERO_META = ['Windows', 'macOS', 'Linux', 'Android', 'iOS'] as const;
export const HERO_BADGES = ['开源', '免费', '数据本地存储'] as const;

/* ---------- 1:1 实时软件页面切换入口（对应 apps/client 真实路由） ---------- */
export type LiveAppModule = {
  id: LiveAppViewId;
  label: string;
  en: string;
  desc: string;
};

export const LIVE_APP_MODULES: LiveAppModule[] = [
  { id: 'home', label: '首页仪表盘', en: 'DASHBOARD', desc: '今日课表、快捷服务、校园通知与天气一屏汇合。' },
  { id: 'schedule', label: '周视图课表', en: 'SCHEDULE', desc: '自动同步教务系统，支持周次切换、自定义加课与冲突提示。' },
  { id: 'grades', label: '成绩与绩点', en: 'GRADES', desc: '学期成绩、GPA 与排名本地缓存，教务维护时照样可查。' },
  { id: 'exams', label: '考试安排', en: 'EXAMS', desc: '时间、教学楼、座位号与剩余天数倒计时。' },
  { id: 'electricity', label: '宿舍电费', en: 'ELECTRICITY', desc: '实时余额、近七天用电趋势与低电量提醒。' },
  { id: 'classroom', label: '空教室速查', en: 'CLASSROOM', desc: '按教学楼与节次快速筛选当前可用自习教室。' },
  { id: 'notifications', label: '通知中心', en: 'INBOX', desc: '教务、图书馆、后勤与成绩变动统一汇聚。' },
  { id: 'campus_code', label: '校园码', en: 'CAMPUS CODE', desc: '一码通二维码与快捷出行工具随时调用。' },
];

export const LIVE_APP_INTRO = {
  giantLines: ['真实软件，', '现在就玩。'] as const,
  lead: '这不是静态截图，也不是假模型。下方直接运行着与客户端同源的 Vue 3 真实代码——点击任意模块或直接在机内滑动体验，开发时修改 apps/client 源码还能毫秒级实时同步。',
  ctaLabel: '立即下载客户端',
  marqueeText: 'LIVE INTERACTIVE APP • 1:1 真实客户端同源运行 • CLICK & EXPLORE • ',
};

/* ---------- Section 3: Lusion 2-Column Featured Modules (点击直达真机模块) ---------- */
export type FeaturedWorkItem = {
  id: string;
  index: string;
  tags: string;
  title: string;
  desc: string;
  items: string[];
  targetView: LiveAppViewId;
  accent: 'blue' | 'obsidian' | 'cobalt' | 'slate';
  metric: { value: string; label: string };
};

export const FEATURE_INTRO = {
  eyebrow: 'FEATURED MODULES',
  title: '核心模块',
  disclaimer: '师生双角色覆盖 30+ 校园高频场景。点击任意卡片，立即在上方 1:1 真实客户端中打开对应页面。',
};

export const FEATURED_WORK: FeaturedWorkItem[] = [
  {
    id: 'study',
    index: '01',
    tags: 'ACADEMIC • GPA • RANKING • TRAINING PLAN',
    title: '成绩、绩点与培养方案',
    desc: '新成绩自动检测推送，GPA、专业排名与培养方案进度全部缓存在本地，教务维护期间照常查看。',
    items: ['成绩查询', '班级与专业排名', '培养方案', '学业进度'],
    targetView: 'grades',
    accent: 'blue',
    metric: { value: 'GPA', label: '本地缓存 · 新成绩推送' },
  },
  {
    id: 'schedule',
    index: '02',
    tags: 'SCHEDULE • CUSTOM COURSE • CLASSROOM',
    title: '周视图课表与空教室',
    desc: '整周课程一屏清晰呈现，支持自定义加课、调课提醒、ICS 导出，以及按教学楼筛选空教室。',
    items: ['周视图课表', '自定义课程', '全校课表', '空教室查询'],
    targetView: 'schedule',
    accent: 'obsidian',
    metric: { value: '1–20周', label: '冲突标红 · 离线可用' },
  },
  {
    id: 'life',
    index: '03',
    tags: 'ELECTRICITY • CAMPUS CODE • MAP • LIBRARY',
    title: '电费、一码通与校园生活',
    desc: '宿舍电费实时余额与低电阈值提醒，整合一卡通消费流水、校园码、校园导览地图与图书馆检索。',
    items: ['宿舍电费', '一卡通流水', '校园码', '校园地图', '图书查询'],
    targetView: 'electricity',
    accent: 'cobalt',
    metric: { value: '24/7', label: '低电量去重提醒' },
  },
  {
    id: 'notify',
    index: '04',
    tags: 'EXAMS • ALERTS • BACKGROUND SYNC',
    title: '考试倒计时与静默提醒',
    desc: '后台定时检查课表、成绩、考试和电费变动，只在真正有更新时推送，同一事件绝不重复打扰。',
    items: ['考试安排', '新成绩推送', '调课提醒', '低电提醒'],
    targetView: 'exams',
    accent: 'slate',
    metric: { value: '0 骚扰', label: '签名去重 · 按需唤醒' },
  },
  {
    id: 'resources',
    index: '05',
    tags: 'CHAOXING • AI ASSISTANT • PLAYGROUND',
    title: '学习通、AI 助手与游乐场',
    desc: '集成学习通课程中心与双轨图书馆预约，支持多模型流式 AI 助手、应用中心与 12 款签名湖工小游戏。',
    items: ['学习通与预约', 'AI 校园助手', '应用中心', '湖工游乐场'],
    targetView: 'notifications',
    accent: 'obsidian',
    metric: { value: '30+', label: '师生模块与签名扩展' },
  },
  {
    id: 'privacy',
    index: '06',
    tags: 'LOCAL-FIRST • RUST • E2E SYNC • OIDC',
    title: '本地直连与端到端加密',
    desc: '网络请求直接由你的设备发起，教务密码永不上云；支持端到端加密云同步与标准 OIDC 授权平台。',
    items: ['本地存储', '端到端加密同步', '数据导出', 'OIDC 身份平台'],
    targetView: 'settings',
    accent: 'blue',
    metric: { value: 'GPL-3.0', label: '全代码公开可审计' },
  },
];

/** 三条客观事实 */
export const FACTS = [
  { value: '30+', label: '覆盖师生高频场景的原生校园模块' },
  { value: '5', label: '大平台统一 Tauri v2 原生架构（Win / Mac / Linux / Android / iOS）' },
  { value: '100%', label: 'GPL-3.0 开源 · 请求本地直连教务' },
] as const;

/* ---------- 下载区（Lusion 纯黑 #000000 沉浸章节） ---------- */
export const DOWNLOAD_INTRO = {
  eyebrow: 'DOWNLOAD',
  title: '全平台原生获取',
  sub: 'iOS 通过 App Store 正式安装，桌面与 Android 直接下载最新安装包。版本信息多源实时比对，自动选择最快线路。',
};

/* ---------- 关于区（回归纯白 #ffffff 画廊） ---------- */
export const ABOUT_INTRO = {
  eyebrow: 'ABOUT THE PROJECT',
  title: '一个学生的课余项目',
};

export const ABOUT_STORY: string[] = [
  '这是一个由电院学生开发的项目，前端 Vue、后端 Rust，基于 Tauri 2 构建。最初是想在「Mini湖工」服务不可用的时候，有个临时替代。',
  '第一版用 Python 写后端，靠 Playwright 爬教务系统，部署在服务器上。原理和「Mini湖工」差不多，也遇到了一样的问题：所有请求都来自同一个服务器 IP，最后被学校系统封禁了。',
  '后来做了两件事：把 Playwright 换成直接发起网络请求，速度快了很多；再借助 AI 把 Python 代码改写成 Rust，整个项目搬到 Tauri 上，做成了本地应用。现在请求从你自己的设备发出，数据也只存在本地，隐私和封禁的问题一起解决了。服务器只保留了验证码识别。',
  '项目已经上架 App Store，官网和文档持续更新，还开放了基于 OIDC 的身份平台：第三方网站和应用可以通过标准的 Authorization Code + PKCE 流程接入，授权确认始终在 Mini-HBUT App 里完成。项目仍在维护，欢迎使用和反馈。',
];

export const TECH_STACK = [
  { name: 'Tauri v2', desc: '五端统一原生底座（桌面 + iOS / Android）' },
  { name: 'Rust', desc: '原生后端与本地直连内核' },
  { name: 'Vue 3.5', desc: '液态玻璃与 1:1 客户端界面' },
  { name: 'SQLite & Keyring', desc: '离线缓存与系统密钥环保护' },
] as const;

/** 参与开发的 AI（按作者要求保留） */
export const AI_CONTRIBUTORS = [
  { role: '框架', model: 'Claude Opus 4.5 thinking' },
  { role: 'Bug 修复', model: 'GPT-5.2-Codex' },
  { role: '前端', model: 'Gemini 3.0 Pro' },
  { role: '后续开发', model: 'GPT-5.3-Codex' },
] as const;

/* ---------- 页脚 ---------- */
export const FOOTER = {
  tagline: '湖北工业大学校园信息客户端。开源、免费、数据本地存储。',
  license: '开源协议遵循 GPL v3，使用、修改与再分发请保留相应版权与开源义务。',
  author: 'superdaobo',
  columns: [
    {
      title: '产品',
      links: [
        { label: '真机演示', href: '/#live-app' },
        { label: '核心模块', href: '/#features' },
        { label: '下载安装', href: '/#download' },
        { label: '版本记录', href: '/releases' },
      ],
    },
    {
      title: '资源',
      links: [
        { label: '文档中心', href: '/docs' },
        { label: '站内搜索', href: '/search' },
        { label: 'GitHub', href: GITHUB_URL },
        { label: '隐私政策', href: '/privacy' },
      ],
    },
  ],
} as const;

/* ---------- Igloo Inc 1:1 空间 HUD 与 3D 拆解手机结构层数据 ---------- */
export const IGLOO_HUD = {
  brand: 'MINI-HBUT',
  copyright: '// Copyright © 2026',
  sublines: ['Mini-HBUT Campus Client.', 'Local-First · GPL-3.0.'] as const,
  manifestoTag: '////// Manifesto',
  manifestoBody:
    '为湖北工业大学师生构建开源、本地直连的五端原生客户端，将课表、成绩、电费与 30+ 校园服务收进同一套架构。',
  scrollHint: ['Scroll down to', 'explore.'] as const,
  heroCoordinates: [
    { id: '01', label: 'CORE // RUST', view: 'home' as LiveAppViewId, x: '37%', y: '34%' },
    { id: '14', label: 'SCHEDULE', view: 'schedule' as LiveAppViewId, x: '61%', y: '30%' },
    { id: '22', label: 'GRADES · GPA', view: 'grades' as LiveAppViewId, x: '34%', y: '58%' },
    { id: '68', label: 'CAMPUS LIFE', view: 'electricity' as LiveAppViewId, x: '62%', y: '62%' },
  ] as const,
};

export type IglooStructureItem = {
  code: string;
  index: string;
  en: string;
  title: string;
  summary: string;
  detailParagraphs: [string, string];
  telemetry: [string, string];
  blurredWords: [string, string, string];
  specs: string[];
  targetView: LiveAppViewId;
  side: 'left' | 'right';
};

export const IGLOO_STRUCTURES: IglooStructureItem[] = [
  {
    code: 'LAYER_01',
    index: '01',
    en: 'DASHBOARD & SCHEDULE',
    title: '三态首页与时间画布课表',
    summary: '支持经典与液态玻璃双主题、「简约 / 此刻 / 单手」三种首页布局，课表融合个人日程、考试叠加与 AI 导课。',
    detailParagraphs: [
      '打开首页即可通过本地直答搜索或三套布局快速掌握今日课程、本周空档与校园通知，教师身份更支持「我的 / 班级 / 教室」三档课表应用内网格切换。',
      '时间画布课表支持个人日程（Event）、期末考试红卡同轴叠加、AI 截图结构化导课与 ICS 日历导出，教务维护或断网期间依然离线秒开。',
    ],
    telemetry: ['SYNC // LOCAL SQLITE', 'DEPTH -12.4m'],
    blurredWords: ['TIME CANVAS', 'LIQUID GLASS // 01', 'OFFLINE CACHE'],
    specs: ['液态玻璃 / 三种首页布局', '时间画布与 AI 课表导入', '师生三档课表 / ICS 导出', '空教室与学习时段规划'],
    targetView: 'schedule',
    side: 'right',
  },
  {
    code: 'LAYER_02',
    index: '02',
    en: 'GRADES, GPA & EXAMS',
    title: '成绩、给分记录与考试倒计时',
    summary: '多学期成绩查询、GPA 排名、教师/科目双模式给分分布、学生评教进度与考场倒计时，均在设备本地统计。',
    detailParagraphs: [
      '支持按学期筛选成绩单、查看单科绩点与专业排名，独立「给分记录」支持按教师或科目检索历年分布，新成绩发布第一时间静默提醒。',
      '考试模块自动整理日期、教学楼、教室与座位号并生成倒计时小组件，配合培养方案与学业完成度树形拆解，学业进度一目了然。',
    ],
    telemetry: ['GPA // HBUT-DOMAIN', 'DEPTH -28.8m'],
    blurredWords: ['ACADEMIC RECORDS', 'GRADE DIST // 02', 'EXAM COUNTDOWN'],
    specs: ['新成绩静默去重推送', '教师 / 科目双模给分记录', 'GPA 排名与培养方案', '考试时间轴与桌面小组件'],
    targetView: 'grades',
    side: 'left',
  },
  {
    code: 'LAYER_03',
    index: '03',
    en: 'CAMPUS LIFE & TAURI V2 CORE',
    title: '双计费电费、校园生态与五端内核',
    summary: '照明/空调双计费电费、双轨图书馆预约、校园导览、湖工游乐场与应用中心，底层由 Tauri v2 + Rust 全五端驱动。',
    detailParagraphs: [
      '自动合并同层照明与空调双电表余额及月度趋势，整合一码通、图书馆座位/研讨室预约、腾讯地图导览、小塔出行与 12 款签名湖工小游戏。',
      'Tauri v2 + Rust 统一驱动桌面与 iOS / Android，敏感凭据存入系统原生 Keyring / Keystore，并接入 Casdoor OIDC 统一身份与应用中心受控容器。',
    ],
    telemetry: ['TAURI V2 // KEYRING', 'DEPTH -46.2m'],
    blurredWords: ['LOCAL-FIRST RUST', 'CAMPUS LIFE // 03', 'CASDOOR OIDC'],
    specs: ['照明 / 空调双计费电费', '图书馆预约 / 导览 / 出行', '系统级 Keyring 凭据隔离', '应用中心与 Casdoor OIDC'],
    targetView: 'electricity',
    side: 'right',
  },
];
