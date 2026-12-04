'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowUp } from 'lucide-react';

type TocItem = { id: string; text: string };

const CONTENT_ID = 'doc-content';
/** 固定导航 72px + 余量：标题越过这条线即视为「当前章节」 */
const ACTIVE_LINE = 120;

function sameItems(a: TocItem[], b: TocItem[]) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].id !== b[i].id || a[i].text !== b[i].text) return false;
  }
  return true;
}

function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function scrollToPageTop() {
  window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
}

/** 右侧辅助栏：本页目录（scrollspy）+ 阅读进度 + 返回顶部 */
export default function DocsToc({ pathname }: { pathname: string }) {
  const [items, setItems] = useState<TocItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);

  // 1) 路由变化后收集 #doc-content 内的 h2[id]；内容变化时（MutationObserver）重新收集
  useEffect(() => {
    const root = document.getElementById(CONTENT_ID);
    if (!root) {
      setItems([]);
      return;
    }
    let frame = 0;
    const collect = () => {
      const next = Array.from(root.querySelectorAll<HTMLHeadingElement>('h2[id]'))
        .map((el) => ({ id: el.id, text: (el.textContent ?? '').trim() }))
        .filter((it) => it.id && it.text);
      setItems((prev) => (sameItems(prev, next) ? prev : next));
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(collect);
    };
    collect();
    setActiveId(null);
    const mo = new MutationObserver(schedule);
    mo.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['id'] });
    return () => {
      cancelAnimationFrame(frame);
      mo.disconnect();
    };
  }, [pathname]);

  const computeActive = useCallback(() => {
    if (items.length === 0) {
      setActiveId(null);
      return;
    }
    const doc = document.documentElement;
    // 已滚到底部：高亮最后一个章节
    if (window.innerHeight + window.scrollY >= doc.scrollHeight - 4) {
      setActiveId(items[items.length - 1].id);
      return;
    }
    let current: string | null = items[0].id;
    for (const item of items) {
      const el = document.getElementById(item.id);
      if (!el) continue;
      if (el.getBoundingClientRect().top <= ACTIVE_LINE) current = item.id;
      else break;
    }
    setActiveId(current);
  }, [items]);

  // 2) Scrollspy：标题穿过视口上部区域时重新计算当前章节
  useEffect(() => {
    if (items.length === 0) return;
    const targets = items
      .map((it) => document.getElementById(it.id))
      .filter((el): el is HTMLElement => el !== null);
    if (targets.length === 0) return;
    const io = new IntersectionObserver(() => computeActive(), {
      rootMargin: '-72px 0px -55% 0px',
      threshold: [0, 1],
    });
    targets.forEach((el) => io.observe(el));
    computeActive();
    return () => io.disconnect();
  }, [items, computeActive]);

  // 3) 阅读进度（rAF 节流的 passive 滚动监听）；滚到底时补偿 scrollspy
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const doc = document.documentElement;
      const max = doc.scrollHeight - window.innerHeight;
      const ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      setProgress(Math.round(ratio * 100));
      if (max > 0 && window.scrollY >= max - 4 && items.length > 0) {
        setActiveId(items[items.length - 1].id);
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [items, pathname]);

  return (
    <div className="flex max-h-[calc(100svh-120px)] flex-col gap-8">
      {items.length > 0 ? (
        <nav aria-label="本页目录" className="min-h-0 overflow-y-auto overscroll-contain">
          <p className="text-[12.5px] font-medium leading-5 text-ink-subtle">本页目录</p>
          <ul className="mt-3 border-l border-black/[0.08]">
            {items.map((item) => {
              const active = item.id === activeId;
              return (
                <li key={item.id}>
                  <a
                    href={`#${item.id}`}
                    onClick={(e) => {
                      const target = document.getElementById(item.id);
                      if (target) {
                        e.preventDefault();
                        target.scrollIntoView({
                          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
                          block: 'start',
                        });
                        window.history.replaceState(window.history.state, '', `#${item.id}`);
                      }
                      setActiveId(item.id);
                    }}
                    aria-current={active ? 'location' : undefined}
                    className={`-ml-px block border-l py-1.5 pl-3.5 pr-1 text-[13.5px] leading-5 transition-colors duration-200 ${
                      active
                        ? 'border-blue-600 font-medium text-blue-600'
                        : 'border-transparent text-ink-muted hover:border-black/25 hover:text-ink'
                    }`}
                  >
                    {item.text}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>
      ) : null}

      <div className="shrink-0 border-t border-black/[0.08] pt-5">
        <div className="flex items-center justify-between text-[12.5px] leading-5 text-ink-subtle">
          <span id="docs-reading-progress-label">阅读进度</span>
          <span className="tabular-nums">{progress}%</span>
        </div>
        <div
          role="progressbar"
          aria-labelledby="docs-reading-progress-label"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          className="mt-2 h-[2px] w-full overflow-hidden rounded-full bg-black/[0.08]"
        >
          <div
            className="h-full w-full origin-left bg-blue-600 transition-transform duration-150 ease-out"
            style={{ transform: `scaleX(${progress / 100})` }}
          />
        </div>
        <button
          type="button"
          onClick={scrollToPageTop}
          className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-white px-3.5 py-1.5 text-[13px] font-medium text-ink shadow-[0_2px_6px_rgba(0,0,0,0.03)] transition-colors hover:border-blue-600 hover:text-blue-600"
        >
          <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
          返回顶部
        </button>
      </div>
    </div>
  );
}
