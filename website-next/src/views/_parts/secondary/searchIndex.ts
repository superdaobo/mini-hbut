/**
 * 站内搜索索引。前 20 条与原站 website/src/views/Search.tsx 完全一致；
 * 其后补齐原站文档侧边栏中存在、但旧索引未收录的文档路由（描述取自原站文档页导语 / 推荐阅读说明）。
 */

export type SearchItem = {
  title: string;
  description: string;
  url: string;
  keywords: string[];
};

export const SEARCH_INDEX: SearchItem[] = [
  {
    title: '官方发布页',
    description: '了解 Mini-HBUT 的核心功能与下载入口。',
    url: '/',
    keywords: ['首页', '功能', '介绍', '发布页'],
  },
  {
    title: '历史版本与下载',
    description: 'Windows、macOS、Linux、Android、iOS 的全部发布版本。',
    url: '/releases',
    keywords: ['下载', 'release', '安装包', '历史版本', '更新'],
  },
  {
    title: '文档总览',
    description: '文档中心入口与导航索引。',
    url: '/docs',
    keywords: ['文档', '总览', '帮助', '目录'],
  },
  {
    title: '快速开始',
    description: '下载与安装、首次登录、首页仪表盘、搜索和底部主 Tab。',
    url: '/docs/quick-start',
    keywords: ['安装', '登录', '首页', '搜索', '快速开始'],
  },
  {
    title: '用户手册',
    description: '普通用户阅读路径、全局导航、功能分类地图和通用状态说明。',
    url: '/docs/user-guide',
    keywords: ['用户', '指南', '功能', '入口', '状态'],
  },
  {
    title: '教务服务',
    description: '成绩、课表、考试、排名、选课、空教室、校历和培养方案。',
    url: '/docs/academic',
    keywords: ['成绩', '课表', '考试', '排名', '选课', '空教室', '教务'],
  },
  {
    title: '校园生活',
    description: '校园码、电费、交易流水、图书馆、校园地图、资料分享和天气。',
    url: '/docs/campus-life',
    keywords: ['校园码', '电费', '流水', '图书馆', '地图', '资料', '天气'],
  },
  {
    title: '社区与通知',
    description: '论坛、通知中心、课程提醒、电费提醒、后台任务和反馈入口。',
    url: '/docs/community-notifications',
    keywords: ['论坛', '通知', '提醒', '后台', '反馈', '帖子'],
  },
  {
    title: '扩展模块',
    description: '更多模块、模块宿主、超星签到、在线学习入口和小游戏模块。',
    url: '/docs/extensions',
    keywords: ['扩展', '更多模块', '模块宿主', '超星', '签到', '小游戏'],
  },
  {
    title: '设置与数据',
    description: '设置中心、主题字体、缓存、云同步、导出、远程配置和调试日志。',
    url: '/docs/settings-data',
    keywords: ['设置', '数据', '缓存', '云同步', '导出', '日志', '字体', '主题'],
  },
  {
    title: '故障排查',
    description: '登录、安装、网络、通知、隐私和跨平台问题排查。',
    url: '/docs/troubleshooting',
    keywords: ['FAQ', '问题', '排查', '故障', '通知', '隐私'],
  },
  {
    title: '旧版 FAQ',
    description: '旧版常见问题入口，适合查阅历史问答和旧说明。',
    url: '/docs/faq',
    keywords: ['旧版', 'FAQ', '常见问题', '历史', '问答'],
  },
  {
    title: '开发者总览',
    description: '仓库结构、开发环境、架构阅读顺序和贡献入口。',
    url: '/docs/developer',
    keywords: ['开发者', '技术', '架构', '贡献', '源码'],
  },
  {
    title: '架构与数据流',
    description: 'Vue 入口、视图分发、API、缓存、SQLite、通知和错误处理。',
    url: '/docs/architecture',
    keywords: ['架构', '数据流', '缓存', 'SQLite', '状态', 'API'],
  },
  {
    title: '平台与 Tauri',
    description: 'Tauri commands、Rust modules、Capacitor/Web adapter 和跨端能力矩阵。',
    url: '/docs/platform-tauri',
    keywords: ['Tauri', 'Capacitor', 'Rust', 'command', '平台', '桥接'],
  },
  {
    title: '模块系统',
    description: '模块中心、manifest、catalog、本地 bundle、模块宿主和构建链。',
    url: '/docs/module-system',
    keywords: ['模块', 'manifest', 'catalog', 'bundle', 'iframe', '宿主'],
  },
  {
    title: '构建发布',
    description: '根构建、website 构建、Tauri 打包、Capacitor 同步、热更新和发布守卫。',
    url: '/docs/build-release',
    keywords: ['构建', '发布', '打包', '热更新', 'release', '脚本'],
  },
  {
    title: '安全与隐私',
    description: '账号、Cookie、token、SQLite、远程内容、调试桥和热更新边界。',
    url: '/docs/security-privacy',
    keywords: ['安全', '隐私', 'Cookie', 'token', '权限', '调试桥'],
  },
  {
    title: '隐私政策',
    description: '面向终端用户的隐私政策：本地数据、可选云同步与第三方端点说明。',
    url: '/privacy',
    keywords: ['隐私政策', 'Privacy', 'GDPR', '数据', '合规', 'App Store'],
  },
  {
    title: '参考资料',
    description: 'Tauri API、开发规范、外部集成和实现札记。',
    url: '/docs/reference',
    keywords: ['参考', 'API', 'Tauri', '规范', 'Nonebot', '实现'],
  },

  // ── 以下为补齐的文档路由（原站侧边栏中存在） ──
  {
    title: 'API 文档',
    description: 'Mini-HBUT Identity 开发者 API：API Key（mhbat_）、应用管理、回调地址、scope 白名单与错误码。',
    url: '/docs/api',
    keywords: ['API', '开发者', 'API Key', 'mhbat', '接口', '错误码', 'scope'],
  },
  {
    title: 'OIDC 接入指南',
    description: '第三方网站、服务端和 Native Client 接入 Mini-HBUT Identity。',
    url: '/docs/identity-oidc',
    keywords: ['OIDC', 'OAuth', 'Identity', '身份', '授权', 'PKCE', '登录', '第三方'],
  },
  {
    title: '本地 Agent 接入指南',
    description: '同一台电脑上直连 App 的只读数据通道。',
    url: '/docs/local-agent',
    keywords: ['Agent', '本地', '本机', '直连', '只读', '接入'],
  },
  {
    title: '数据共享说明',
    description: '云端快照共享与本机直连两种数据通道的边界。',
    url: '/docs/data-sharing',
    keywords: ['数据共享', '共享', '快照', '授权', '数据通道'],
  },
  {
    title: 'Tauri API',
    description: '查阅命令、桥接和 HTTP 调试入口。',
    url: '/docs/reference/tauri-api',
    keywords: ['Tauri', 'API', 'command', '命令', '桥接', 'HTTP', '调试'],
  },
  {
    title: '开发规范',
    description: '查阅工程约束、质量门禁和维护要求。',
    url: '/docs/reference/dev-rules',
    keywords: ['开发规范', '规范', '工程约束', '质量门禁', '维护'],
  },
  {
    title: 'Nonebot 集成',
    description: '通过本地 HTTP Bridge 将能力提供给 NoneBot、脚本或其他应用，适合自动化通知与二次调用。',
    url: '/docs/reference/nonebot',
    keywords: ['Nonebot', '集成', '自动化', 'Bridge', 'HTTP', '机器人', '脚本'],
  },
  {
    title: '实现札记',
    description: '客户端核心架构、会话生命周期、后台任务与主要业务链路。',
    url: '/docs/reference/implementation-notes',
    keywords: ['实现', '札记', '会话', '后台任务', '架构', '业务链路'],
  },
  {
    title: '安装指南（历史文档）',
    description: '在 Windows、macOS、Linux、Android、iOS 上安装并使用 Mini-HBUT 的全部功能。',
    url: '/docs/guide',
    keywords: ['安装', '指南', '使用指南', 'Windows', 'macOS', 'Linux', 'Android', 'iOS', '历史'],
  },
  {
    title: '配置说明（历史文档）',
    description: '可设置的选项、远程配置结构，以及如何自行部署 OCR 服务和云同步文件服务器。',
    url: '/docs/configuration',
    keywords: ['配置', '设置', '远程配置', 'OCR', '云同步', '部署', '历史'],
  },
  {
    title: '技术原理（历史文档）',
    description: 'Mini-HBUT 的架构设计、数据流、跨平台实现机制和核心技术方案。',
    url: '/docs/technical',
    keywords: ['技术', '原理', '架构', '数据流', '跨平台', 'Vue', 'Rust', '历史'],
  },
  {
    title: '更多资料（历史文档）',
    description: '开发指南、NoneBot 集成、参与贡献、开源协议和相关链接。',
    url: '/docs/more',
    keywords: ['更多', '资料', '开发指南', 'NoneBot', '贡献', '开源协议', 'GPL', '链接', '历史'],
  },
];

export const SEARCH_SUGGESTIONS = ['成绩查询', '课表导出', '安装', '远程配置', '云同步'] as const;

export function normalize(text: string) {
  return text.toLowerCase();
}

export function tokenize(text: string) {
  return normalize(text)
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);
}

/** 打分规则与原站一致：标题 +3，关键词 +2，描述 +1 */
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
