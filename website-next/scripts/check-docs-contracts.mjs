// Mini-HBUT 正式官网（website-next）自动化文档契约硬门禁。
//
// 守护维度：
// 1. 全站路由五方一致性：扫描 src/app 下全部 page.tsx 实际静态路由，断言与
//    docsNav.ts（侧栏 + 推荐阅读）、Overview.tsx（卡片）、ReferenceIndex.tsx（总表）、
//    searchIndex.ts（全站搜索索引）、public/sitemap.xml（站点地图）双向精确对齐、零死链；
// 2. GitHub Pages 子路径（/mini-hbut）防断链：严禁出现原生裸 <a href="/docs..."> 等站内根路径硬编码；
// 3. 受控仓库路径真实存在：提取 src/views/docs 下全部 TSX/TS 引用的仓库源码/脚本/配置/工作流路径，
//    结合仓库根目录执行 fs.existsSync 强校验（支持 {a,b} 枚举展开；若含 * 或 <...> 占位符则校验其真实父目录）；
// 4. 历史腐烂词与退役/敏感词黑名单：拦截已废弃框架、退役旧域名、错误端口与内部运维路径；
// 5. TOC 章节锚点唯一性：断言每篇文档内 <DocSection id="..."> 与静态 <h3 id="..."> 非空且页内唯一。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WEB_NEXT_ROOT = path.dirname(scriptsDir);
const DEFAULT_REPO_ROOT = path.dirname(DEFAULT_WEB_NEXT_ROOT);

/** 严禁再次回流进入官网文档与外围说明的历史错误词、退役地址与内部路径黑名单 */
export const BANNED_DOC_TERMS = [
  'RollRoll520',
  'Vant 4',
  'BuiltInMiniHbutApp',
  'base64 不是强加密',
  'Base64 编码字段',
  'VITE_DEV_PORT',
  ':15173',
  'PORT = 0',
  'xn--vhq74jc2fzpchter27a',
  'Capacitor',
  'background_fetch.ts',
  'http_server.rs',
  '1.94.167.18',
  '/volume1/',
  'fdl-student-auth:8000',
];

function walkFiles(dir, predicate) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, predicate));
    } else if (!predicate || predicate(full, entry.name)) {
      out.push(full);
    }
  }
  return out.sort();
}

function collectAppRoutes(appDir) {
  const routes = [];
  const walk = (dir, prefix = '') => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, `${prefix}/${entry.name}`);
      } else if (entry.name === 'page.tsx') {
        routes.push(prefix || '/');
      }
    }
  };
  walk(appDir);
  return routes.sort();
}

function diffSets(expected, actual) {
  const expSet = new Set(expected);
  const actSet = new Set(actual);
  return {
    missing: expected.filter((x) => !actSet.has(x)),
    extra: actual.filter((x) => !expSet.has(x)),
  };
}

function expandSimpleBraces(pattern) {
  const match = /\{([A-Za-z0-9_.,-]+)\}/.exec(pattern);
  if (!match || !match[1].includes(',')) return [pattern];
  const [full, inner] = match;
  return inner
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => pattern.replace(full, part));
}

/**
 * 提取文本中指向仓库受控目录的路径引用；支持单层 {a,b} 展开，若含通配符 * 或占位符 <id>，回退至确定性父目录校验。
 * 注意：仅匹配形如 <id> 的合法单段占位符，绝不吞入 </code> 等 HTML/JSX 闭合标签。
 */
