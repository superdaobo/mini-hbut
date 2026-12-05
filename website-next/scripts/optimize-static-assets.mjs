/**
 * 构建期静态资源自动化瘦身脚本（仅作用于 gitignored 的演示产物目录，绝不改写 git tracked 源码）。
 *
 * 职责：
 * 1. 清理 website-next/public/splash/app_icon.png 等历史遗留零引用死文件；
 * 2. 清理 website-next/public/app-demo/ 中未被引用的超大演示期死图（如 91 KB 原始 1024px app_icon.png 在
 *    网页演示构建若未被 HTML/JS/CSS 引用时自动剔除），以及缺失优化时在本地/CI 有 Pillow 环境下自动压降超大位图；
 * 3. 输出清晰的优化前后字节数日志，便于构建摘要追溯。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const webNextRoot = path.dirname(scriptsDir);
const appDemoDir = path.join(webNextRoot, 'public', 'app-demo');

const TEXT_EXTS = new Set(['.html', '.js', '.css', '.json', '.mjs']);

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function collectDemoTextCorpus(demoRoot) {
  const chunks = [];
  for (const file of walkFiles(demoRoot)) {
    if (TEXT_EXTS.has(path.extname(file).toLowerCase())) {
      chunks.push(fs.readFileSync(file, 'utf8'));
    }
  }
  return chunks.join('\n');
}

function tryOptimizeOversizedSplashWithPillow(splashDir) {
  const candidates = [
    { file: 'course_done_icon.webp', maxBytes: 15_000, maxWidth: 320, quality: 78 },
    { file: 'campus_illustration.webp', maxBytes: 24_000, maxWidth: 720, quality: 80 },
  ];
  const todo = candidates.filter((item) => {
    const full = path.join(splashDir, item.file);
    return fs.existsSync(full) && fs.statSync(full).size > item.maxBytes;
  });
  if (todo.length === 0) return 0;

  const pyCode = [
    'import json, os, sys',
    'from PIL import Image',
    'items = json.loads(sys.argv[1])',
    'saved = 0',
    'for it in items:',
    '    p = it["path"]',
    '    before = os.path.getsize(p)',
    '    im = Image.open(p)',
    '    w, h = im.size',
    '    if w > it["maxWidth"]:',
    '        nh = max(1, round(h * it["maxWidth"] / w))',
    '        im = im.resize((it["maxWidth"], nh), Image.Resampling.LANCZOS)',
    '    im.save(p, "WEBP", quality=it["quality"], method=6)',
    '    after = os.path.getsize(p)',
    '    saved += max(0, before - after)',
    '    print(f"[optimize-static-assets] compressed {os.path.basename(p)}: {before} -> {after} B")',
    'print(f"SAVED_BYTES={saved}")',
  ].join('\n');

  const payload = JSON.stringify(
    todo.map((item) => ({
      path: path.join(splashDir, item.file),
      maxWidth: item.maxWidth,
      quality: item.quality,
    })),
  );

  for (const pyBin of ['python3', 'python']) {
    try {
      const out = execFileSync(pyBin, ['-c', pyCode, payload], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      for (const line of out.split(/\r?\n/)) {
        if (line.startsWith('[optimize-static-assets]')) console.log(line);
      }
      const match = /SAVED_BYTES=(\d+)/.exec(out);
      return match ? Number(match[1]) : 0;
    } catch {
      // 当前环境无可用 python/Pillow 时安全跳过，后续预算硬门禁仍会兜底校验单文件上限
    }
  }
  return 0;
}

export function optimizeWebsiteStaticAssets({ webNextRootDir = webNextRoot } = {}) {
  const demoRoot = path.join(webNextRootDir, 'public', 'app-demo');
  const report = { removedFiles: [], savedBytes: 0 };

  // 1. 清理历史残留的零引用 public/splash/app_icon.png（gitignored）
  const legacySplashIcon = path.join(webNextRootDir, 'public', 'splash', 'app_icon.png');
  if (fs.existsSync(legacySplashIcon)) {
    const size = fs.statSync(legacySplashIcon).size;
    fs.unlinkSync(legacySplashIcon);
    report.removedFiles.push({ path: 'public/splash/app_icon.png', bytes: size });
    report.savedBytes += size;
  }

  if (!fs.existsSync(demoRoot)) {
    console.log('[optimize-static-assets] public/app-demo not found, skip demo optimization');
    return report;
  }

  // 2. 清理 app-demo/splash 中零引用的冗余大图（只删除明确未被任何构建产物引用的已知候选文件）
  const demoSplashDir = path.join(demoRoot, 'splash');
  if (fs.existsSync(demoSplashDir)) {
    const corpus = collectDemoTextCorpus(demoRoot);
    for (const orphanName of ['app_icon.webp', 'cas_bg.webp']) {
      const full = path.join(demoSplashDir, orphanName);
      if (fs.existsSync(full) && !corpus.includes(orphanName)) {
        const size = fs.statSync(full).size;
        fs.unlinkSync(full);
        report.removedFiles.push({ path: `public/app-demo/splash/${orphanName}`, bytes: size });
        report.savedBytes += size;
      }
    }

    // 3. 若构建产物中仍存在未压缩的超大 WebP 插图，尝试使用 Pillow 自动优化
    report.savedBytes += tryOptimizeOversizedSplashWithPillow(demoSplashDir);
  }

  if (report.removedFiles.length > 0 || report.savedBytes > 0) {
    console.log(
      `[optimize-static-assets] optimized demo static assets: removed ${report.removedFiles.length} orphan file(s), saved ${(report.savedBytes / 1024).toFixed(1)} KB`,
    );
  } else {
    console.log('[optimize-static-assets] static assets already optimal (0 bytes trimmed)');
  }
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  optimizeWebsiteStaticAssets();
}
