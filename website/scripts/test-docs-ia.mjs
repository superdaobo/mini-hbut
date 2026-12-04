import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SEARCH_INDEX, searchSite } from '../src/data/site-search.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const read = (relativePath) => readFileSync(path.join(root, relativePath), 'utf8');

const requiredPages = [
  ['src/views/docs/QuickStart.tsx', '/docs/quick-start', '快速开始'],
  ['src/views/docs/UserGuide.tsx', '/docs/user-guide', '用户手册'],
  ['src/views/docs/AcademicServices.tsx', '/docs/academic', '教务服务'],
  ['src/views/docs/CampusLife.tsx', '/docs/campus-life', '校园生活'],
  ['src/views/docs/CommunityNotifications.tsx', '/docs/community-notifications', '社区与通知'],
  ['src/views/docs/Extensions.tsx', '/docs/extensions', '扩展模块'],
  ['src/views/docs/SettingsData.tsx', '/docs/settings-data', '设置与数据'],
  ['src/views/docs/Troubleshooting.tsx', '/docs/troubleshooting', '故障排查'],
  ['src/views/docs/DeveloperOverview.tsx', '/docs/developer', '开发者总览'],
  ['src/views/docs/ArchitectureDataFlow.tsx', '/docs/architecture', '架构与数据流'],
  ['src/views/docs/PlatformTauri.tsx', '/docs/platform-tauri', '平台与 Tauri'],
  ['src/views/docs/ModuleSystem.tsx', '/docs/module-system', '模块系统'],
  ['src/views/docs/BuildRelease.tsx', '/docs/build-release', '构建发布'],
  ['src/views/docs/SecurityPrivacy.tsx', '/docs/security-privacy', '安全与隐私'],
  ['src/views/docs/ReferenceIndex.tsx', '/docs/reference', '参考资料'],
];

const legacyPages = [
  ['src/views/docs/Guide.tsx', '/docs/guide', '安装指南'],
  ['src/views/docs/Configuration.tsx', '/docs/configuration', '配置说明'],
  ['src/views/docs/FAQ.tsx', '/docs/faq', '旧版 FAQ'],
  ['src/views/docs/Technical.tsx', '/docs/technical', '技术原理'],
  ['src/views/docs/More.tsx', '/docs/more', '更多资料'],
];

const referenceRoutes = [
  ['/docs/reference/tauri-api', 'TauriApi'],
  ['/docs/reference/dev-rules', 'DevRules'],
  ['/docs/reference/nonebot', 'Nonebot'],
  ['/docs/reference/implementation-notes', 'Implementation'],
];

const navSections = ['开始', '用户文档', '开发者文档', '参考资料', '历史文档'];

const failures = [];
const expect = (condition, message) => {
  if (!condition) failures.push(message);
};

// Next.js app router 静态入口：路由 → src/app/<route>/page.tsx
const nextPageFor = (route) => `src/app${route}/page.tsx`;

const docsLayout = read('src/layouts/DocsLayout.tsx');
const docsRootLayout = read('src/app/docs/layout.tsx');
const overview = read('src/views/docs/Overview.tsx');

for (const [pagePath, route, label] of requiredPages) {
  expect(existsSync(path.join(root, pagePath)), `缺少页面组件: ${pagePath}`);
  expect(existsSync(path.join(root, nextPageFor(route))), `Next.js 缺少静态入口: ${nextPageFor(route)}`);
  expect(docsLayout.includes(label), `DocsLayout.tsx 未包含导航标签: ${label}`);
}

for (const [pagePath, route, label] of legacyPages) {
  expect(existsSync(path.join(root, pagePath)), `缺少历史页面文件: ${pagePath}`);
  expect(existsSync(path.join(root, nextPageFor(route))), `Next.js 缺少历史文档静态入口: ${nextPageFor(route)}`);
  expect(docsLayout.includes(route), `DocsLayout.tsx 未提供历史文档入口或相关链接: ${route}`);
  expect(docsLayout.includes(label), `DocsLayout.tsx 未包含历史文档标签: ${label}`);
}

for (const [route, componentName] of referenceRoutes) {
  expect(existsSync(path.join(root, nextPageFor(route))), `Next.js 缺少参考静态入口: ${nextPageFor(route)}`);
  expect(read(nextPageFor(route)).includes(componentName), `Next.js 页面未导入参考组件: ${componentName}`);
  expect(docsLayout.includes(route), `DocsLayout.tsx 未包含参考路由链接: ${route}`);
}

// Next.js 根入口契约：docs layout 挂载 DocsLayout；首页/发布页/搜索页/隐私页静态入口存在
expect(docsRootLayout.includes('@/layouts/DocsLayout'), 'src/app/docs/layout.tsx 未挂载 DocsLayout');
for (const entry of [
  'src/app/page.tsx',
  'src/app/releases/page.tsx',
  'src/app/search/page.tsx',
  'src/app/privacy/page.tsx',
]) {
  expect(existsSync(path.join(root, entry)), `Next.js 缺少应用入口: ${entry}`);
}

for (const section of navSections) {
  expect(docsLayout.includes(section), `DocsLayout.tsx 未包含分组标题: ${section}`);
}

