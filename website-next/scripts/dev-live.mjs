/**
 * 实时联动开发模式（npm run dev:live）：
 * 1. 启动 apps/client 的 Vite 开发服务器（http://localhost:1421/app-demo.html，VITE_WEBSITE_DEMO=1）
 * 2. 启动 website-next 的 Next.js 开发服务器（http://localhost:3001），并把官网内嵌手机直连到 Vite HMR
 *
 * 效果：在 apps/client/src 修改任意软件页面代码，官网手机里的界面毫秒级热更新，真正 1:1 实时同步。
 */
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const webNextRoot = path.dirname(scriptsDir);
const repoRoot = path.dirname(webNextRoot);
const clientDir = path.join(repoRoot, 'apps', 'client');

const isWin = process.platform === 'win32';
const DEMO_PORT = process.env.APP_DEMO_PORT || '1421';
const WEB_PORT = process.env.PORT || '3001';
const LIVE_DEMO_URL = `http://localhost:${DEMO_PORT}/app-demo.html`;

function spawnCmd(cmd, args, opts) {
  if (isWin) {
    return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmd, ...args], opts);
  }
  return spawn(cmd, args, opts);
}

console.log(`[dev:live] Starting real Mini-HBUT Vue client HMR server on ${LIVE_DEMO_URL}`);
const viteProc = spawnCmd(
  isWin ? 'npx.cmd' : 'npx',
  ['vite', '--config', 'vite.website-demo.config.ts', '--port', DEMO_PORT, '--strictPort'],
  {
    cwd: clientDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_WEBSITE_DEMO: '1',
    },
  },
);

console.log(`[dev:live] Starting website-next on http://localhost:${WEB_PORT} (synced to ${LIVE_DEMO_URL})`);
const nextProc = spawnCmd(isWin ? 'npx.cmd' : 'npx', ['next', 'dev', '-p', WEB_PORT], {
  cwd: webNextRoot,
  stdio: 'inherit',
  env: {
    ...process.env,
    NEXT_PUBLIC_APP_DEMO_URL: LIVE_DEMO_URL,
  },
});

const shutdown = (code = 0) => {
  try {
    viteProc.kill();
  } catch {
    // ignore
  }
  try {
    nextProc.kill();
  } catch {
    // ignore
  }
  process.exit(code);
};

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
viteProc.on('exit', (code) => {
  if (code && code !== 0) console.warn(`[dev:live] Vite demo server exited with code ${code}`);
});
nextProc.on('exit', (code) => shutdown(code ?? 0));
