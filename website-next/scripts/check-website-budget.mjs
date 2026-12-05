/**
 * 官网静态产物与 EdgeOne 缓存配置体积/安全硬门禁脚本。
 *
 * 检查维度：
 * 1. edgeone.json 合法性、规则上限（<=30）、静态资源 immutable 强缓存、HTML 协商缓存、
 *    8 个 /releases/* 滚动清单 no-store + CORS、/modules/* iframe 兼容头；
 * 2. 首页关键路径冷启动压缩传输预算（桌面 High 档含 3D + /app-demo 首屏 Brotli <= 750 KB，
 *    以及低配/移动端无 3D 档位与 Gzip 预算）；
 * 3. 单资源体积红线（字体、icon.svg、icon.png、favicon.ico、app-demo 首屏图标）；
 * 4. 首屏关键路径禁入重依赖（禁止 gsap/ScrollTrigger/@react-three/drei 解码器进入官网分片，
 *    禁止 markdown/KaTeX/全量 FontAwesome 进入 /app-demo 首屏入口与 Dashboard）。
 *
 * 输出：
 * - 控制台清晰分项摘要 + 自动追加 Markdown 体积报告到 $GITHUB_STEP_SUMMARY；
 * - 任一红线不达标即打印所有违规项并以退出码 1 阻断 PR / 部署。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const webNextRoot = path.dirname(scriptsDir);
const repoRoot = path.dirname(webNextRoot);

const DEFAULT_DIST_DIR = path.join(webNextRoot, 'dist');
const DEFAULT_EDGEONE_PATH = path.join(repoRoot, 'edgeone.json');
const DEFAULT_CONFIG_PATH = path.join(scriptsDir, 'budget-config.json');

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt', '.xml', '.mjs']);

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function measureFile(filePath) {
  const buf = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const compressible = COMPRESSIBLE_EXTS.has(ext);
  const gz = compressible ? zlib.gzipSync(buf, { level: 9 }).length : buf.length;
  const br = compressible
    ? zlib.brotliCompressSync(buf, {
        params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
      }).length
    : buf.length;
  return { raw: buf.length, gz, br };
}

function findHeaderMap(rule) {
  const map = new Map();
  if (!rule || !Array.isArray(rule.headers)) return map;
  for (const h of rule.headers) {
    if (h && typeof h.key === 'string' && typeof h.value === 'string') {
      map.set(h.key.toLowerCase(), h.value);
    }
  }
  return map;
}

export function validateEdgeOneConfig(edgeoneConfig, edgeonePolicy) {
  const errors = [];
  if (!edgeoneConfig || typeof edgeoneConfig !== 'object') {
    return ['edgeone.json 内容不是合法 JSON 对象'];
  }
  for (const field of ['installCommand', 'buildCommand', 'outputDirectory', 'nodeVersion']) {
    if (typeof edgeoneConfig[field] !== 'string' || !edgeoneConfig[field].trim()) {
      errors.push(`edgeone.json 缺少必需构建字段 "${field}"`);
    }
  }

  const rules = edgeoneConfig.headers;
  if (!Array.isArray(rules) || rules.length === 0) {
    errors.push('edgeone.json 缺少非空 "headers" 响应头规则数组');
    return errors;
  }

  const maxRules = edgeonePolicy?.maxHeaderRules ?? 30;
  if (rules.length > maxRules) {
    errors.push(`edgeone.json headers 规则条数 (${rules.length}) 超过 EdgeOne 上限 (${maxRules})`);
  }

  const ruleBySource = new Map();
  const indexBySource = new Map();
  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i];
    if (!rule || typeof rule.source !== 'string' || !rule.source.startsWith('/')) {
      errors.push(`edgeone.json headers[${i}].source 必须是以 "/" 开头的字符串`);
      continue;
    }
    const wildcardCount = (rule.source.match(/\*/g) || []).length;
    if (wildcardCount > 1) {
      errors.push(`edgeone.json headers[${i}].source ("${rule.source}") 含超过 1 个通配符 "*"，不符合 EdgeOne 约束`);
    }
    if (!Array.isArray(rule.headers) || rule.headers.length === 0) {
      errors.push(`edgeone.json headers[${i}] ("${rule.source}") 必须包含至少一条 header 键值`);
      continue;
    }
    for (const item of rule.headers) {
      if (!item || typeof item.key !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(item.key)) {
        errors.push(`edgeone.json "${rule.source}" 含非法 header key: ${JSON.stringify(item?.key)}`);
      }
      if (typeof item?.value !== 'string' || item.value.length === 0 || item.value.length > 1000) {
        errors.push(`edgeone.json "${rule.source}" header "${item?.key}" value 长度非法`);
      } else if (/[\u4e00-\u9fff]/.test(item.value)) {
        errors.push(`edgeone.json "${rule.source}" header "${item?.key}" value 不得包含中文字符`);
      }
    }
    ruleBySource.set(rule.source, findHeaderMap(rule));
    indexBySource.set(rule.source, i);
  }

  for (const src of edgeonePolicy?.requiredImmutableSources ?? []) {
    const hdr = ruleBySource.get(src);
    const cc = hdr?.get('cache-control') ?? '';
    if (!hdr) {
      errors.push(`edgeone.json 缺少不可变强缓存规则 "${src}"`);
    } else if (!/max-age=31536000/.test(cc) || !/\bimmutable\b/.test(cc)) {
      errors.push(`edgeone.json "${src}" Cache-Control 必须包含 max-age=31536000 与 immutable（当前: "${cc}"）`);
    }
  }

  for (const src of edgeonePolicy?.requiredRevalidateHtmlSources ?? []) {
    const hdr = ruleBySource.get(src);
    const cc = hdr?.get('cache-control') ?? '';
    if (!hdr) {
      errors.push(`edgeone.json 缺少 HTML 协商缓存规则 "${src}"`);
    } else if (!/max-age=0/.test(cc) || !/must-revalidate/.test(cc)) {
      errors.push(`edgeone.json "${src}" Cache-Control 必须包含 max-age=0 与 must-revalidate（当前: "${cc}"）`);
    }
    if (src === '/app-demo/index.html') {
      const xfo = (hdr?.get('x-frame-options') ?? '').toUpperCase();
      if (xfo === 'DENY') {
        errors.push('edgeone.json "/app-demo/index.html" 不得配置 X-Frame-Options: DENY（会阻断官网同源 iframe）');
      }
    }
  }

  for (const src of edgeonePolicy?.requiredNoStoreCorsSources ?? []) {
    const hdr = ruleBySource.get(src);
    if (!hdr) {
      errors.push(`edgeone.json 缺少滚动更新清单禁缓存规则 "${src}"`);
      continue;
    }
    const cc = hdr.get('cache-control') ?? '';
    const cdnCc = hdr.get('cdn-cache-control') ?? '';
    const acao = hdr.get('access-control-allow-origin') ?? '';
    if (!/no-store/.test(cc)) {
      errors.push(`edgeone.json "${src}" 必须配置 Cache-Control 含 no-store（当前: "${cc}"）`);
    }
    if (!/no-store/.test(cdnCc)) {
      errors.push(`edgeone.json "${src}" 必须配置 CDN-Cache-Control: no-store（当前: "${cdnCc}"）`);
    }
    if (acao !== '*') {
      errors.push(`edgeone.json "${src}" 必须配置 Access-Control-Allow-Origin: *（当前: "${acao}"）`);
    }
  }

  for (const src of edgeonePolicy?.requiredCorsSources ?? []) {
    const hdr = ruleBySource.get(src);
    if (!hdr || hdr.get('access-control-allow-origin') !== '*') {
      errors.push(`edgeone.json "${src}" 必须配置 Access-Control-Allow-Origin: *`);
    }
  }

  // EdgeOne Pages 按 headers 数组顺序自上而下合并，后匹配的同名 header 覆盖前者：
  // 精确特例规则必须排在对应通配规则之后，防止 /releases/* 的 max-age=600 反向覆盖 no-store。
  const precedenceChecks = [
    ...(edgeonePolicy?.requiredNoStoreCorsSources ?? []).map((specific) => ({
      wildcard: '/releases/*',
      specific,
    })),
    { wildcard: '/app-resources/*', specific: '/app-resources/dormitory/manifest.json' },
    { wildcard: '/modules/*', specific: '/modules/catalog.json' },
  ];
  for (const { wildcard, specific } of precedenceChecks) {
    if (indexBySource.has(wildcard) && indexBySource.has(specific)) {
      if (indexBySource.get(specific) < indexBySource.get(wildcard)) {
        errors.push(
          `edgeone.json 规则顺序错误: 特例 "${specific}" 必须排在通配 "${wildcard}" 之后，否则同名 Cache-Control 会被通配覆盖`,
        );
      }
    }
  }

  const modulesHdr = ruleBySource.get('/modules/*');
  if (modulesHdr) {
    const csp = modulesHdr.get('content-security-policy') ?? '';
    if (!csp.includes('frame-ancestors *')) {
      errors.push('edgeone.json "/modules/*" 必须保留 Content-Security-Policy: frame-ancestors *');
    }
  }

  return errors;
}