expect(!docsLayout.includes('const links = ['), 'DocsLayout.tsx 仍使用旧扁平 links 导航');
expect(docsLayout.includes('docsNavSections'), 'DocsLayout.tsx 未使用 docsNavSections 分组导航');
expect(docsLayout.includes('currentPage'), 'DocsLayout.tsx 未提供当前页面上下文');
expect(docsLayout.includes('currentSection'), 'DocsLayout.tsx 未提供当前分组上下文');
expect(docsLayout.includes('documentationShell'), 'DocsLayout.tsx 未提供文档 shell 容器标识');
expect(docsLayout.includes('href="#doc-content"'), 'DocsLayout.tsx 未提供跳到正文的可访问链接');
expect(docsLayout.includes('id="doc-content"'), 'DocsLayout.tsx 未给正文区域提供稳定锚点');
expect(docsLayout.includes("aria-current={isActive(link.path) ? 'page' : undefined}"), 'DocsLayout.tsx 未给当前导航项提供条件 aria-current');
expect(docsLayout.includes('阅读进度'), 'DocsLayout.tsx 未提供长文阅读进度提示');
expect(docsLayout.includes('返回顶部'), 'DocsLayout.tsx 未提供返回顶部操作');
expect(docsLayout.includes('max-w-4xl'), 'DocsLayout.tsx 未限制长文阅读宽度');
expect(docsLayout.includes('inset-0 bg-black/70'), 'DocsLayout.tsx 未提供移动端导航遮罩');
expect(docsLayout.includes("aria-modal={isSidebarOpen ? 'true' : undefined}"), 'DocsLayout.tsx 未给移动端导航提供条件模态语义');
expect(docsLayout.includes('sticky top-24'), 'DocsLayout.tsx 未提供桌面端当前页辅助栏');
expect(docsLayout.includes('recommendedReadingByPath'), 'DocsLayout.tsx 未提供按当前路由变化的推荐阅读映射');
expect(docsLayout.includes('defaultRecommendedDocs'), 'DocsLayout.tsx 未提供默认推荐阅读路径');
expect(docsLayout.includes('相关文档'), 'DocsLayout.tsx 未提供全局相关文档页脚');
expect(docsLayout.includes('推荐阅读路径'), 'DocsLayout.tsx 未提供推荐阅读路径说明');

const currentDocsRoutes = [
  '/docs/quick-start',
  '/docs/user-guide',
  '/docs/academic',
  '/docs/campus-life',
  '/docs/community-notifications',
  '/docs/extensions',
  '/docs/settings-data',
  '/docs/troubleshooting',
  '/docs/developer',
  '/docs/architecture',
  '/docs/platform-tauri',
  '/docs/module-system',
  '/docs/build-release',
  '/docs/security-privacy',
  '/docs/reference',
];

const allDocsRoutes = [
  ...currentDocsRoutes,
  ...legacyPages.map(([, route]) => route),
  ...referenceRoutes.map(([route]) => route),
];

for (const route of allDocsRoutes) {
  expect(docsLayout.includes(route), `DocsLayout.tsx 交叉链接未覆盖文档路由: ${route}`);
}

for (const route of currentDocsRoutes) {
  expect(overview.includes(route), `Overview.tsx 文档导航未覆盖新路由: ${route}`);
}

for (const route of [
  '/docs/quick-start',
  '/docs/user-guide',
  '/docs/academic',
  '/docs/campus-life',
  '/docs/community-notifications',
  '/docs/extensions',
  '/docs/settings-data',
  '/docs/troubleshooting',
  '/docs/developer',
  '/docs/architecture',
  '/docs/platform-tauri',
  '/docs/module-system',
  '/docs/build-release',
  '/docs/security-privacy',
  '/docs/reference',
  '/docs/faq',
  '/docs/identity-oidc',
  '/docs/configuration',
]) {
  expect(SEARCH_INDEX.some(({ url }) => url === route), `站内搜索未覆盖新路由: ${route}`);
}

for (const { url } of SEARCH_INDEX) {
  const page = url === '/' ? 'src/app/page.tsx' : nextPageFor(url);
  expect(existsSync(path.join(root, page)), `搜索索引指向不存在的路由: ${url}`);
}

const exampleQueries = {
  OIDC: '/docs/identity-oidc',
  pkce: '/docs/identity-oidc',
  OCR: '/docs/configuration',
  成绩: '/docs/academic',
  成绩查询: '/docs/academic',
  课表: '/docs/academic',
  课表导出: '/docs/academic',
  安装: '/docs/quick-start',
  下载: '/releases',
  远程配置: '/docs/settings-data',
  云同步: '/docs/settings-data',
};
for (const [query, route] of Object.entries(exampleQueries)) {
  expect(searchSite(query).some(({ url }) => url === route), `关键词「${query}」无法找到 ${route}`);
}

const referenceIndex = read('src/views/docs/ReferenceIndex.tsx');
for (const term of ['交叉阅读矩阵', '旧版文档索引', 'Guide.tsx', 'Configuration.tsx', 'FAQ.tsx', 'Technical.tsx', 'More.tsx']) {
  expect(referenceIndex.includes(term), `ReferenceIndex.tsx 未覆盖交叉链接索引信息: ${term}`);
}

expect(!overview.includes('v1.2.5'), 'Overview.tsx 仍包含过期版本号 v1.2.5');

if (failures.length > 0) {
  console.error('docs IA contract failed:');
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exit(1);
}

console.log('docs IA contract passed');
