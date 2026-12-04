/**
 * 直接从 ../apps/client 源码构建 1:1 真实客户端离线演示包，输出到 website-next/public/app-demo/。
 * 全程不修改 apps/client 与原 website 目录。
 *
 * 用法：npm run sync:app-demo
 */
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
      MINI_HBUT_BUILD_PROFILE: process.env.MINI_HBUT_BUILD_PROFILE || 'standard',
    },
  });
} else {
  execFileSync(npxBin, viteArgs, {
    cwd: clientDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_WEBSITE_DEMO: '1',
      MINI_HBUT_BUILD_PROFILE: process.env.MINI_HBUT_BUILD_PROFILE || 'standard',
    },
  });
}

// Vite multi-page 输出 app-demo.html，重命名为 index.html 便于 iframe 加载 /app-demo/index.html
const builtHtml = path.join(outDir, 'app-demo.html');
const indexHtml = path.join(outDir, 'index.html');
if (fs.existsSync(builtHtml)) {
  fs.renameSync(builtHtml, indexHtml);
}

// 修复 Material Symbols CSS 绝对路径，兼容 /app-demo 与 GitHub Pages /mini-hbut/app-demo
const fontCss = path.join(outDir, 'fonts', 'material-symbols-outlined.css');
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