function collectCriticalAssets(distDir) {
  const indexHtmlPath = path.join(distDir, 'index.html');
  const appDemoHtmlPath = path.join(distDir, 'app-demo', 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error(`未找到官网首页静态产物: ${indexHtmlPath}`);
  }
  if (!fs.existsSync(appDemoHtmlPath)) {
    throw new Error(`未找到 /app-demo 入口产物: ${appDemoHtmlPath}`);
  }

  const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
  const appDemoHtml = fs.readFileSync(appDemoHtmlPath, 'utf8');

  // 解析首页入口脚本（排除现代浏览器不下载的 noModule polyfills）
  const nextScripts = [...indexHtml.matchAll(/<script[^>]*src="([^"]*\/_next\/static\/[^"]+)"[^>]*>/g)]
    .filter((m) => !/\bnomodule\b/i.test(m[0]))
    .map((m) => m[1].replace(/^.*?(\/_next\/static\/)/, '_next/static/'));

  const nextCss = [...indexHtml.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]*\/_next\/static\/[^"]+)"[^>]*>/g)]
    .map((m) => m[1].replace(/^.*?(\/_next\/static\/)/, '_next/static/'));

  const shellRelSet = new Set(['index.html', ...nextScripts, ...nextCss]);
  for (const staticIcon of ['icon.svg']) {
    if (fs.existsSync(path.join(distDir, staticIcon))) {
      shellRelSet.add(staticIcon);
    }
  }

  // 识别 3D 动态分片（含 Three.js / R3F / 冰川雕塑逻辑的异步 chunks）
  const chunksDir = path.join(distDir, '_next', 'static', 'chunks');
  const threeChunkRels = [];
  if (fs.existsSync(chunksDir)) {
    for (const file of fs.readdirSync(chunksDir)) {
      if (!file.endsWith('.js')) continue;
      const rel = `_next/static/chunks/${file}`;
      if (shellRelSet.has(rel)) continue;
      const content = fs.readFileSync(path.join(chunksDir, file), 'utf8');
      if (
        /WebGLRenderer|BufferGeometry|@react-three|createSculptureResources|IglooWorldCanvas|PMREMGenerator|createGlacialRidgeGeometry/.test(
          content,
        )
      ) {
        threeChunkRels.push(rel);
      }
    }
  }

  // 解析 /app-demo 首屏入口资源（index.html + modulepreload/script/stylesheet + 首屏 Dashboard + 字体与首屏图）
  const appEntryRels = new Set(['app-demo/index.html']);
  for (const m of appDemoHtml.matchAll(/(?:src|href)="\.\/([^"]+)"/g)) {
    appEntryRels.add(`app-demo/${m[1]}`);
  }
  const appAssetsDir = path.join(distDir, 'app-demo', 'assets');
  const appDemoDashboardRels = [];
  if (fs.existsSync(appAssetsDir)) {
    for (const file of fs.readdirSync(appAssetsDir)) {
      if (/^(Dashboard-|website-demo-fa-icons-|layout_collision_fx-|AppDetailModal-|school_website_embed-)/.test(file)) {
        appDemoDashboardRels.push(`app-demo/assets/${file}`);
      }
    }
  }
  for (const rel of appDemoDashboardRels) appEntryRels.add(rel);

  const fontAndSplashRels = [
    'app-demo/fonts/material-symbols-outlined.css',
    'app-demo/fonts/material-symbols-outlined.subset.woff2',
    'app-demo/splash/app_icon_sm.webp',
    'app-demo/splash/course_done_icon.webp',
  ].filter((rel) => fs.existsSync(path.join(distDir, rel)));
  // 若旧构建仍未切换至 app_icon_sm.webp，按实际引用兜底统计 app_icon.png 以便检出回退
  if (
    !fs.existsSync(path.join(distDir, 'app-demo/splash/app_icon_sm.webp')) &&
    fs.existsSync(path.join(distDir, 'app-demo/splash/app_icon.png'))
  ) {
    fontAndSplashRels.push('app-demo/splash/app_icon.png');
  }
  for (const rel of fontAndSplashRels) appEntryRels.add(rel);

  const measureGroup = (rels) => {
    const items = [];
    for (const rel of rels) {
      const full = path.join(distDir, rel);
      if (!fs.existsSync(full)) continue;
      items.push({ rel, ...measureFile(full) });
    }
    const totals = items.reduce(
      (acc, cur) => ({ raw: acc.raw + cur.raw, gz: acc.gz + cur.gz, br: acc.br + cur.br }),
      { raw: 0, gz: 0, br: 0 },
    );
    return { items, totals };
  };

  const shellGroup = measureGroup([...shellRelSet]);
  const threeGroup = measureGroup(threeChunkRels);
  const appDemoGroup = measureGroup([...appEntryRels]);

  return {
    indexHtml,
    appDemoHtml,
    shellGroup,
    threeGroup,
    appDemoGroup,
    totalsNo3d: {
      raw: shellGroup.totals.raw + appDemoGroup.totals.raw,
      gz: shellGroup.totals.gz + appDemoGroup.totals.gz,
      br: shellGroup.totals.br + appDemoGroup.totals.br,
    },
    totalsWith3d: {
      raw: shellGroup.totals.raw + threeGroup.totals.raw + appDemoGroup.totals.raw,
      gz: shellGroup.totals.gz + threeGroup.totals.gz + appDemoGroup.totals.gz,
      br: shellGroup.totals.br + threeGroup.totals.br + appDemoGroup.totals.br,
    },
  };
}

