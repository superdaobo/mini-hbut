/**
 * 轻量预检脚本（供 npm run dev 自动调用）：
 * 1. 确保 website-next/public/icon.png 同步自 apps/client 最新图形化 "M" 图标（不再使用旧校徽）。
 * 2. 若 website-next/public/app-demo/index.html 尚不存在，自动从 ../website/public/app-demo 只读复制到本目录，
 *    使 npm run dev 开箱即可直接加载真实 Vue 3 客户端演示。
 * 全程只读源目录，不修改 ../website 或 ../apps/client。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const webNextRoot = path.dirname(scriptsDir);
const repoRoot = path.dirname(webNextRoot);

const newMIconSrc = path.join(repoRoot, 'apps', 'client', 'public', 'splash', 'app_icon.png');
const iconDest = path.join(webNextRoot, 'public', 'icon.png');
const splashIconDest = path.join(webNextRoot, 'public', 'splash', 'app_icon.png');
const oldDemoSrc = path.join(repoRoot, 'website', 'public', 'app-demo');
const demoDest = path.join(webNextRoot, 'public', 'app-demo');
const oldAppResSrc = path.join(repoRoot, 'website', 'public', 'app-resources');
const appResDest = path.join(webNextRoot, 'public', 'app-resources');

try {
  if (fs.existsSync(newMIconSrc)) {
    fs.mkdirSync(path.dirname(iconDest), { recursive: true });
    fs.copyFileSync(newMIconSrc, iconDest);
    fs.mkdirSync(path.dirname(splashIconDest), { recursive: true });
    fs.copyFileSync(newMIconSrc, splashIconDest);
  }
} catch (err) {
  console.warn('[ensure-app-demo] icon sync skipped:', err?.message ?? err);
}

try {
  // 保障原生 App 依赖的线上静态资源（如宿舍数据 manifest）在构建产物中始终存在
  const manifestDest = path.join(appResDest, 'dormitory', 'manifest.json');
  if (!fs.existsSync(manifestDest) && fs.existsSync(oldAppResSrc)) {
    fs.cpSync(oldAppResSrc, appResDest, { recursive: true, force: true });
    console.log('[ensure-app-demo] synced app-resources to website-next/public/app-resources');
  }
} catch (err) {
  console.warn('[ensure-app-demo] app-resources sync skipped:', err?.message ?? err);
}

try {
  const destIndex = path.join(demoDest, 'index.html');
  const srcIndex = path.join(oldDemoSrc, 'index.html');
  if (!fs.existsSync(destIndex) && fs.existsSync(srcIndex)) {
    fs.cpSync(oldDemoSrc, demoDest, { recursive: true, force: true });
    console.log('[ensure-app-demo] synced real app-demo bundle to website-next/public/app-demo');
  }
} catch (err) {
  console.warn('[ensure-app-demo] app-demo sync skipped:', err?.message ?? err);
}