export function extractControlledRepoPaths(text) {
  const re =
    /(?:^|[^A-Za-z0-9_/-])((?:apps\/client|website\/modules-src|website-next|scripts|crates|docs\/architecture|cloudflare|forum-backend|identity-platform|\.github\/workflows)\/(?:[A-Za-z0-9_.*{},-]|\/(?!>)|<[A-Za-z0-9_-]+>)*)/g;
  const results = new Set();
  for (const match of text.matchAll(re)) {
    const rawCandidate = match[1].replace(/[.,;:)）>`'"]+$/, '');
    for (let candidate of expandSimpleBraces(rawCandidate)) {
      const wildcardIdx = candidate.search(/[*<>{}]/);
      if (wildcardIdx >= 0) {
        const prefix = candidate.slice(0, wildcardIdx);
        const slashIdx = prefix.lastIndexOf('/');
        candidate = slashIdx >= 0 ? prefix.slice(0, slashIdx + 1) : prefix;
      }
      if (candidate) results.add(candidate);
    }
  }
  return [...results];
}

export function evaluateDocsContracts({
  repoRoot = DEFAULT_REPO_ROOT,
  webNextRoot = DEFAULT_WEB_NEXT_ROOT,
  summaryFile = process.env.GITHUB_STEP_SUMMARY || '',
} = {}) {
  const errors = [];
  const warnings = [];

  const appDir = path.join(webNextRoot, 'src', 'app');
  const docsViewsDir = path.join(webNextRoot, 'src', 'views', 'docs');
  const docsNavPath = path.join(webNextRoot, 'src', 'content', 'docsNav.ts');
  const docsFactsPath = path.join(webNextRoot, 'src', 'content', 'docsFacts.ts');
  const homeContentPath = path.join(webNextRoot, 'src', 'content', 'home.ts');
  const overviewPath = path.join(docsViewsDir, 'Overview.tsx');
  const refIndexPath = path.join(docsViewsDir, 'ReferenceIndex.tsx');
  const searchIndexPath = path.join(webNextRoot, 'src', 'views', '_parts', 'secondary', 'searchIndex.ts');
  const privacyPath = path.join(webNextRoot, 'src', 'views', 'Privacy.tsx');
  const sitemapPath = path.join(webNextRoot, 'public', 'sitemap.xml');

  const allRoutes = collectAppRoutes(appDir);
  const validRouteSet = new Set(allRoutes);
  const docRoutes = allRoutes.filter((r) => r === '/docs' || r.startsWith('/docs/'));
  const docSubRoutes = docRoutes.filter((r) => r !== '/docs');
  const searchableRoutes = allRoutes.filter((r) => r !== '/search');

  if (docRoutes.length === 0) {
    errors.push('未扫描到任何 /docs 静态路由（src/app/docs/**/page.tsx）');
    return { ok: false, errors, warnings, stats: {} };
  }

  // ── 1. 五方路由一致性校验 ──────────────────────────────────────────────
  if (fs.existsSync(docsNavPath)) {
    const navTxt = fs.readFileSync(docsNavPath, 'utf8');
    const navSplit =
      navTxt.split(/export const (?:defaultRecommendedDocs|recommendedReadingByPath)/)[0] || navTxt;
    const sidebarPaths = [...navSplit.matchAll(/path:\s*'(\/docs[^']*)'/g)].map((m) => m[1]);
    if (new Set(sidebarPaths).size !== sidebarPaths.length) {
      errors.push('docsNav.ts 侧栏 docsNavSections 存在重复路由条目');
    }
    const navDiff = diffSets(docRoutes, [...new Set(sidebarPaths)]);
    if (navDiff.missing.length || navDiff.extra.length) {
      errors.push(
        `docsNav.ts 侧栏与实际 /docs 路由不一致（缺失: ${JSON.stringify(navDiff.missing)}, 多余: ${JSON.stringify(navDiff.extra)}）`,
      );
    }

    for (const m of navTxt.matchAll(/path:\s*'(\/[^'#?]*)'/g)) {
      if (!validRouteSet.has(m[1])) {
        errors.push(`docsNav.ts 引用了不存在的站内路由 "${m[1]}"`);
      }
    }
    for (const m of navTxt.matchAll(/'(\/docs[^']*)':\s*\[/g)) {
      if (!validRouteSet.has(m[1])) {
        errors.push(`docsNav.ts recommendedReadingByPath 包含无效键 "${m[1]}"`);
      }
    }
  } else {
    errors.push('缺少 src/content/docsNav.ts');
  }

  if (fs.existsSync(overviewPath)) {
    const ovTxt = fs.readFileSync(overviewPath, 'utf8');
    const cardPaths = [...ovTxt.matchAll(/path:\s*'(\/docs[^']*)'/g)].map((m) => m[1]);
    if (new Set(cardPaths).size !== cardPaths.length) {
      errors.push('Overview.tsx 存在重复的子页导航卡片路由');
    }
    const ovDiff = diffSets(docSubRoutes, [...new Set(cardPaths)]);
    if (ovDiff.missing.length || ovDiff.extra.length) {
      errors.push(
        `Overview.tsx 卡片与 /docs/* 子路由不一致（缺失: ${JSON.stringify(ovDiff.missing)}, 多余: ${JSON.stringify(ovDiff.extra)}）`,
      );
    }
  } else {
    errors.push('缺少 src/views/docs/Overview.tsx');
  }

  if (fs.existsSync(refIndexPath)) {
    const refTxt = fs.readFileSync(refIndexPath, 'utf8');
    const rows = [...refTxt.matchAll(/\['([A-Za-z0-9_]+\.tsx)',\s*'(\/docs[^']*)'/g)];
    const refRoutes = rows.map((m) => m[2]);
    if (new Set(refRoutes).size !== refRoutes.length) {
      errors.push('ReferenceIndex.tsx 存在重复的文档路由映射行');
    }
    const refDiff = diffSets(docRoutes, [...new Set(refRoutes)]);
    if (refDiff.missing.length || refDiff.extra.length) {
      errors.push(
        `ReferenceIndex.tsx 与 /docs 路由不一致（缺失: ${JSON.stringify(refDiff.missing)}, 多余: ${JSON.stringify(refDiff.extra)}）`,
      );
    }
    for (const [, viewFile] of rows) {
      if (!fs.existsSync(path.join(docsViewsDir, viewFile))) {
        errors.push(`ReferenceIndex.tsx 映射的视图文件不存在: src/views/docs/${viewFile}`);
      }
    }
    for (const m of refTxt.matchAll(/\['([A-Za-z0-9_./-]+)',\s*'[^']+'\]/g)) {
      const p = m[1];
      if (!p.endsWith('.tsx') && !fs.existsSync(path.join(repoRoot, p))) {
        errors.push(`ReferenceIndex.tsx 受控源码路径不存在: ${p}`);
      }
    }
  }

  if (fs.existsSync(searchIndexPath)) {
    const searchTxt = fs.readFileSync(searchIndexPath, 'utf8');
    const searchUrls = [...searchTxt.matchAll(/url:\s*'([^']+)'/g)].map((m) => m[1]);
    if (new Set(searchUrls).size !== searchUrls.length) {
      errors.push('searchIndex.ts 存在重复的 url 条目');
    }
    const sDiff = diffSets(searchableRoutes, [...new Set(searchUrls)]);
    if (sDiff.missing.length || sDiff.extra.length) {
      errors.push(
        `searchIndex.ts 与全站可检索路由不一致（缺失: ${JSON.stringify(sDiff.missing)}, 多余: ${JSON.stringify(sDiff.extra)}）`,
      );
    }
  } else {
    errors.push('缺少 src/views/_parts/secondary/searchIndex.ts');
  }

  if (fs.existsSync(sitemapPath)) {
    const smTxt = fs.readFileSync(sitemapPath, 'utf8');
    const locs = [...smTxt.matchAll(/<loc>https:\/\/hbut\.6661111\.xyz([^<]*)<\/loc>/g)].map(
      (m) => m[1] || '/',
    );
    if (new Set(locs).size !== locs.length) {
      errors.push('public/sitemap.xml 存在重复的 <loc> 条目');
    }
    const smDiff = diffSets(allRoutes, [...new Set(locs)]);
    if (smDiff.missing.length || smDiff.extra.length) {
      errors.push(
        `public/sitemap.xml 与全站静态路由不一致（缺失: ${JSON.stringify(smDiff.missing)}, 多余: ${JSON.stringify(smDiff.extra)}）`,
      );
    }
  } else {
    errors.push('缺少 public/sitemap.xml');
  }

  // ── 2~5. 遍历文档视图校验 basePath 链接、仓库路径、锚点唯一性与禁用词 ──
  const docFiles = walkFiles(docsViewsDir, (_full, name) => /\.(ts|tsx)$/.test(name));
  let verifiedRepoPathCount = 0;

  for (const filePath of docFiles) {
    const relName = path.relative(webNextRoot, filePath).replace(/\\/g, '/');
    const txt = fs.readFileSync(filePath, 'utf8');

    // 禁止原生裸 <a href="/..."> 破坏 GitHub Pages /mini-hbut 子路径
    if (/<a\s+[^>]*href="\/(?!\/)/.test(txt)) {
      errors.push(`${relName} 含原生裸 <a href="/..."> 站内链接（会破坏 GitHub Pages /mini-hbut basePath，请改用 Link）`);
    }

    // 校验所有站内 href="/..." 目标存在
    for (const m of txt.matchAll(/href="(\/[^"#?]*)/g)) {
      const target = m[1] || '/';
      if (!validRouteSet.has(target)) {
        errors.push(`${relName} 包含断链站内路由 href="${target}"`);
      }
    }

    // 校验页内 <DocSection id="..."> 与静态 <h3 id="..."> 唯一性
    const secIds = [...txt.matchAll(/<DocSection[^>]*\sid="([^"]+)"/g)].map((m) => m[1]);
    const h3Ids = [...txt.matchAll(/<h3[^>]*\sid="([^"{]+)"/g)].map((m) => m[1]);
    const allIds = [...secIds, ...h3Ids];
    const seenIds = new Set();
    for (const id of allIds) {
      if (!id.trim()) {
        errors.push(`${relName} 存在空的章节锚点 id`);
      } else if (seenIds.has(id)) {
        errors.push(`${relName} 存在重复的页内章节锚点 id="${id}"`);
      }
      seenIds.add(id);
    }

    // 校验仓库受控路径在磁盘真实存在
    const repoPaths = extractControlledRepoPaths(txt);
    verifiedRepoPathCount += repoPaths.length;
    for (const rp of repoPaths) {
      if (!fs.existsSync(path.join(repoRoot, rp))) {
        errors.push(`${relName} 引用的仓库路径在磁盘不存在: "${rp}"`);
      }
    }
  }

  // ── 4B. 全站受控文档、下载说明与仓库根级门面文档禁用词扫描 ──────────────
  const bannedScanTargets = [
    ...docFiles,
    privacyPath,
    searchIndexPath,
    homeContentPath,
    docsNavPath,
    path.join(webNextRoot, 'src', 'components', 'sections', 'download', 'copy.ts'),
    path.join(webNextRoot, 'README.md'),
    path.join(webNextRoot, 'DESIGN.md'),
    path.join(repoRoot, 'README.md'),
    path.join(repoRoot, 'CONTRIBUTING.md'),
    path.join(repoRoot, 'SECURITY.md'),
  ].filter((p) => fs.existsSync(p));

  for (const targetPath of bannedScanTargets) {
    const relName = targetPath.startsWith(webNextRoot)
      ? path.relative(webNextRoot, targetPath).replace(/\\/g, '/')
      : path.relative(repoRoot, targetPath).replace(/\\/g, '/');
    const txt = fs.readFileSync(targetPath, 'utf8');
    for (const term of BANNED_DOC_TERMS) {
      if (txt.includes(term)) {
        errors.push(`${relName} 命中已退役或禁止出现的历史错误词: "${term}"`);
      }
    }
  }

  // ── 6. 单一事实源内部一致性检查（客户端版本差异仅作非阻塞提醒） ─────────
  if (fs.existsSync(docsFactsPath) && fs.existsSync(homeContentPath)) {
    const factsTxt = fs.readFileSync(docsFactsPath, 'utf8');
    const homeTxt = fs.readFileSync(homeContentPath, 'utf8');
    const verMatch = /version:\s*'([^']+)'/.exec(factsTxt);
    const tagMatch = /versionTag:\s*'([^']+)'/.exec(factsTxt);
    if (!verMatch || !tagMatch || tagMatch[1] !== `v${verMatch[1]}`) {
      errors.push('docsFacts.ts 中 PRODUCT_FACTS.version 与 versionTag 格式不一致');
    }
    if (!homeTxt.includes('PRODUCT_FACTS.versionTag')) {
      errors.push('home.ts 未同源引用 PRODUCT_FACTS.versionTag（禁止再次硬编码独立版本号）');
    }
    const clientPkgPath = path.join(repoRoot, 'apps', 'client', 'package.json');
    if (verMatch && fs.existsSync(clientPkgPath)) {
      const clientVer = JSON.parse(fs.readFileSync(clientPkgPath, 'utf8')).version;
      if (clientVer && clientVer !== verMatch[1]) {
        warnings.push(
          `docsFacts.ts 版本 (${verMatch[1]}) 与 apps/client/package.json (${clientVer}) 不同，发版后建议同步更新`,
        );
      }
    }
  } else {
    errors.push('缺少 src/content/docsFacts.ts 或 src/content/home.ts');
  }

  const ok = errors.length === 0;
  const stats = {
    totalAppRoutes: allRoutes.length,
    docRoutes: docRoutes.length,
    docFilesScanned: docFiles.length,
    verifiedRepoPathCount,
  };

  if (summaryFile) {
    const lines = [
      `### 官网文档契约门禁报告 (${ok ? '✅ PASS' : '❌ FAIL'})`,
      '',
      `- 全站静态路由数：\`${stats.totalAppRoutes}\`（含 \`/docs/**\` 共 \`${stats.docRoutes}\` 篇）`,
      `- 扫描文档组件数：\`${stats.docFilesScanned}\``,
      `- 校验通过仓库路径引用数：\`${stats.verifiedRepoPathCount}\``,
      '',
    ];
    if (warnings.length) {
      lines.push('#### 提示项', ...warnings.map((w) => `- ⚠️ ${w}`), '');
    }
    if (errors.length) {
      lines.push('#### 阻断违规项', ...errors.map((e) => `- ❌ ${e}`), '');
    }
    fs.appendFileSync(summaryFile, `${lines.join('\n')}\n`);
  }

  return { ok, errors, warnings, stats };
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (invokedDirectly) {
  const result = evaluateDocsContracts();
  console.log(
    `[DocsContract] routes=${result.stats.totalAppRoutes} (docs=${result.stats.docRoutes}), files=${result.stats.docFilesScanned}, repoPathsVerified=${result.stats.verifiedRepoPathCount}`,
  );
  for (const w of result.warnings) {
    console.warn(`[DocsContract][WARN] ${w}`);
  }
  if (!result.ok) {
    console.error(`[DocsContract] ❌ 发现 ${result.errors.length} 项文档契约违规：`);
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log('[DocsContract] ✅ 全部文档路由、源码路径、锚点与禁用词契约校验通过。');
}
