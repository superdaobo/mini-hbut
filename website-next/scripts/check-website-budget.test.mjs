import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateWebsiteBudget, validateEdgeOneConfig } from './check-website-budget.mjs';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.dirname(path.dirname(scriptsDir));
const realEdgeOnePath = path.join(repoRoot, 'edgeone.json');
const realConfigPath = path.join(scriptsDir, 'budget-config.json');

function createFixtureDist(overrides = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'website-budget-test-'));
  const write = (rel, content) => {
    const full = path.join(tmpDir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };

  write(
    'index.html',
    overrides.indexHtml ??
      '<!doctype html><html><head><link rel="stylesheet" href="/_next/static/css/app.css"><script src="/_next/static/chunks/main.js"></script><script src="/_next/static/chunks/polyfills.js" noModule=""></script></head><body>ok</body></html>',
  );
  write('_next/static/css/app.css', overrides.nextCss ?? 'body{margin:0;color:#111}');
  write('_next/static/chunks/main.js', overrides.nextMainJs ?? 'console.log("main");');
  write('_next/static/chunks/polyfills.js', '/* nomodule polyfills */'.repeat(10000));
  write('_next/static/chunks/three-scene.js', overrides.threeJs ?? 'export function WebGLRenderer(){return 1}');
  write('icon.svg', overrides.iconSvg ?? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><path d="M0 0h10v10z"/></svg>');
  write('icon.png', overrides.iconPng ?? Buffer.alloc(4096, 1));
  write('favicon.ico', overrides.faviconIco ?? Buffer.alloc(4096, 2));

  write(
    'app-demo/index.html',
    overrides.appDemoHtml ??
      '<!doctype html><html><head><script type="module" src="./assets/app-demo-ok.js"></script><link rel="stylesheet" href="./assets/app-demo-ok.css"></head><body><div id="app"></div></body></html>',
  );
  write('app-demo/assets/app-demo-ok.js', overrides.appDemoJs ?? 'export const boot=1;');
  write('app-demo/assets/app-demo-ok.css', overrides.appDemoCss ?? '.app{display:block}');
  write('app-demo/assets/Dashboard-ok.js', overrides.dashboardJs ?? 'export const dash=1;');
  write('app-demo/fonts/material-symbols-outlined.css', '@font-face{src:url(./material-symbols-outlined.subset.woff2)}');
  write('app-demo/fonts/material-symbols-outlined.subset.woff2', overrides.fontBuf ?? Buffer.alloc(36_000, 3));
  write('app-demo/splash/app_icon_sm.webp', overrides.appIconSm ?? Buffer.alloc(3_500, 4));
  write('app-demo/splash/course_done_icon.webp', Buffer.alloc(5_000, 5));

  if (overrides.extraFiles) {
    for (const [rel, content] of Object.entries(overrides.extraFiles)) {
      write(rel, content);
    }
  }
  return tmpDir;
}

test('仓库根 edgeone.json 通过全部强缓存、HTML 协商缓存与防回归规则校验', () => {
  const config = JSON.parse(fs.readFileSync(realConfigPath, 'utf8'));
  const edgeone = JSON.parse(fs.readFileSync(realEdgeOnePath, 'utf8'));
  const errors = validateEdgeOneConfig(edgeone, config.edgeone);
  assert.deepEqual(errors, []);
  assert.ok(edgeone.headers.length <= 30, '规则数不得超过 EdgeOne 30 条上限');
});

test('符合预算与缓存规范的静态产物全部通过并写出 Markdown 摘要', () => {
  const distDir = createFixtureDist();
  const summaryFile = path.join(distDir, 'summary.md');
  try {
    const res = evaluateWebsiteBudget({
      distDir,
      edgeonePath: realEdgeOnePath,
      configPath: realConfigPath,
      summaryFile,
    });
    assert.equal(res.ok, true, `unexpected errors: ${res.errors.join('; ')}`);
    assert.ok(fs.existsSync(summaryFile));
    const md = fs.readFileSync(summaryFile, 'utf8');
    assert.match(md, /官网体积预算与缓存门禁报告 \(✅ PASS\)/);
  } finally {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
});

test('单字体突破 60 KB 上限时硬门禁明确阻断', () => {
  const distDir = createFixtureDist({ fontBuf: Buffer.alloc(393_364, 9) });
  try {
    const res = evaluateWebsiteBudget({ distDir, edgeonePath: realEdgeOnePath, configPath: realConfigPath });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('单字体文件')));
  } finally {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
});

test('官网首屏突破 Brotli 750 KB 总传输预算时硬门禁明确阻断', () => {
  // 不可压缩伪随机字节确保 Brotli 后仍远超 750 KB
  const randomBuf = Buffer.alloc(820_000);
  for (let i = 0; i < randomBuf.length; i += 1) randomBuf[i] = (i * 1103515245 + 12345) & 0xff;
  const distDir = createFixtureDist({
    extraFiles: { 'app-demo/splash/course_done_icon.webp': randomBuf },
  });
  try {
    const res = evaluateWebsiteBudget({ distDir, edgeonePath: realEdgeOnePath, configPath: realConfigPath });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('首屏 Brotli 总传输')));
  } finally {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
});

