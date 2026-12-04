'use client';

import { useEffect, type ReactNode } from 'react';
import type Lenis from 'lenis';
import { BASE_PATH } from '@/lib/basePath';

/** 固定导航 72px + 16px 呼吸空间（与 globals.css 的 scroll-margin-top 保持一致） */
const NAV_OFFSET = 88;

/** 触发下载区提前预取最新稳定版元数据的全局事件名 */
export const PREFETCH_RELEASE_EVENT = 'mh:prefetch-release';

/** 通知折线以下下载区立即预取最新版本数据 */
export function dispatchPrefetchRelease(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PREFETCH_RELEASE_EVENT));
  }
}

/** 当前活动的 Lenis 实例（仅 pointer:fine 且未开启减少动态效果时按需动态加载） */
let lenis: Lenis | null = null;

/* ---------- Hero 测量完成信号：带 hash 首次进入时，等 Hero 定好布局再跳转 ---------- */
let heroMeasured = false;
let pendingAfterMeasure: (() => void) | null = null;

/** 由 HeroSection 在设备档位确定、布局稳定后调用 */
export function markHeroMeasured(): void {
  heroMeasured = true;
  const fn = pendingAfterMeasure;
  pendingAfterMeasure = null;
  if (fn) fn();
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 全宽章节自带充足顶部留白（pt-24/pt-28），跳至顶边 y=0 可让暗幕章节满屏接管顶栏 */
const FULL_BLEED_SECTION_IDS = new Set(['top', 'live-app', 'features', 'download', 'about']);

function scrollToIdImpl(id: string, immediate: boolean): void {
  if (/^download/i.test(id)) {
    dispatchPrefetchRelease();
  }
  if (typeof document === 'undefined') return;
  const el = document.getElementById(id);
  if (!el) return;
  const offset = FULL_BLEED_SECTION_IDS.has(id) ? 0 : -NAV_OFFSET;
  if (lenis) {
    lenis.resize();
    lenis.scrollTo(el, { offset, immediate });
    return;
  }
  // CSS 的 scroll-margin-top 已按普通锚点 / 全宽章节区分处理
  el.scrollIntoView({ behavior: immediate || prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
}

/** 平滑滚动到页面内某个 id（Navbar / Download / Hero 共用） */
export function scrollToId(id: string): void {
  scrollToIdImpl(id, false);
}

function isHomePath(pathname: string): boolean {
  const base = BASE_PATH.replace(/\/$/, '');
  return pathname === base || pathname === `${base}/` || pathname === `${base}/index.html`;
}

export default function SmoothScroll({ children }: { children: ReactNode }) {
  useEffect(() => {
    const reduced = prefersReducedMotion();
    const fine = window.matchMedia('(pointer: fine)').matches;

    /* ---------- Lenis（仅桌面精细指针设备按需动态加载，移动端 / 减动效 0 字节开销） ---------- */
    let disposed = false;
    let localLenis: Lenis | null = null;

    if (fine && !reduced) {
      void import('lenis')
        .then(({ default: LenisCtor }) => {
          if (disposed) return;
          const instance = new LenisCtor({ lerp: 0.1, smoothWheel: true, autoRaf: true });
          localLenis = instance;
          lenis = instance;
        })
        .catch(() => {
          // 动态加载失败时静默回退到浏览器原生滚动
        });
    }

    /* ---------- 首页内锚点点击：交给 scrollToId ---------- */
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest('a[href]');
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.target && anchor.target !== '_self') return;
      if (anchor.hasAttribute('download')) return;
      // SmartLink 自行管理菜单关闭与 rAF 延迟滚动，避免捕获阶段重复滚动及与 body 滚动锁定竞争
      if (anchor.hasAttribute('data-smart-link')) return;
      const raw = anchor.getAttribute('href') ?? '';
      if (!raw.includes('#')) return;

      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (!isHomePath(window.location.pathname) || !isHomePath(url.pathname)) return;

      let id = '';
      try {
        id = decodeURIComponent(url.hash.slice(1));
      } catch {
        return;
      }
      if (!id || !document.getElementById(id)) return;

      // 捕获阶段执行：Next <Link> 看到 defaultPrevented 后不会再做路由跳转
      e.preventDefault();
      scrollToIdImpl(id, false);
      if (window.location.hash !== url.hash) {
        window.history.replaceState(window.history.state, '', url.hash);
      }
    };
    document.addEventListener('click', onClick, true);

    /* ---------- 带 hash 首次进入：等 Hero 测量完再跳 ---------- */
    let hashTimer = 0;
    let hashDone = false;
    let initialId = '';
    try {
      initialId = decodeURIComponent(window.location.hash.slice(1));
    } catch {
      initialId = '';
    }
    if (initialId && initialId !== 'top') {
      const go = () => {
        if (hashDone) return;
        hashDone = true;
        window.clearTimeout(hashTimer);
        lenis?.resize();
        scrollToIdImpl(initialId, true);
      };
      if (heroMeasured) {
        go();
      } else {
        pendingAfterMeasure = go;
        hashTimer = window.setTimeout(() => {
          pendingAfterMeasure = null;
          go();
        }, 1200);
      }
    }

    return () => {
      disposed = true;
      document.removeEventListener('click', onClick, true);
      window.clearTimeout(hashTimer);
      pendingAfterMeasure = null;
      heroMeasured = false;
      if (localLenis) {
        localLenis.destroy();
        if (lenis === localLenis) lenis = null;
        localLenis = null;
      }
    };
  }, []);

  return <>{children}</>;
}
