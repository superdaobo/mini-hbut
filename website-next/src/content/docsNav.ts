/**
 * 正式官网 website-next 文档导航数据（侧栏、面包屑、上一页 / 下一页、推荐阅读）。
 * 图标存储为组件引用（非 JSX），由使用方按需渲染。
 */
import type { LucideIcon } from 'lucide-react';
import {
  Book,
  BookOpen,
  Bot,
  Boxes,
  Bell,
  Briefcase,
  Bug,
  Building2,
  Code2,
  Cpu,
  Database,
  FileCode2,
  GraduationCap,
  HelpCircle,
  History,
  KeyRound,
  Layers,
  LifeBuoy,
  Map as MapIcon,
  Rocket,
  Settings,
  Share2,
  ShieldCheck,
  TerminalSquare,
  Wrench,
} from 'lucide-react';

export type DocsNavLink = {
  path: string;
  label: string;
  icon: LucideIcon;
};

export type DocsNavSection = {
  title: string;
  links: DocsNavLink[];
};

export type RecommendedDoc = {
  path: string;
  label: string;
  desc: string;
};

export const DOCS_REPO_URL = 'https://github.com/superdaobo/mini-hbut';

export const docsNavSections: DocsNavSection[] = [
  {
    title: '开始',
    links: [
      { path: '/docs', label: '文档总览', icon: Book },
      { path: '/docs/quick-start', label: '快速开始', icon: Rocket },
    ],
  },
  {
    title: '用户文档',
    links: [
      { path: '/docs/user-guide', label: '用户手册', icon: BookOpen },
      { path: '/docs/academic', label: '教务服务', icon: GraduationCap },
      { path: '/docs/teacher-guide', label: '教师端指南', icon: Briefcase },
      { path: '/docs/campus-life', label: '校园生活', icon: MapIcon },
      { path: '/docs/community-notifications', label: '社区与通知', icon: Bell },
      { path: '/docs/extensions', label: '扩展模块', icon: Boxes },
      { path: '/docs/settings-data', label: '设置与数据', icon: Settings },
      { path: '/docs/troubleshooting', label: '故障排查', icon: LifeBuoy },
    ],
  },
  {
    title: '开发者文档',
    links: [
      { path: '/docs/developer', label: '开发者总览', icon: Code2 },
      { path: '/docs/api', label: '应用中心与开放接口', icon: KeyRound },
      { path: '/docs/identity-oidc', label: 'Casdoor OIDC 接入', icon: ShieldCheck },
      { path: '/docs/local-agent', label: '本地 Agent 接入指南', icon: Bot },
      { path: '/docs/data-sharing', label: '数据共享说明', icon: Share2 },
      { path: '/docs/architecture', label: '架构与数据流', icon: Layers },
      { path: '/docs/platform-tauri', label: '平台与 Tauri', icon: Cpu },
      { path: '/docs/module-system', label: '模块系统', icon: Building2 },
      { path: '/docs/build-release', label: '构建发布', icon: TerminalSquare },
      { path: '/docs/security-privacy', label: '安全与隐私', icon: ShieldCheck },
    ],
  },
  {
    title: '参考资料',
    links: [
      { path: '/docs/reference', label: '参考资料', icon: Database },
      { path: '/docs/reference/tauri-api', label: 'Tauri API', icon: FileCode2 },
      { path: '/docs/reference/dev-rules', label: '开发规范', icon: Wrench },
      { path: '/docs/reference/nonebot', label: 'Nonebot 集成', icon: HelpCircle },
      { path: '/docs/reference/implementation-notes', label: '实现札记', icon: Bug },
    ],
  },
  {
    title: '历史文档',
    links: [
      { path: '/docs/guide', label: '安装指南', icon: History },
      { path: '/docs/configuration', label: '配置说明', icon: Settings },
      { path: '/docs/faq', label: '常见问题 FAQ', icon: HelpCircle },
      { path: '/docs/technical', label: '技术原理', icon: Cpu },
      { path: '/docs/more', label: '更多资料', icon: BookOpen },
    ],
  },
];

export const defaultRecommendedDocs: RecommendedDoc[] = [
  { path: '/docs/quick-start', label: '快速开始', desc: '从安装、首次登录、首页、搜索和底部主 Tab 建立使用路径。' },
  { path: '/docs/user-guide', label: '用户手册', desc: '按普通用户视角串起功能分类、登录状态、空状态和离线状态。' },
  { path: '/docs/developer', label: '开发者总览', desc: '按源码阅读顺序理解入口、组件、平台桥接和维护边界。' },
  { path: '/docs/reference', label: '参考资料', desc: '需要定位源码、脚本、API 或历史说明时从这里跳转。' },
];