test('首屏违规引入 gsap / @react-three/drei / markdown / fa-solid-900 时硬门禁明确阻断', () => {
  const distDir = createFixtureDist({
    nextMainJs: 'import { ScrollTrigger } from "gsap";',
    appDemoHtml:
      '<!doctype html><html><head><link rel="modulepreload" href="./assets/markdown-abc.js"><script type="module" src="./assets/app-demo-ok.js"></script></head><body></body></html>',
    appDemoJs: 'import { x } from "./markdown-abc.js"; const font = "fa-solid-900.woff2";',
  });
  try {
    const res = evaluateWebsiteBudget({ distDir, edgeonePath: realEdgeOnePath, configPath: realConfigPath });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('ScrollTrigger')));
    assert.ok(res.errors.some((e) => e.includes('markdown-')));
    assert.ok(res.errors.some((e) => e.includes('顶层静态导入')));
    assert.ok(res.errors.some((e) => e.includes('fa-solid-900')));
  } finally {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
});

test('edgeone.json 缺强缓存、缺 /releases no-store、超 30 条规则或含中文值时全部阻断', () => {
  const config = JSON.parse(fs.readFileSync(realConfigPath, 'utf8'));
  const broken = {
    installCommand: 'echo skip',
    buildCommand: 'echo skip',
    outputDirectory: '.',
    nodeVersion: '22.17.1',
    headers: [
      { source: '/_next/static/*', headers: [{ key: 'Cache-Control', value: 'public, max-age=0' }] },
      { source: '/app-demo/index.html', headers: [{ key: 'X-Frame-Options', value: 'DENY' }] },
      { source: '/bad/*', headers: [{ key: 'X-Note', value: '不允许中文' }] },
      ...Array.from({ length: 29 }, (_, idx) => ({
        source: `/extra-${idx}/*`,
        headers: [{ key: 'Cache-Control', value: 'public, max-age=60' }],
      })),
    ],
  };
  const errors = validateEdgeOneConfig(broken, config.edgeone);
  assert.ok(errors.some((e) => e.includes('超过 EdgeOne 上限')));
  assert.ok(errors.some((e) => e.includes('不得包含中文字符')));
  assert.ok(errors.some((e) => e.includes('X-Frame-Options: DENY')));
  assert.ok(errors.some((e) => e.includes('stable-latest.json')));
});

test('edgeone.json 特例规则排在通配规则之前时硬门禁明确阻断', () => {
  const config = JSON.parse(fs.readFileSync(realConfigPath, 'utf8'));
  const edgeone = JSON.parse(fs.readFileSync(realEdgeOnePath, 'utf8'));
  const wildcardIdx = edgeone.headers.findIndex((r) => r.source === '/releases/*');
  const [wildcardRule] = edgeone.headers.splice(wildcardIdx, 1);
  edgeone.headers.push(wildcardRule);
  const errors = validateEdgeOneConfig(edgeone, config.edgeone);
  assert.ok(errors.some((e) => e.includes('规则顺序错误') && e.includes('/releases/stable-latest.json')));
});
