/**
 * 1:1 真实软件演示（apps/client）的链接解析与跨区块跳转事件总线。
 *
 * - 开发联动模式（npm run dev:live）：NEXT_PUBLIC_APP_DEMO_URL 指向 Vite HMR 服务
 *   (http://localhost:1421/app-demo.html)，修改 apps/client 任意 Vue 文件毫秒级热更新。
 * - 默认 / 静态导出模式：加载 public/app-demo/index.html（由 npm run sync:app-demo 直接从 apps/client 编译）。
 */
import { withBase } from '@/lib/basePath';
import { scrollToId } from '@/components/SmoothScroll';

/** apps/client/src/utils/test_account.js 中的演示学号（用于真实 hash 路由 #/<sid>/<view>） */
export const LIVE_APP_STUDENT_ID = '2026000001';

export type LiveAppViewId =
  | 'home'
  | 'schedule'
  | 'grades'
  | 'exams'
  | 'electricity'
  | 'classroom'
  | 'notifications'
  | 'campus_code'
  | 'ranking'
  | 'settings';

export function isLiveHmrMode(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_APP_DEMO_URL?.trim());
}

export function resolveLiveAppBaseUrl(): string {
  const envUrl = process.env.NEXT_PUBLIC_APP_DEMO_URL?.trim();
  if (envUrl) return envUrl;
  return withBase('/app-demo/index.html');
}

export function buildLiveAppHash(view: LiveAppViewId): string {
  return view === 'home' ? `#/${LIVE_APP_STUDENT_ID}` : `#/${LIVE_APP_STUDENT_ID}/${view}`;
}

export function buildLiveAppUrl(view: LiveAppViewId): string {
  const base = resolveLiveAppBaseUrl().replace(/#.*$/, '');
  return `${base}${buildLiveAppHash(view)}`;
}

/* ---------- 跨区块事件总线：点击功能卡 → 滚到真机舞台并立即切到对应真实页面 ---------- */
type ViewListener = (view: LiveAppViewId) => void;
const listeners = new Set<ViewListener>();

export function subscribeLiveAppView(fn: ViewListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function jumpToLiveAppView(view: LiveAppViewId): void {
  for (const fn of listeners) {
    fn(view);
  }
  scrollToId('live-app');
}
