/**
 * 直接从 ../apps/client 源码构建 1:1 真实客户端离线演示包，输出到 website-next/public/app-demo/。
 * 同步前自动执行字体子集一致性检查（零 Python 依赖），构建后校验关键入口与字体相对路径。
 * 全程不修改 apps/client 与原 website 目录。
 *
 * 用法：npm run sync:app-demo
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const webNextRoot = path.dirname(scriptsDir);
const repoRoot = path.dirname(webNextRoot);
const clientDir = path.join(repoRoot, 'apps', 'client');
const outDir = path.join(webNextRoot, 'public', 'app-demo');

const isWin = process.platform === 'win32';
const npxBin = isWin ? 'npx.cmd' : 'npx';

function verifyClientFontSubset() {
  console.log('[sync-app-demo] checking Material Symbols font subset manifest...');
  execFileSync(process.execPath, ['scripts/build_font_subset.mjs', '--check'], {
    cwd: clientDir,
    stdio: 'inherit',
  });

  const manifestPath = path.join(clientDir, 'scripts', 'fonts', 'glyph-manifest.json');
  const fontPath = path.join(clientDir, 'public', 'fonts', 'material-symbols-outlined.subset.woff2');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`[sync-app-demo] missing glyph-manifest.json at ${manifestPath}`);
  }
  if (!fs.existsSync(fontPath)) {
    throw new Error(`[sync-app-demo] missing subset font at ${fontPath}`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const fontBuf = fs.readFileSync(fontPath);
  const actualSha = crypto.createHash('sha256').update(fontBuf).digest('hex');

  if (typeof manifest.fontBytes === 'number' && manifest.fontBytes !== fontBuf.length) {
    throw new Error(
      `[sync-app-demo] subset font size mismatch: manifest=${manifest.fontBytes} B, actual=${fontBuf.length} B. Run "npm run build:font-subset" in apps/client.`,
    );
  }
  if (typeof manifest.fontSha256 === 'string' && manifest.fontSha256 !== actualSha) {
    throw new Error(
      `[sync-app-demo] subset font sha256 mismatch: manifest=${manifest.fontSha256}, actual=${actualSha}. Run "npm run build:font-subset" in apps/client.`,
    );
  }
  console.log(
    `[sync-app-demo] font subset verified (${(fontBuf.length / 1024).toFixed(1)} KB, sha256=${actualSha.slice(0, 12)})`,
  );
}

verifyClientFontSubset();

console.log(`[sync-app-demo] building live Vue client from ${clientDir} -> ${outDir}`);

const viteArgs = [
  'vite',
  'build',
  '--config',
  'vite.website-demo.config.ts',
  '--outDir',
  outDir,
  '--emptyOutDir',
];

if (isWin) {
  execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', npxBin, ...viteArgs], {
    cwd: clientDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_WEBSITE_DEMO: '1',
      // 官网演示包始终走生产压缩口径，阻断 dev-build 顶层 MINI_HBUT_BUILD_PROFILE=dev-fast 透传导致关闭 minify 触发预算超标
      MINI_HBUT_BUILD_PROFILE: 'release',
    },
  });
} else {
  execFileSync(npxBin, viteArgs, {
    cwd: clientDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_WEBSITE_DEMO: '1',
      // 官网演示包始终走生产压缩口径，阻断 dev-build 顶层 MINI_HBUT_BUILD_PROFILE=dev-fast 透传导致关闭 minify 触发预算超标
      MINI_HBUT_BUILD_PROFILE: 'release',
    },
  });
}

// Vite multi-page 输出 app-demo.html，重命名为 index.html 便于 iframe 加载 /app-demo/index.html
const builtHtml = path.join(outDir, 'app-demo.html');
const indexHtml = path.join(outDir, 'index.html');
if (fs.existsSync(builtHtml)) {
  fs.renameSync(builtHtml, indexHtml);
}
if (!fs.existsSync(indexHtml)) {
  throw new Error(`[sync-app-demo] expected built entry ${indexHtml} was not produced`);
}

// 修复 Material Symbols CSS 绝对路径，兼容 /app-demo 与 GitHub Pages /mini-hbut/app-demo
const fontCss = path.join(outDir, 'fonts', 'material-symbols-outlined.css');
const fontWoff2 = path.join(outDir, 'fonts', 'material-symbols-outlined.subset.woff2');
if (!fs.existsSync(fontWoff2)) {
  throw new Error(`[sync-app-demo] expected subset font ${fontWoff2} missing from demo output`);
}
if (fs.existsSync(fontCss)) {
  const css = fs.readFileSync(fontCss, 'utf8');
  const fixed = css
    .replace(
      /url\(\s*['"]?\/fonts\/material-symbols-outlined\.subset\.woff2['"]?\s*\)/g,
      'url(./material-symbols-outlined.subset.woff2)',
    )
    .replace(
      /url\(\s*['"]?\.\/fonts\/material-symbols-outlined\.subset\.woff2['"]?\s*\)/g,
      'url(./material-symbols-outlined.subset.woff2)',
    );
  if (fixed !== css) fs.writeFileSync(fontCss, fixed, 'utf8');
  if (/url\(\s*['"]?\/fonts\//.test(fixed)) {
    throw new Error(`[sync-app-demo] residual absolute /fonts/ URL remains in ${fontCss}`);
  }
}

const manifest = {
  name: 'mini-hbut-website-next-app-demo',
  syncedAt: new Date().toISOString(),
  source: 'apps/client',
  offline: true,
  studentId: '2026000001',
};
fs.writeFileSync(path.join(outDir, 'demo-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

console.log('[sync-app-demo] synced 1:1 Vue client demo to website-next/public/app-demo');