function scanForbiddenDependencies(distDir, analysis, config) {
  const violations = [];

  // 1. 扫描官网所有 _next/static/chunks/，防止重新引入 gsap / ScrollTrigger / @react-three/drei 解码器
  const chunksDir = path.join(distDir, '_next', 'static', 'chunks');
  const forbiddenWebsite = config.forbiddenWebsiteChunkPatterns ?? [];
  if (fs.existsSync(chunksDir) && forbiddenWebsite.length > 0) {
    for (const file of fs.readdirSync(chunksDir)) {
      if (!file.endsWith('.js')) continue;
      const content = fs.readFileSync(path.join(chunksDir, file), 'utf8');
      for (const pattern of forbiddenWebsite) {
        if (content.includes(pattern)) {
          violations.push(`官网产物 _next/static/chunks/${file} 命中首屏禁入重依赖 "${pattern}"`);
        }
      }
    }
  }

  // 2. 扫描 /app-demo 首屏关键路径：
  //    a) index.html 严禁预加载/直引 markdown / KaTeX / 全量 FontAwesome；
  //    b) 入口 JS/CSS 与 Dashboard chunk 严禁静态导入 markdown-*.js / fontawesome-*.css，
  //       亦严禁出现全量字体名 fa-solid-900 / KaTeX_Main 等（避免将惰性动态路由或 .markdown-preview 业务类名误判）。
  const forbiddenHtml = config.forbiddenAppDemoHtmlPatterns ?? [];
  for (const pattern of forbiddenHtml) {
    if (analysis.appDemoHtml.includes(pattern)) {
      violations.push(`/app-demo/index.html 命中首屏禁入重依赖 "${pattern}"`);
    }
  }

  const forbiddenDemo = config.forbiddenAppDemoEntryPatterns ?? [];
  for (const item of analysis.appDemoGroup.items) {
    if (!/\.(js|css)$/.test(item.rel) || item.rel.includes('website-demo-fa-icons-')) continue;
    const content = fs.readFileSync(path.join(distDir, item.rel), 'utf8');
    for (const pattern of forbiddenDemo) {
      if (content.includes(pattern)) {
        violations.push(`/app-demo 首屏入口 ${item.rel} 命中禁入重依赖 "${pattern}"`);
      }
    }
    if (item.rel.endsWith('.js')) {
      if (/from\s*["']\.\/(?:markdown|fontawesome)-[^"']+["']/.test(content)) {
        violations.push(`/app-demo 首屏入口 ${item.rel} 存在对 markdown/fontawesome 的顶层静态导入`);
      }
      if (/initMarkdownRuntime\s*\(\s*\d/.test(content)) {
        violations.push(`/app-demo 首屏入口 ${item.rel} 仍包含首屏同步预热 initMarkdownRuntime(<timeout>) 调用`);
      }
    }
  }

  return violations;
}

function checkSingleFileBudgets(distDir, budgets) {
  const violations = [];
  const checks = [];

  // 1. 所有 app-demo/fonts/*.woff2 字体体积上限
  const fontsDir = path.join(distDir, 'app-demo', 'fonts');
  if (fs.existsSync(fontsDir)) {
    for (const file of fs.readdirSync(fontsDir)) {
      if (!file.endsWith('.woff2')) continue;
      const full = path.join(fontsDir, file);
      const size = fs.statSync(full).size;
      checks.push({ label: `app-demo/fonts/${file}`, bytes: size, limit: budgets.maxSingleFontBytes });
      if (size > budgets.maxSingleFontBytes) {
        violations.push(
          `单字体文件 app-demo/fonts/${file} (${formatKb(size)}) 超过上限 (${formatKb(budgets.maxSingleFontBytes)})`,
        );
      }
    }
  }

  // 2. 官网关键单图标资产
  const namedChecks = [
    { rel: 'icon.svg', limit: budgets.maxWebsiteIconSvgBytes, label: 'icon.svg' },
    { rel: 'icon.png', limit: budgets.maxWebsiteIconPngBytes, label: 'icon.png' },
    { rel: 'favicon.ico', limit: budgets.maxFaviconIcoBytes, label: 'favicon.ico' },
    { rel: 'app-demo/splash/app_icon_sm.webp', limit: budgets.maxAppDemoHomeIconBytes, label: 'app-demo/splash/app_icon_sm.webp', optional: true },
  ];

  for (const item of namedChecks) {
    const full = path.join(distDir, item.rel);
    if (!fs.existsSync(full)) {
      if (!item.optional) {
        violations.push(`缺少关键官网静态图标产物: ${item.rel}`);
      }
      continue;
    }
    const size = fs.statSync(full).size;
    checks.push({ label: item.label, bytes: size, limit: item.limit });
    if (size > item.limit) {
      violations.push(`${item.label} (${formatKb(size)}) 超过单文件上限 (${formatKb(item.limit)})`);
    }
  }

  // 3. 禁止历史死文件 dist/splash/app_icon.png 回流
  if (fs.existsSync(path.join(distDir, 'splash', 'app_icon.png'))) {
    violations.push('发现历史零引用冗余文件 dist/splash/app_icon.png（请清理或检查 ensure-app-demo.mjs）');
  }

  return { checks, violations };
}

function buildMarkdownSummary({ analysis, singleFileChecks, budgets, edgeoneErrors, forbiddenErrors, allErrors }) {
  const statusBadge = allErrors.length === 0 ? '✅ PASS' : '❌ FAIL';
  const lines = [
    `## 官网体积预算与缓存门禁报告 (${statusBadge})`,
    '',
    '### 1. 首屏冷启动关键路径传输体积',
    '',
    '| 分组 | 文件数 | 原始体积 | Gzip 传输 | Brotli 传输 | 预算上限 | 状态 |',
    '|------|-------:|---------:|----------:|------------:|---------:|:----:|',
    `| 官网壳层（HTML/JS/CSS/Icon） | ${analysis.shellGroup.items.length} | ${formatKb(analysis.shellGroup.totals.raw)} | ${formatKb(analysis.shellGroup.totals.gz)} | ${formatKb(analysis.shellGroup.totals.br)} | — | — |`,
    `| 3D 动态分片（Three/R3F） | ${analysis.threeGroup.items.length} | ${formatKb(analysis.threeGroup.totals.raw)} | ${formatKb(analysis.threeGroup.totals.gz)} | ${formatKb(analysis.threeGroup.totals.br)} | — | — |`,
    `| /app-demo 首屏入口与 Dashboard | ${analysis.appDemoGroup.items.length} | ${formatKb(analysis.appDemoGroup.totals.raw)} | ${formatKb(analysis.appDemoGroup.totals.gz)} | ${formatKb(analysis.appDemoGroup.totals.br)} | — | — |`,
    `| **低配/移动端（无 3D）合计** | ${analysis.shellGroup.items.length + analysis.appDemoGroup.items.length} | ${formatKb(analysis.totalsNo3d.raw)} | ${formatKb(analysis.totalsNo3d.gz)} | **${formatKb(analysis.totalsNo3d.br)}** | ≤ ${formatKb(budgets.no3dFirstLoadBrotliMaxBytes)} (br) | ${analysis.totalsNo3d.br <= budgets.no3dFirstLoadBrotliMaxBytes ? '✅' : '❌'} |`,
    `| **桌面 High 档（全量 3D + 真机）合计** | ${analysis.shellGroup.items.length + analysis.threeGroup.items.length + analysis.appDemoGroup.items.length} | ${formatKb(analysis.totalsWith3d.raw)} | **${formatKb(analysis.totalsWith3d.gz)}** | **${formatKb(analysis.totalsWith3d.br)}** | ≤ ${formatKb(budgets.criticalFirstLoadBrotliMaxBytes)} (br) / ≤ ${formatKb(budgets.criticalFirstLoadGzipMaxBytes)} (gz) | ${analysis.totalsWith3d.br <= budgets.criticalFirstLoadBrotliMaxBytes && analysis.totalsWith3d.gz <= budgets.criticalFirstLoadGzipMaxBytes ? '✅' : '❌'} |`,
    '',
    '### 2. 单资源体积上限检查',
    '',
    '| 资源 | 当前大小 | 上限 | 状态 |',
    '|------|---------:|-----:|:----:|',
    ...singleFileChecks.map(
      (c) => `| \`${c.label}\` | ${formatKb(c.bytes)} | ≤ ${formatKb(c.limit)} | ${c.bytes <= c.limit ? '✅' : '❌'} |`,
    ),
    '',
    '### 3. EdgeOne 强缓存与首屏禁入重依赖门禁',
    '',
    `- \`edgeone.json\` 缓存与防回归规则：${edgeoneErrors.length === 0 ? '✅ 全部合规' : `❌ ${edgeoneErrors.length} 项违规`}`,
    `- 首屏禁入重依赖扫描（gsap / drei / markdown / KaTeX / 全量 FontAwesome）：${forbiddenErrors.length === 0 ? '✅ 零违规' : `❌ ${forbiddenErrors.length} 项违规`}`,
  ];

  if (allErrors.length > 0) {
    lines.push('', '### ❌ 阻断原因', '', ...allErrors.map((e) => `- ${e}`));
  }

  lines.push('');
  return lines.join('\n');
}

export function evaluateWebsiteBudget({
  distDir = DEFAULT_DIST_DIR,
  edgeonePath = DEFAULT_EDGEONE_PATH,
  configPath = DEFAULT_CONFIG_PATH,
  summaryFile = process.env.GITHUB_STEP_SUMMARY,
} = {}) {
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const budgets = config.budgets;
  const allErrors = [];

  let edgeoneErrors = [];
  if (!fs.existsSync(edgeonePath)) {
    edgeoneErrors = [`未找到 EdgeOne 配置文件: ${edgeonePath}`];
  } else {
    try {
      const edgeoneConfig = JSON.parse(fs.readFileSync(edgeonePath, 'utf8'));
      edgeoneErrors = validateEdgeOneConfig(edgeoneConfig, config.edgeone);
    } catch (err) {
      edgeoneErrors = [`edgeone.json JSON 解析失败: ${err.message}`];
    }
  }
  allErrors.push(...edgeoneErrors);

  const analysis = collectCriticalAssets(distDir);

  if (analysis.totalsWith3d.br > budgets.criticalFirstLoadBrotliMaxBytes) {
    allErrors.push(
      `桌面 High 档首屏 Brotli 总传输 (${formatKb(analysis.totalsWith3d.br)}) 超过预算上限 (${formatKb(budgets.criticalFirstLoadBrotliMaxBytes)})`,
    );
  }
  if (analysis.totalsWith3d.gz > budgets.criticalFirstLoadGzipMaxBytes) {
    allErrors.push(
      `桌面 High 档首屏 Gzip 总传输 (${formatKb(analysis.totalsWith3d.gz)}) 超过预算上限 (${formatKb(budgets.criticalFirstLoadGzipMaxBytes)})`,
    );
  }
  if (analysis.totalsNo3d.br > budgets.no3dFirstLoadBrotliMaxBytes) {
    allErrors.push(
      `低配/移动端（无 3D）首屏 Brotli 总传输 (${formatKb(analysis.totalsNo3d.br)}) 超过预算上限 (${formatKb(budgets.no3dFirstLoadBrotliMaxBytes)})`,
    );
  }

  const singleFileResult = checkSingleFileBudgets(distDir, budgets);
  allErrors.push(...singleFileResult.violations);

  const forbiddenErrors = scanForbiddenDependencies(distDir, analysis, config);
  allErrors.push(...forbiddenErrors);

  const markdown = buildMarkdownSummary({
    analysis,
    singleFileChecks: singleFileResult.checks,
    budgets,
    edgeoneErrors,
    forbiddenErrors,
    allErrors,
  });

  if (summaryFile) {
    fs.appendFileSync(summaryFile, `${markdown}\n`, 'utf8');
  }

  return {
    ok: allErrors.length === 0,
    errors: allErrors,
    analysis,
    singleFileChecks: singleFileResult.checks,
    markdown,
  };
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--dist' && argv[i + 1]) args.distDir = path.resolve(argv[++i]);
    else if (token === '--edgeone' && argv[i + 1]) args.edgeonePath = path.resolve(argv[++i]);
    else if (token === '--config' && argv[i + 1]) args.configPath = path.resolve(argv[++i]);
    else if (token === '--summary-file' && argv[i + 1]) args.summaryFile = path.resolve(argv[++i]);
    else if (token === '--validate-edgeone-only') args.validateEdgeOneOnly = true;
  }
  return args;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.validateEdgeOneOnly) {
    const config = JSON.parse(fs.readFileSync(cli.configPath ?? DEFAULT_CONFIG_PATH, 'utf8'));
    const edgeonePath = cli.edgeonePath ?? DEFAULT_EDGEONE_PATH;
    const edgeoneConfig = JSON.parse(fs.readFileSync(edgeonePath, 'utf8'));
    const errors = validateEdgeOneConfig(edgeoneConfig, config.edgeone);
    if (errors.length > 0) {
      console.error('[check-website-budget] edgeone.json validation FAILED:');
      for (const e of errors) console.error(`  - ${e}`);
      process.exit(1);
    }
    console.log(`[check-website-budget] edgeone.json validation PASSED (${edgeoneConfig.headers.length} header rules)`);
    process.exit(0);
  }

  const result = evaluateWebsiteBudget(cli);
  console.log(result.markdown);
  if (!result.ok) {
    console.error(`[check-website-budget] FAILED with ${result.errors.length} violation(s).`);
    process.exit(1);
  }
  console.log('[check-website-budget] PASSED all website payload & cache budget gates.');
}
