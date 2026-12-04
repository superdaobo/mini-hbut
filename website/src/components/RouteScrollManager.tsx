'use client';

import { useEffect, useLayoutEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

function scrollToHash(hash: string) {
  let id = hash.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    // 保留无法解码的片段，仍允许匹配原始的元素 ID。
  }
  const target = document.getElementById(id);
  if (!(target instanceof HTMLElement)) return false;

  const nav = document.querySelector('nav');
  const navOffset = nav instanceof HTMLElement ? nav.getBoundingClientRect().height + 24 : 24;
  const top = target.getBoundingClientRect().top + window.scrollY - navOffset;
  window.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
  return true;
}

export default function RouteScrollManager() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    if ('scrollRestoration' in window.history) {
      const previous = window.history.scrollRestoration;
      window.history.scrollRestoration = 'manual';
      return () => {
        window.history.scrollRestoration = previous;
      };
    }
    return undefined;
  }, []);

  useLayoutEffect(() => {
    let timer = 0;
    let frame = 0;

    const run = (attempt = 0) => {
      const { hash } = window.location;
      if (!hash) {
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
        return;
      }
      if (!scrollToHash(hash) && attempt < 30) {
        timer = window.setTimeout(() => run(attempt + 1), 120);
      }
    };

    const clearScheduledScroll = () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
    const scheduleScroll = () => {
      clearScheduledScroll();
      frame = requestAnimationFrame(() => run());
    };
    scheduleScroll();
    window.addEventListener('hashchange', scheduleScroll);
    window.addEventListener('popstate', scheduleScroll);

    return () => {
      clearScheduledScroll();
      window.removeEventListener('hashchange', scheduleScroll);
      window.removeEventListener('popstate', scheduleScroll);
    };
  }, [pathname, searchParams]);

  return null;
}
