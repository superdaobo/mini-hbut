'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ElementType, ReactNode } from 'react';

/**
 * Lusion 轻量一次性入场：opacity 0→1 + translateY 14px→0，0.55s cubic-bezier(0.4, 0, 0.1, 1)。
 * - SSR / 无 JS / prefers-reduced-motion：内容始终可见。
 * - 快速滚动保护：极低阈值 (0.02) + 预加载边距 + 700ms 兜底定时器，绝不留下空白区块。
 */

type RevealTag = 'div' | 'section' | 'article' | 'header' | 'footer' | 'li' | 'ul' | 'ol' | 'p' | 'span' | 'dl';

type RevealProps = {
  children: ReactNode;
  as?: RevealTag;
  /** 延迟（毫秒） */
  delay?: number;
  className?: string;
  style?: CSSProperties;
  id?: string;
};

type Phase = 'static' | 'hidden' | 'shown';

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

const EASE = 'cubic-bezier(0.4, 0, 0.1, 1)';
const FALLBACK_MS = 700;

export default function Reveal({ children, as = 'div', delay = 0, className, style, id }: RevealProps) {
  const ref = useRef<HTMLElement | null>(null);
  const [phase, setPhase] = useState<Phase>('static');

  // 挂载后（绘制前）判断是否位于视口下方，才进入隐藏等待态
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const rect = el.getBoundingClientRect();
    // 已经在视口内、接近视口或已被滚动越过的元素，保持直接可见
    if (rect.top < window.innerHeight + 80) return;

    setPhase('hidden');
  }, []);

  useEffect(() => {
    if (phase !== 'hidden') return;
    const el = ref.current;
    if (!el) return;

    let done = false;
    const reveal = () => {
      if (done) return;
      done = true;
      setPhase('shown');
    };

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting || entry.boundingClientRect.top < window.innerHeight + 80) {
            reveal();
            io.disconnect();
            break;
          }
        }
      },
      { threshold: 0.02, rootMargin: '80px 0px -10px 0px' },
    );

    io.observe(el);

    const fallbackTimer = window.setTimeout(() => {
      reveal();
      io.disconnect();
    }, FALLBACK_MS);

    return () => {
      io.disconnect();
      window.clearTimeout(fallbackTimer);
    };
  }, [phase]);

  let motionStyle: CSSProperties | undefined;
  if (phase === 'hidden') {
    motionStyle = { opacity: 0, transform: 'translate3d(0, 14px, 0)' };
  } else if (phase === 'shown') {
    motionStyle = {
      opacity: 1,
      transform: 'translate3d(0, 0, 0)',
      transition: `opacity 0.55s ${EASE} ${delay}ms, transform 0.55s ${EASE} ${delay}ms`,
    };
  }

  const Tag = as as ElementType;

  return (
    <Tag
      ref={ref}
      id={id}
      className={className}
      data-reveal={phase}
      style={motionStyle ? { ...style, ...motionStyle } : style}
    >
      {children}
    </Tag>
  );
}