export const recommendedReadingByPath: Record<string, RecommendedDoc[]> = {
  '/docs': [
    { path: '/docs/quick-start', label: '快速开始', desc: '先完成用户侧首次使用路径。' },
    { path: '/docs/user-guide', label: '用户手册', desc: '再按普通用户功能地图阅读各模块。' },
    { path: '/docs/developer', label: '开发者总览', desc: '需要源码实现时进入开发者阅读线。' },
    { path: '/docs/reference', label: '参考资料', desc: '最后用索引定位文件、脚本和参考页。' },
  ],
  '/docs/quick-start': [
    { path: '/docs/user-guide', label: '用户手册', desc: '继续阅读三套首页布局、时间画布课表与功能分类地图。' },
    { path: '/docs/academic', label: '教务服务', desc: '进入学生成绩、给分记录、课表、考试与选课专题。' },
    { path: '/docs/teacher-guide', label: '教师端指南', desc: '教职工工号登录、三档课表网格与 18 项只读教学服务。' },
    { path: '/docs/troubleshooting', label: '故障排查', desc: '登录、安装、通知、离线模式或缓存异常时从这里排查。' },
  ],
  '/docs/user-guide': [
    { path: '/docs/academic', label: '教务服务', desc: '学习场景相关功能的详细入口和状态说明。' },
    { path: '/docs/teacher-guide', label: '教师端指南', desc: '了解教师角色下的专属首页、三档课表与只读工作台。' },
    { path: '/docs/campus-life', label: '校园生活', desc: '双计费电费、图书馆预约、校园导览与小塔出行。' },
    { path: '/docs/settings-data', label: '设置与数据', desc: '液态玻璃主题、三语切换、云同步与数据导出。' },
  ],
  '/docs/academic': [
    { path: '/docs/user-guide', label: '用户手册', desc: '回到全局导航、时间画布课表与 AI 导课说明。' },
    { path: '/docs/teacher-guide', label: '教师端指南', desc: '切换至教职工视角的授课、监考、考勤与工作量指南。' },
    { path: '/docs/campus-life', label: '校园生活', desc: '继续阅读电费、一码通、双轨图书馆预约与校园导览。' },
    { path: '/docs/troubleshooting', label: '故障排查', desc: '处理会话过期、离线回退与教务系统维护。' },
  ],
  '/docs/teacher-guide': [
    { path: '/docs/quick-start', label: '快速开始', desc: '回顾五平台安装、融合门户登录与主导航基础操作。' },
    { path: '/docs/academic', label: '教务服务', desc: '对照查看学生端的课表、全校课表、空教室与校历说明。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '深入了解系统原生 Keyring 凭据隔离与只读安全边界。' },
    { path: '/docs/troubleshooting', label: '故障排查', desc: '排查门户会话过期、角色权限提示或网络异常。' },
  ],
  '/docs/campus-life': [
    { path: '/docs/community-notifications', label: '社区与通知', desc: '继续阅读通知、反馈和论坛。' },
    { path: '/docs/settings-data', label: '设置与数据', desc: '理解缓存、导出、日志和云同步。' },
    { path: '/docs/troubleshooting', label: '故障排查', desc: '处理电费、校园码、资源预览和网络问题。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '确认一卡通、缓存和远程资料边界。' },
  ],
  '/docs/community-notifications': [
    { path: '/docs/campus-life', label: '校园生活', desc: '回看通知相关的校园生活数据来源。' },
    { path: '/docs/settings-data', label: '设置与数据', desc: '调整通知权限、日志和反馈材料。' },
    { path: '/docs/troubleshooting', label: '故障排查', desc: '处理通知不弹、论坛异常和后台任务问题。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '理解论坛 token、通知权限和后台任务边界。' },
  ],
  '/docs/extensions': [
    { path: '/docs/user-guide', label: '用户手册', desc: '回到普通用户入口关系。' },
    { path: '/docs/module-system', label: '模块系统', desc: '从开发者视角理解模块 manifest、catalog 和宿主。' },
    { path: '/docs/build-release', label: '构建发布', desc: '了解模块如何被打包并发布到渠道。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '核对 iframe、本地 bundle 和远程内容边界。' },
  ],
  '/docs/settings-data': [
    { path: '/docs/campus-life', label: '校园生活', desc: '回看会受缓存和导出影响的生活类数据。' },
    { path: '/docs/troubleshooting', label: '故障排查', desc: '处理配置、日志、同步和反馈问题。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '理解本地存储、云同步和敏感信息边界。' },
    { path: '/docs/reference', label: '参考资料', desc: '定位设置、导出和云同步源码。' },
  ],
  '/docs/troubleshooting': [
    { path: '/docs/settings-data', label: '设置与数据', desc: '按配置、日志和导出路径准备反馈材料。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '排查前先确认账号、Cookie 和 token 风险。' },
    { path: '/docs/build-release', label: '构建发布', desc: '开发者排查构建、发布和脚本问题。' },
    { path: '/docs/faq', label: '常见问题 FAQ', desc: '查阅高频登录、安装、网络与功能问答。' },
  ],
  '/docs/developer': [
    { path: '/docs/api', label: '应用中心与开放接口', desc: '了解第三方应用上架目录、受控子窗口与统一网关契约。' },
    { path: '/docs/identity-oidc', label: 'Casdoor OIDC 接入', desc: '接入 sso.hbut.site 标准 PKCE 与客户端免点深链授权。' },
    { path: '/docs/architecture', label: '架构与数据流', desc: '继续展开前后端四层架构、Keyring、双域容灾与离线缓存。' },
    { path: '/docs/platform-tauri', label: '平台与 Tauri', desc: '查看 Tauri v2 全五端原生架构与 210+ 命令权限矩阵。' },
  ],
  '/docs/api': [
    { path: '/docs/identity-oidc', label: 'Casdoor OIDC 接入', desc: '查看 OIDC Discovery、PKCE 换票与 minihbut://school-login 深链细节。' },
    { path: '/docs/data-sharing', label: '数据共享说明', desc: '了解用户授权最小化边界与端内撤销机制。' },
    { path: '/docs/local-agent', label: '本地 Agent 接入指南', desc: '若只需在本机读取课表与成绩，优先使用 127.0.0.1:4399 本地接口。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '核对零 IPC 子窗口隔离、按学号哈希存储清理与验签边界。' },
  ],
  '/docs/identity-oidc': [
    { path: '/docs/api', label: '应用中心与开放接口', desc: '查看应用中心目录契约、受控窗口 UA 与上架申请规范。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '继续理解 Ed25519 设备私钥 Keyring 保护与安全边界。' },
    { path: '/docs/platform-tauri', label: '平台与 Tauri', desc: '查看 minihbut:// 深链拦截、子窗口隔离与原生命令架构。' },
    { path: '/docs/data-sharing', label: '数据共享说明', desc: '核对身份授权记录查看与「记住此应用」撤销流程。' },
  ],
  '/docs/local-agent': [
    { path: '/docs/data-sharing', label: '数据共享说明', desc: '对比云端快照共享与本机直连两种数据通道的边界。' },
    { path: '/docs/identity-oidc', label: 'Casdoor OIDC 接入', desc: '需要跨端标准身份认证时的 OIDC + PKCE 接入方式。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '理解令牌、凭据与本地数据的安全边界。' },
    { path: '/docs/reference', label: '参考资料', desc: '定位 API 与源码索引。' },
  ],
  '/docs/data-sharing': [
    { path: '/docs/identity-oidc', label: 'Casdoor OIDC 接入', desc: '了解统一身份认证、Scope 最小化与客户端授权流程。' },
    { path: '/docs/local-agent', label: '本地 Agent 接入指南', desc: '对比同一台电脑上直连 App 的只读数据通道。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '理解敏感数据与凭据的安全边界。' },
    { path: '/docs/troubleshooting', label: '故障排查', desc: '处理授权弹窗与读取失败类问题。' },
  ],
  '/docs/architecture': [
    { path: '/docs/developer', label: '开发者总览', desc: '回到整体源码阅读路径。' },
    { path: '/docs/platform-tauri', label: '平台与 Tauri', desc: '核对 bridge、adapter、commands 和权限。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '理解缓存、Cookie、远程配置和调试桥风险。' },
    { path: '/docs/reference', label: '参考资料', desc: '定位架构相关源码文件。' },
  ],
  '/docs/platform-tauri': [
    { path: '/docs/architecture', label: '架构与数据流', desc: '回看跨端数据来源和状态恢复。' },
    { path: '/docs/module-system', label: '模块系统', desc: '理解模块窗口、本地 bundle 和 preview_url。' },
    { path: '/docs/build-release', label: '构建发布', desc: '核对 Tauri v2 五端与 website-next 双渠道发布链。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '核对 shell、通知、Widget 和远程内容边界。' },
  ],
  '/docs/module-system': [
    { path: '/docs/extensions', label: '扩展模块', desc: '从用户视角回看更多模块和小游戏体验。' },
    { path: '/docs/build-release', label: '构建发布', desc: '核对模块构建、catalog 和 manifest 产物。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '核对模块包、iframe、本地文件和 zip 防护。' },
    { path: '/docs/reference', label: '参考资料', desc: '定位模块中心和模块宿主源码。' },
  ],
  '/docs/build-release': [
    { path: '/docs/platform-tauri', label: '平台与 Tauri', desc: '确认跨端能力与打包入口。' },
    { path: '/docs/module-system', label: '模块系统', desc: '核对模块发布产物和渠道。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '核对发布守卫、热更新和敏感信息扫描。' },
    { path: '/docs/reference/dev-rules', label: '开发规范', desc: '查阅工程约束和质量门禁。' },
  ],
  '/docs/security-privacy': [
    { path: '/docs/architecture', label: '架构与数据流', desc: '回看数据流、缓存和错误处理。' },
    { path: '/docs/platform-tauri', label: '平台与 Tauri', desc: '核对 capability、shell、通知和运行时桥接。' },
    { path: '/docs/build-release', label: '构建发布', desc: '检查守卫脚本、热更新包和模块发布流程。' },
    { path: '/docs/troubleshooting', label: '故障排查', desc: '将风险判断落到排错动作。' },
  ],
  '/docs/reference': [
    { path: '/docs/user-guide', label: '用户手册', desc: '从用户视角理解索引中的功能页面。' },
    { path: '/docs/developer', label: '开发者总览', desc: '从开发者视角理解索引中的源码路径。' },
    { path: '/docs/reference/tauri-api', label: 'Tauri API', desc: '查阅命令、桥接和 HTTP 调试入口。' },
    { path: '/docs/reference/dev-rules', label: '开发规范', desc: '查阅工程约束、质量门禁和维护要求。' },
  ],
  '/docs/guide': [
    { path: '/docs/quick-start', label: '快速开始', desc: '迁移到新版安装和首次使用路径。' },
    { path: '/docs/troubleshooting', label: '故障排查', desc: '安装失败、平台限制和更新问题。' },
    { path: '/docs/reference', label: '参考资料', desc: '查阅历史文档和源码索引。' },
    { path: '/docs/faq', label: '常见问题 FAQ', desc: '继续查看高频问答汇总。' },
  ],
  '/docs/configuration': [
    { path: '/docs/settings-data', label: '设置与数据', desc: '迁移到新版设置、缓存、导出和云同步说明。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '确认令牌、远程配置和敏感信息边界。' },
    { path: '/docs/troubleshooting', label: '故障排查', desc: '处理配置保存、测速和网络问题。' },
    { path: '/docs/reference', label: '参考资料', desc: '查阅历史配置页和源码索引。' },
  ],
  '/docs/faq': [
    { path: '/docs/troubleshooting', label: '故障排查', desc: '按症状定位登录、离线、通知与桥接异常。' },
    { path: '/docs/quick-start', label: '快速开始', desc: '重新确认安装、登录和首页路径。' },
    { path: '/docs/settings-data', label: '设置与数据', desc: '处理设置、日志、反馈和导出。' },
    { path: '/docs/reference', label: '参考资料', desc: '查阅全站文档与源码索引。' },
  ],
  '/docs/technical': [
    { path: '/docs/developer', label: '开发者总览', desc: '迁移到新版开发者阅读顺序。' },
    { path: '/docs/architecture', label: '架构与数据流', desc: '展开数据流、缓存和状态恢复。' },
    { path: '/docs/platform-tauri', label: '平台与 Tauri', desc: '展开跨端桥接和后端命令。' },
    { path: '/docs/reference', label: '参考资料', desc: '查阅源码和历史技术说明。' },
  ],
  '/docs/more': [
    { path: '/docs/reference', label: '参考资料', desc: '从新版索引进入 API、规范和实现札记。' },
    { path: '/docs/module-system', label: '模块系统', desc: '理解更多模块和模块宿主。' },
    { path: '/docs/build-release', label: '构建发布', desc: '查阅发布和维护流程。' },
    { path: '/docs/reference/nonebot', label: 'Nonebot 集成', desc: '继续阅读外部集成参考。' },
  ],
  '/docs/reference/tauri-api': [
    { path: '/docs/platform-tauri', label: '平台与 Tauri', desc: '回到跨端桥接和 command 总览。' },
    { path: '/docs/architecture', label: '架构与数据流', desc: '理解 API 数据流和缓存关系。' },
    { path: '/docs/reference', label: '参考资料', desc: '返回索引。' },
    { path: '/docs/reference/dev-rules', label: '开发规范', desc: '查阅工程约束。' },
  ],
  '/docs/reference/dev-rules': [
    { path: '/docs/developer', label: '开发者总览', desc: '回到开发者阅读路径。' },
    { path: '/docs/build-release', label: '构建发布', desc: '结合质量门禁和发布流程。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '结合敏感信息和权限边界。' },
    { path: '/docs/reference', label: '参考资料', desc: '返回索引。' },
  ],
  '/docs/reference/nonebot': [
    { path: '/docs/reference', label: '参考资料', desc: '返回索引。' },
    { path: '/docs/more', label: '更多资料', desc: '查看历史外部链接和集成入口。' },
    { path: '/docs/security-privacy', label: '安全与隐私', desc: '确认外部集成风险。' },
    { path: '/docs/troubleshooting', label: '故障排查', desc: '处理联动和网络问题。' },
  ],
  '/docs/reference/implementation-notes': [
    { path: '/docs/developer', label: '开发者总览', desc: '回到开发者阅读路径。' },
    { path: '/docs/architecture', label: '架构与数据流', desc: '将实现札记放回当前架构。' },
    { path: '/docs/reference', label: '参考资料', desc: '返回索引。' },
    { path: '/docs/technical', label: '技术原理', desc: '查看历史技术原理。' },
  ],
};

/* ---------------------------------------------------------------
   辅助函数
   --------------------------------------------------------------- */

/** 按导航顺序展开的全部页面（用于上一页 / 下一页） */
export type FlatDocsNavLink = DocsNavLink & { sectionTitle: string };

export const flatDocsNav: FlatDocsNavLink[] = docsNavSections.flatMap((section) =>
  section.links.map((link) => ({ ...link, sectionTitle: section.title })),
);

/** 规范化路径：去掉 query / hash 与末尾斜杠（根路径除外） */
export function normalizeDocsPath(pathname: string | null | undefined): string {
  if (!pathname) return '/docs';
  let p = pathname.split('#')[0].split('?')[0];
  if (p.length > 1 && p.endsWith('/')) p = p.replace(/\/+$/, '');
  return p || '/docs';
}

export type CurrentDocsPage = {
  section: DocsNavSection;
  link: DocsNavLink;
  /** 在 flatDocsNav 中的下标 */
  index: number;
};

/** 根据 pathname 查找当前页面；未收录的路径返回 null */
export function findCurrentPage(pathname: string | null | undefined): CurrentDocsPage | null {
  const path = normalizeDocsPath(pathname);
  const index = flatDocsNav.findIndex((link) => link.path === path);
  if (index === -1) return null;
  const flat = flatDocsNav[index];
  const section = docsNavSections.find((s) => s.title === flat.sectionTitle);
  const link = section?.links.find((l) => l.path === path);
  if (!section || !link) return null;
  return { section, link, index };
}

/** 上一页 / 下一页（按侧栏顺序） */
export function getAdjacentPages(pathname: string | null | undefined): {
  prev: FlatDocsNavLink | null;
  next: FlatDocsNavLink | null;
} {
  const current = findCurrentPage(pathname);
  if (!current) return { prev: null, next: null };
  return {
    prev: current.index > 0 ? flatDocsNav[current.index - 1] : null,
    next: current.index < flatDocsNav.length - 1 ? flatDocsNav[current.index + 1] : null,
  };
}

/** 推荐阅读：优先按路径配置，没有则用默认推荐 */
export function getRecommendedDocs(pathname: string | null | undefined): RecommendedDoc[] {
  return recommendedReadingByPath[normalizeDocsPath(pathname)] ?? defaultRecommendedDocs;
}
