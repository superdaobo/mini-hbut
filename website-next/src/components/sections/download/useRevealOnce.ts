'use client';

import { useEffect, useRef, useState } from 'react';

export type RevealPhase = 'idle' | 'hidden' | 'shown';

const REVEAL_TOP_BUFFER_PX = 80;
const VISIBILITY_CHECK_DELAY_MS = 500;
const SAFETY_FALLBACK_MS = 3500;

/**
 * 一次性入场：只有挂载时位于视口下方的元素才会先隐藏、接近视口时立即淡入。
 * 同时结合 IntersectionObserver（threshold: 0.02, rootMargin: '80px 0px -10px 0px'）、
 * 被动 scroll/resize/hashchange 监听与安全兜底，避免闪烁空白或滚动中卡在不可见状态。
 */
export function useRevealOnce<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [phase, setPhase] = useState<RevealPhase>('idle');

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const revealIfHidden = () => {
      setPhase((prev) => (prev === 'hidden' ? 'shown' : prev));
    };

    if (
      typeof IntersectionObserver === 'undefined' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      revealIfHidden();
      return;
    }

    const isNearOrAboveBottom = () => {
      const rect = el.getBoundingClientRect();
      return rect.top <= window.innerHeight + REVEAL_TOP_BUFFER_PX;
    };

    if (isNearOrAboveBottom()) {
      revealIfHidden();
      return;
    }

    setPhase('hidden');

    let finished = false;
    let observer: IntersectionObserver | null = null;
    let checkTimer: number | undefined;
    let fallbackTimer: number | undefined;

    function cleanup() {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      window.removeEventListener('scroll', onViewportChange);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('hashchange', onViewportChange);
      if (checkTimer !== undefined) window.clearTimeout(checkTimer);
      if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer);
    }

    function done() {
      if (finished) return;
      finished = true;
      cleanup();
      setPhase('shown');
    }

    function onViewportChange() {
      if (isNearOrAboveBottom()) done();
    }

    observer = new IntersectionObserver(
      (entries) => {
        if (
          entries.some(
            (entry) =>
              entry.isIntersecting ||
              entry.boundingClientRect.top <= window.innerHeight + REVEAL_TOP_BUFFER_PX,
          )
        ) {
          done();
        }
      },
      { rootMargin: '80px 0px -10px 0px', threshold: 0.02 },
    );
    observer.observe(el);

    window.addEventListener('scroll', onViewportChange, { passive: true });
    window.addEventListener('resize', onViewportChange, { passive: true });
    window.addEventListener('hashchange', onViewportChange, { passive: true });

    // 处理上方动态布局高度变化或 hash 跳转后的即时可见性检查
    checkTimer = window.setTimeout(onViewportChange, VISIBILITY_CHECK_DELAY_MS);
    // 终极安全阀：任何环境下都不允许下载区永久停留在不可见状态
    fallbackTimer = window.setTimeout(done, SAFETY_FALLBACK_MS);

    return cleanup;
  }, []);

  return { ref, phase };
}

/** 与 useRevealOnce 配套的类名（静态字符串，Tailwind 可扫描） */
export function revealClass(phase: RevealPhase): string {
  if (phase === 'hidden') return 'opacity-0 translate-y-4';
  if (phase === 'shown') {
    return 'opacity-100 translate-y-0 transition-[opacity,transform] duration-500 ease-out-expo';
  }
  return '';
}
