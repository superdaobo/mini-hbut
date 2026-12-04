'use client';

import { useEffect, type ReactNode } from 'react';
import Lenis from 'lenis';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import 'lenis/dist/lenis.css';
import { BASE_PATH } from '@/lib/basePath';

if (typeof window !== 'undefined') {
  gsap.registerPlugin(ScrollTrigger);
}

/** 固定导航 72px + 16px 呼吸空间（与 globals.css 的 scroll-margin-top 保持一致） */
const NAV_OFFSET = 88;

/** 当前活动的 Lenis 实例（仅 pointer:fine 且未开启减少动态效果时存在） */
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

    /* ---------- Lenis（仅桌面指针设备） ---------- */
    let raf: ((time: number) => void) | null = null;
    if (fine && !reduced) {
      const instance = new Lenis({ lerp: 0.1, smoothWheel: true, autoRaf: false });
      lenis = instance;
      instance.on('scroll', ScrollTrigger.update);
      raf = (time: number) => {
        instance.raf(time * 1000);
      };
      gsap.ticker.add(raf);
      gsap.ticker.lagSmoothing(0);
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
        ScrollTrigger.refresh();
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
      document.removeEventListener('click', onClick, true);
      window.clearTimeout(hashTimer);
      pendingAfterMeasure = null;
      heroMeasured = false;
      if (raf) {
        gsap.ticker.remove(raf);
        gsap.ticker.lagSmoothing(500, 33);
      }
      if (lenis) {
        lenis.destroy();
        lenis = null;
      }
    };
  }, []);

  return <>{children}</>;
}
