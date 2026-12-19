/**
 * 全站静态搜索索引（100% 覆盖首页、下载版本页、隐私政策及全部 30 个 /docs/** 文档路由，共 33 条目标页）。
 * 与 docsNav.ts 及 Overview.tsx 保持严格路由对齐，受 check-docs-contracts.mjs 自动化门禁守护。
 */
import { PRODUCT_FACTS } from '@/content/docsFacts';

export type SearchItem = {
  title: string;
  description: string;
  url: string;
  keywords: string[];
};

export const SEARCH_INDEX: SearchItem[] = [
  {
    title: '官方首页与真机演示',
    description: `体验 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）首屏 1:1 真实客户端交互演示与五平台下载入口。`,
    url: '/',
    keywords: ['首页', '官网', '真机演示', 'app-demo', '下载', 'Mini-HBUT', PRODUCT_FACTS.versionTag],
  },
  {
    title: '历史版本与多源下载',
    description: '获取 Windows、macOS、Linux (.AppImage)、Android (.apk) 与 iOS (App Store / TestFlight) 全部正式版本。',
    url: '/releases',
    keywords: ['下载', 'release', '安装包', '历史版本', '更新日志', 'App Store', 'TestFlight', 'AppImage', 'APK', 'DMG'],
  },
  {
    title: '隐私政策',
    description: '面向全体师生的隐私保护声明：系统原生 Keyring / AndroidKeyStore 密码隔离、Casdoor 最小化授权与腾讯地图说明。',
    url: '/privacy',
    keywords: ['隐私政策', 'Privacy', '合规', 'Keyring', 'AndroidKeyStore', '腾讯地图', '密码安全', '数据清理'],
  },

  // ── 开始与用户文档（10 篇） ──
  {
    title: '文档中心总览',
    description: `全站 30 篇用户与开发者文档导航地图及 ${PRODUCT_FACTS.versionTag} 十项最新里程碑一览。`,
    url: '/docs',
    keywords: ['文档', '总览', '目录', '帮助中心', '里程碑', PRODUCT_FACTS.versionTag],
  },
  {
    title: '快速开始',
    description: '3 分钟完成五端下载安装（首选 App Store 6787857278 / TestFlight）、9/10 位学号与教师工号登录及四大主 Tab 上手。',
    url: '/docs/quick-start',
    keywords: ['快速开始', '安装', '登录', 'App Store', '6787857278', 'TestFlight', '研究生', '9位学号', '10位学号', 'AppImage'],
  },
  {
    title: '用户手册',
    description: '可逆经典/液态玻璃双主题、简约/此刻/单手三套首页布局、本地课表直答搜索、时间画布与 AI 截图导课完整操作手册。',
    url: '/docs/user-guide',
    keywords: ['用户手册', '液态玻璃', 'Liquid Glass', '简约', '此刻', 'Glance', '单手', 'Pocket', '时间画布', '个人日程', 'AI 课表', 'AI 导入', 'Ctrl+K'],
  },
  {
    title: '教务服务全量指南',
    description: '成绩与 GPA、教师/科目双模给分记录、空教室与学习时段规划、考试倒计时、绩点排名、选课中心、学生评教、学籍、校邮与智慧迎新。',
    url: '/docs/academic',
    keywords: ['教务服务', '成绩', 'GPA', '给分', '给分记录', '空教室', '学习时段', '考试', '绩点排名', '选课', '全校课表', '培养方案', '学业情况', '学生评教', '校内信箱', '学籍', '智慧迎新'],
  },
  {
    title: '教师端全量指南',
    description: '教职工工号融合门户登录、readonly.rs 100% 严格只读安全白名单、课表 Tab 我的/班级/教室三档内嵌网格与 18 个专属教学视图。',
    url: '/docs/teacher-guide',
    keywords: ['教师', '教师端', '教职工', '工号', '只读', 'readonly', '授课', '监考', '班级课表', '教室课表', '工作量', '调停课', '成绩录入进度', '教师一码通'],
  },
  {
    title: '校园生活全量指南',
    description: '双计费寝室电费与趋势、一码通余额明细与宽带、原生+超星双轨图书馆预约、照片地图与腾讯校园导览、小塔出行、校园网认证与 AI 助手。',
    url: '/docs/campus-life',
    keywords: ['校园生活', '电费', '双计费', '空调电费', '校园码', '一码通', '余额明细', '校园宽带', '图书馆预约', '静音仓', '研讨室', '选座', '校园地图', '校园导览', '打卡明信片', '小塔出行', '电动车', '校园网', 'ePortal', 'Srun', '资料分享', '校园助手'],
  },
  {
    title: '社区通知与桌面小组件',
    description: '顶部绿点公告中心、自研 WorkManager / BGTask 后台静默巡检（成绩/考试/电费去重）与 Android / iOS 毛玻璃桌面小组件。',
    url: '/docs/community-notifications',
    keywords: ['通知', '公告中心', '成绩提醒', '电费提醒', '上课提醒', '后台白名单', 'WorkManager', 'BGTask', '桌面小组件', 'Widget', '毛玻璃', '论坛'],
  },
  {
    title: '扩展模块、游乐场与应用中心',
    description: '学习通 6 Tab 课程中心与签到辅助、湖工游乐场 V2（12 款 Ed25519 签名小游戏、在线联机五子棋、积分/湖工币/漂流瓶）与第三方应用中心。',
    url: '/docs/extensions',
    keywords: ['扩展模块', '学习通', '签到', '湖工游乐场', '小游戏', '五子棋', '联机', '合成湖工大', '2048', '大富翁', '叠塔', '挪车', '消消乐', '漂流瓶', '湖工币', '排行榜', '应用中心', '页面权限'],
  },
  {
    title: '设置与数据管理',
    description: '简体中文/English/日本語三语切换、主备后端容灾测速、含个人日程的加密云同步、内存加密 SQLite 备份、身份授权记录与导出中心。',
    url: '/docs/settings-data',
    keywords: ['设置', '多语言', '英语', '日语', '三语', '云同步', '数据备份', '隐私与数据', '身份授权记录', '服务统计', '导出中心', '长图', 'ICS', '意见反馈'],
  },
  {
    title: '故障排查与诊断手册',
    description: '安装拦截、App Store 可见性解锁、校园网证书兼容探测、全链路离线横幅、睡眠唤醒 4399 桥接自愈与开发者诊断脚本速查。',
    url: '/docs/troubleshooting',
    keywords: ['故障排查', '排错', '验证码', '离线模式', 'sync_time', '证书', 'cert_probe', 'ensure_http_bridge', 'SmartScreen', '调试日志', '诊断脚本'],
  },

  // ── 开发者与开放平台文档（10 篇） ──
  {
    title: '开发者架构总览',
    description: '全仓 Monorepo 目录拓扑（website-next 正式官网与 website 只读红线）、前端 Pinia 5 Store + Coordinators 分层与 <1000 行门禁。',
    url: '/docs/developer',
    keywords: ['开发者', 'Monorepo', '目录结构', 'website-next', 'Pinia', 'Coordinators', 'viewRegistry', 'Reka UI', 'Tailwind', 'God-file'],
  },
  {
    title: '应用中心与开放接口',
    description: '现网公开应用目录契约 GET /school/apps/catalog、桌面端零 Tauri IPC 按学号 SHA-256 隔离受控子窗口与上架审核流程（原 V1 已退役）。',
    url: '/docs/api',
    keywords: ['API', '开放接口', '应用中心', 'catalog', 'allowed_origins', '受控窗口', 'MiniHBUT-AppCenter', '上架申请', '410 Gone'],
  },
  {
    title: 'Casdoor OIDC 接入指南',
    description: '基于 sso.hbut.site（Casdoor 4.20）的标准 PKCE 统一学生认证、enableSignUp=false 预建号认领、免点深链与 Ed25519 login-v1 签名。',
    url: '/docs/identity-oidc',
    keywords: ['Casdoor', 'OIDC', 'OAuth2', 'PKCE', 'sso.hbut.site', '统一身份', 'SSO', 'bindingRule', 'school-login', 'Ed25519', '记住此应用'],
  },
  {
    title: '本地 Agent 接入指南',
    description: '通过固定回环地址 127.0.0.1:4399/local/{profile,grades,timetable} 与 64 位持久 LocalToken 零网络只读获取本机学业快照。',
    url: '/docs/local-agent',
    keywords: ['本地 Agent', 'LocalAgent', 'MCP', '4399', 'LocalToken', 'local-agent-token', '/local/grades', '/local/timetable', 'Python', 'Node.js'],
  },
  {
    title: '数据共享与隐私最小化说明',
    description: '对比 Casdoor OIDC（仅 4 项最小化字段）、本机只读 Agent、动态模块沙箱与个人云同步的数据边界及客户端随时撤销闭环。',
    url: '/docs/data-sharing',
    keywords: ['数据共享', '最小化', '隐私边界', '撤销授权', 'KNOWN_SHARED_FIELDS', '密码隔离'],
  },
  {
    title: '架构与数据流',
    description: '双端口传输拓扑、OS Keyring / AndroidKeyStore + "__keyring__" 哨兵、backend.groups 300s 原子容灾与 SQLite WAL v1~v7 迁移。',
    url: '/docs/architecture',
    keywords: ['架构', '数据流', 'Keyring', '__keyring__', 'secret_envelope', 'backend.groups', '故障转移', 'GitCode', 'SQLite', 'WAL', 'personal_events'],
  },
  {
    title: '平台与 Tauri v2 内核',
    description: '五端统一 Tauri v2.11 裁剪矩阵、Rust 四层架构、Workspace 三子库（hbut-domain / android-runtime / background）与 339 项权限 ACL。',
    url: '/docs/platform-tauri',
    keywords: ['Tauri v2', 'Rust', 'Cargo', 'hbut-domain', 'hbut-android-runtime', 'tauri-plugin-hbut-background', 'capabilities', 'main.json', 'ACL'],
  },
  {
    title: '动态模块与跨源沙箱系统',
    description: '独立端口 127.0.0.1:4398 跨源沙箱、Ed25519 规范化字节清单验签、release_seq 防回放、剥离 Set-Cookie 受控代理与 Game SDK v1。',
    url: '/docs/module-system',
    keywords: ['模块系统', '4398', 'sandbox', 'Ed25519', 'release_seq', 'module_session_fetch', 'Game SDK', 'modules-src'],
  },
  {
    title: '构建发布与双渠道部署',
    description: 'website-next 四工作流共享并发锁双推 EdgeOne 与 GitHub Pages、保留 app-resources、首屏 750KB 预算门禁与五端发版流水线。',
    url: '/docs/build-release',
    keywords: ['构建发布', 'CI/CD', 'GitHub Actions', 'EdgeOne', 'GitHub Pages', 'sync-website', 'TestFlight', '预算门禁', 'app-resources'],
  },
  {
    title: '安全与隐私纵深防御',
    description: '账号凭据五阶段安全生命周期、内存序列化加密备份、ring RS256 / ed25519-dalek v3 密码学加固与 SecretGuard 防泄漏门禁。',
    url: '/docs/security-privacy',
    keywords: ['安全架构', 'Keychain', 'Credential Manager', 'ring', 'ed25519-dalek', 'CSP', 'SecretGuard', 'githooks'],
  },

  // ── 参考资料与综合历史路由（10 篇） ──
  {
    title: '全站文档与源码权威索引',
    description: '30 篇文档视图与路由双向映射表，以及全仓 20 个最核心受控源码锚点字典。',
    url: '/docs/reference',
    keywords: ['参考资料', '索引', '源码路径', '路由表', 'edgeone.json'],
  },
  {
    title: 'Tauri API 与 HTTP Bridge 手册',
    description: '全平台 127.0.0.1:4399 本地 HTTP Bridge 12 大路由模块全表、三层鉴权策略与 20 类原生 IPC 命令导览。',
    url: '/docs/reference/tauri-api',
    keywords: ['Tauri API', 'HTTP Bridge', '4399', 'HBUT_BRIDGE_TOKEN', 'Bearer', 'invokeNative', '路由表'],
  },
  {
    title: '开发规范与商店合规守则',
    description: 'Node.js 22 环境基线、新增业务模块标准七步流、中英日三语 i18n 规范与 VITE_APP_STORE_BUILD 合规门禁。',
    url: '/docs/reference/dev-rules',
    keywords: ['开发规范', 'Node 22', '新增功能', 'i18n', 'VITE_APP_STORE_BUILD', 'test_account_fixtures', '代码审查'],
  },
  {
    title: 'NoneBot 机器人与自动化集成',
    description: '优先使用 /local/* 只读端点对接 NoneBot2 查分查课插件实战，以及仓库内置 QQ 群构建通知机器人工作流。',
    url: '/docs/reference/nonebot',
    keywords: ['NoneBot', '机器人', 'QQ群', '自动化', 'httpx', 'LocalToken'],
  },
  {
    title: '核心机制工程实现札记',
    description: '精讲双计费电费合并、Casdoor 隔离容器免点深链、时间画布 AI 导课、离线快速失败与首屏 1:1 真机演示五大机制。',
    url: '/docs/reference/implementation-notes',
    keywords: ['实现札记', '工程细节', '双计费合并', '免点深链', 'Nous', 'LivePhoneViewport', 'Fast-Fail'],
  },
  {
    title: '安装与使用速查指南',
    description: '五大平台安装包渠道选型速查表与 8 大模块化用户专页跳转入口。',
    url: '/docs/guide',
    keywords: ['安装指南', '使用指南', '速查', 'Windows', 'macOS', 'Linux', 'Android', 'iOS'],
  },
  {
    title: '配置说明与 remote_config 字典',
    description: '完整定义应用内设置、remote_config.json（含 backend.groups 主备两域容灾）、7 个环境变量与 SQLite 缓存分层策略。',
    url: '/docs/configuration',
    keywords: ['配置说明', 'remote_config', 'backend.groups', 'mini.hbut.site', '环境变量', 'TAURI_DEV_VITE_PORT', '缓存策略'],
  },
  {
    title: '常见问题 FAQ',
    description: '涵盖 App Store 直装解锁、9 位研究生学号、教师只读模式、AI 导课、双轨图书馆预约、离线横幅等七大类高频问答。',
    url: '/docs/faq',
    keywords: ['FAQ', '常见问题', '问答', '自签', 'cxCaptcha', '体育场馆', '白名单'],
  },
  {
    title: '技术原理与架构速览',
    description: '浓缩当前正式版五端统一 Tauri v2 + Vue 3.5 + Rust 四层技术栈全景与深度工程专页导航。',
    url: '/docs/technical',
    keywords: ['技术原理', '技术栈', '架构速览', 'Tauri', 'Vue 3', 'Rust'],
  },
  {
    title: '开源贡献、GPL-3.0 协议与致谢',
    description: '标准 Pull Request 协作流程、Conventional Commits 提交规范、GPL-3.0-or-later 传染性开源义务与生态致谢。',
    url: '/docs/more',
    keywords: ['开源贡献', 'PR', 'Commit', 'GPL-3.0', '许可证', '致谢', 'superdaobo'],
  },
];

export const SEARCH_SUGGESTIONS = [
  '液态玻璃',
  '教师端指南',
  'AI 课表',
  '图书馆预约',
  '给分记录',
  'Casdoor',
] as const;

export function normalize(text: string) {
  return text.toLowerCase();
}

export function tokenize(text: string) {
  return normalize(text)
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);
}

/** 打分规则：标题命中 +3，关键词命中 +2，摘要描述命中 +1 */
export function scoreItem(tokens: string[], item: SearchItem) {
  const title = normalize(item.title);
  const description = normalize(item.description);
  const keywordText = normalize(item.keywords.join(' '));
  let score = 0;

  tokens.forEach((token) => {
    if (title.includes(token)) score += 3;
    if (keywordText.includes(token)) score += 2;
    if (description.includes(token)) score += 1;
  });

  return score;
}

export function searchIndex(query: string): SearchItem[] {
  const tokens = tokenize(query);
  if (!tokens.length) return [];
  return SEARCH_INDEX.map((item) => ({ item, score: scoreItem(tokens, item) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
}
