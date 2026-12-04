'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, ChevronRight, PanelLeft, X } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import { DocCard, DocCardGrid } from '@/components/docs/Doc';
import DocsSidebarNav from '@/components/docs/DocsSidebarNav';
import DocsToc, { scrollToPageTop } from '@/components/docs/DocsToc';
import {
  DOCS_REPO_URL,
  findCurrentPage,
  getAdjacentPages,
  getRecommendedDocs,
  normalizeDocsPath,
} from '@/content/docsNav';

const DRAWER_ID = 'docs-drawer';
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * 文档外壳：顶部导航 + 左侧分组导航 + 正文（.doc-prose）+ 右侧本页目录。
 * - ≥1024px 显示左侧栏；≥1280px 显示右侧栏；<1024px 用顶部子栏 + 左侧抽屉。
 */
export default function DocsLayout({ children }: { children: ReactNode }) {
  const pathname = normalizeDocsPath(usePathname());
  const current = findCurrentPage(pathname);
  const { prev, next } = getAdjacentPages(pathname);
  const recommendedDocs = getRecommendedDocs(pathname);

  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const desktopNavRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const isFirstRoute = useRef(true);

  const closeSidebar = useCallback(() => setIsSidebarOpen(false), []);

  // 路由变化：关闭抽屉；非首次进入且没有 hash 时回到顶部
  useEffect(() => {
    setIsSidebarOpen(false);
    if (isFirstRoute.current) {
      isFirstRoute.current = false;
      return;
    }
    if (!window.location.hash) window.scrollTo(0, 0);
  }, [pathname]);

  // 桌面侧栏：当前链接不在可视区域时滚动到可见位置（只滚动侧栏自身）
  useEffect(() => {
    const container = desktopNavRef.current;
    if (!container) return;
    const activeLink = container.querySelector<HTMLElement>('[aria-current="page"]');
    if (!activeLink) return;
    const top = activeLink.offsetTop;
    const bottom = top + activeLink.offsetHeight;
    if (top < container.scrollTop || bottom > container.scrollTop + container.clientHeight) {
      container.scrollTop = Math.max(0, top - container.clientHeight / 3);
    }
  }, [pathname]);

  // 抽屉打开：锁定滚动、Esc 关闭、焦点移入；关闭后焦点还给「目录」按钮
  useEffect(() => {
    if (!isSidebarOpen) {
      if (wasOpen.current) {
        wasOpen.current = false;
        menuButtonRef.current?.focus({ preventScroll: true });
      }
      return;
    }
    wasOpen.current = true;

    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.style.overflow;
    const prevBody = body.style.overflow;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      closeButtonRef.current?.focus({ preventScroll: true });
    }, 30);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsSidebarOpen(false);
    };
    document.addEventListener('keydown', onKey);

    // 宽度切换到桌面布局时自动收起
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) setIsSidebarOpen(false);
    };
    mq.addEventListener('change', onChange);

    return () => {
      window.clearTimeout(focusTimer);
      html.style.overflow = prevHtml;
      body.style.overflow = prevBody;
      document.removeEventListener('keydown', onKey);
      mq.removeEventListener('change', onChange);
    };
  }, [isSidebarOpen]);

  // 抽屉内焦点循环
  const onDrawerKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return;
    const drawer = drawerRef.current;
    if (!drawer) return;
    const focusables = Array.from(drawer.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => el.offsetParent !== null,
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !drawer.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const sectionTitle = current?.section.title;
  const pageLabel = current?.link.label;

  return (
    <div id="top" className="min-h-svh bg-off-white text-ink">
      <a
        href="#doc-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:rounded-sm focus:border focus:border-black/15 focus:bg-white focus:px-4 focus:py-2 focus:text-[14px] focus:text-ink focus:shadow-sm"
      >
        跳到正文
      </a>

      <Navbar solid />

      <div className="pt-[72px]">
        {/* 移动端子栏 */}
        <div className="sticky top-[72px] z-30 border-b border-black/[0.08] bg-off-white/95 text-ink backdrop-blur-md lg:hidden">
          <div className="flex h-12 items-center gap-3 px-5 sm:px-8">
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setIsSidebarOpen(true)}
              aria-expanded={isSidebarOpen}
              aria-controls={DRAWER_ID}
              aria-label="打开文档目录"
              className="-ml-2 inline-flex h-9 shrink-0 items-center gap-2 rounded-sm px-2 text-[14px] font-medium text-ink transition-colors hover:bg-black/[0.04]"
            >
              <PanelLeft className="h-[18px] w-[18px]" strokeWidth={1.5} aria-hidden />
              目录
            </button>
            {current ? (
              <p className="min-w-0 truncate text-[13px] text-ink-subtle">
                {sectionTitle}
                <span className="mx-1.5 text-ink-subtle/60" aria-hidden>
                  /
                </span>
                <span className="font-medium text-ink">{pageLabel}</span>
              </p>
            ) : null}
          </div>
        </div>

        <div className="mx-auto flex w-full max-w-[1440px] lg:pl-6 xl:pl-8">
          {/* 桌面左侧栏 */}
          <aside className="hidden w-[260px] shrink-0 border-r border-black/[0.08] lg:block">
            <div
              ref={desktopNavRef}
              data-lenis-prevent=""
              className="sticky top-[72px] h-[calc(100svh-72px)] overflow-y-auto overscroll-contain pb-16 pr-5 pt-8"
            >
              <p className="mb-5 px-3 text-[15px] font-semibold tracking-tight text-ink">文档中心</p>
              <DocsSidebarNav pathname={pathname} />
            </div>
          </aside>

          <div className="flex min-w-0 flex-1 justify-center gap-12 px-5 sm:px-8 lg:px-12">
            <main className="w-full min-w-0 max-w-[760px] pb-20 pt-8 lg:pt-12">
              {/* 面包屑 */}
              <nav aria-label="面包屑" className="mb-8">
                <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] leading-5 text-ink-subtle">
                  <li>
                    <Link href="/docs" className="transition-colors hover:text-ink">
                      文档
                    </Link>
                  </li>
                  {current ? (
                    <>
                      <li aria-hidden className="flex items-center">
                        <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </li>
                      <li>{sectionTitle}</li>
                      <li aria-hidden className="flex items-center">
                        <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </li>
                      <li aria-current="page" className="font-medium text-ink">
                        {pageLabel}
                      </li>
                    </>
                  ) : null}
                </ol>
              </nav>

              <div id="doc-content" className="doc-prose">
                {children}
              </div>

              {/* 上一页 / 下一页 */}
              {prev || next ? (
                <nav aria-label="上一页与下一页" className="mt-16 grid gap-3 sm:grid-cols-2">
                  {prev ? (
                    <Link
                      href={prev.path}
                      className="group block rounded-[15px] border border-black/[0.06] bg-white p-4 shadow-[0_6px_10px_rgba(0,0,0,0.03),0_2px_4px_rgba(0,0,0,0.03)] transition-all duration-300 hover:border-blue-600/30 hover:shadow-[0_10px_24px_rgba(0,22,236,0.08)]"
                    >
                      <span className="flex items-center gap-1.5 text-[13px] text-ink-subtle">
                        <ArrowLeft
                          className="h-3.5 w-3.5 transition-colors group-hover:text-blue-600"
                          strokeWidth={1.5}
                          aria-hidden
                        />
                        上一页
                      </span>
                      <span className="mt-1 block text-[15.5px] font-medium leading-6 text-ink transition-colors group-hover:text-blue-600">
                        {prev.label}
                      </span>
                      <span className="mt-0.5 block text-[13px] text-ink-subtle">{prev.sectionTitle}</span>
                    </Link>
                  ) : (
                    <span className="hidden sm:block" aria-hidden />
                  )}
                  {next ? (
                    <Link
                      href={next.path}
                      className="group block rounded-[15px] border border-black/[0.06] bg-white p-4 text-right shadow-[0_6px_10px_rgba(0,0,0,0.03),0_2px_4px_rgba(0,0,0,0.03)] transition-all duration-300 hover:border-blue-600/30 hover:shadow-[0_10px_24px_rgba(0,22,236,0.08)]"
                    >
                      <span className="flex items-center justify-end gap-1.5 text-[13px] text-ink-subtle">
                        下一页
                        <ArrowRight
                          className="h-3.5 w-3.5 transition-colors group-hover:text-blue-600"
                          strokeWidth={1.5}
                          aria-hidden
                        />
                      </span>
                      <span className="mt-1 block text-[15.5px] font-medium leading-6 text-ink transition-colors group-hover:text-blue-600">
                        {next.label}
                      </span>
                      <span className="mt-0.5 block text-[13px] text-ink-subtle">{next.sectionTitle}</span>
                    </Link>
                  ) : null}
                </nav>
              ) : null}

              {/* 相关文档 / 推荐阅读路径 */}
              <section
                aria-labelledby="docs-related-heading"
                className="not-prose mt-14 border-t border-black/[0.08] pt-10"
              >
                <p className="eyebrow">推荐阅读路径</p>
                <h2
                  id="docs-related-heading"
                  className="mt-3 font-[family-name:var(--font-display)] text-[1.35rem] font-[620] leading-[1.3] tracking-[-0.02em] text-ink"
                >
                  相关文档
                </h2>
                <p className="mt-2 max-w-[62ch] text-[14.5px] leading-7 text-ink-muted">
                  当前页面读完后，可以按下面的交叉链接继续。用户文档、开发者文档、故障排查、参考资料和历史文档会互相补充。
                </p>
                <DocCardGrid>
                  {recommendedDocs.map((item) => (
                    <DocCard key={item.path} title={item.label} href={item.path}>
                      {item.desc}
                    </DocCard>
                  ))}
                </DocCardGrid>
              </section>

              {/* 页脚：反馈 + 返回顶部 */}
              <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-black/[0.08] pt-6 text-[13.5px]">
                <a
                  href={DOCS_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-ink-muted transition-colors hover:text-blue-600"
                >
                  在 GitHub 上反馈
                  <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
                </a>
                <button
                  type="button"
                  onClick={scrollToPageTop}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-white px-3.5 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-blue-600 hover:text-blue-600 xl:hidden"
                >
                  <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
                  返回顶部
                </button>
              </div>
            </main>

            {/* 右侧栏 */}
            <aside className="hidden w-[220px] shrink-0 xl:block">
              <div className="sticky top-24 pt-12">
                <DocsToc pathname={pathname} />
              </div>
            </aside>
          </div>
        </div>
      </div>

      {/* 移动端抽屉 */}
      <div
        className={`fixed inset-0 z-[55] transition-[visibility] duration-300 lg:hidden ${
          isSidebarOpen ? 'visible' : 'pointer-events-none invisible'
        }`}
      >
        <div
          className={`fixed inset-0 bg-black/45 backdrop-blur-[2px] transition-opacity duration-300 ease-out-expo ${
            isSidebarOpen ? 'opacity-100' : 'opacity-0'
          }`}
          onClick={closeSidebar}
          aria-hidden
        />
        <div
          id={DRAWER_ID}
          ref={drawerRef}
          role="dialog"
          aria-modal={isSidebarOpen ? 'true' : undefined}
          aria-label="文档目录"
          onKeyDown={onDrawerKeyDown}
          data-lenis-prevent=""
          className={`absolute inset-y-0 left-0 flex w-[300px] max-w-[86%] flex-col border-r border-black/[0.08] bg-off-white shadow-[0_20px_50px_rgba(0,0,0,0.16)] transition-transform duration-300 ease-out-expo ${
            isSidebarOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-black/[0.08] pl-5 pr-3">
            <p className="text-[15px] font-semibold tracking-tight text-ink">文档中心</p>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={closeSidebar}
              aria-label="关闭文档目录"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-black/[0.05] hover:text-ink"
            >
              <X className="h-[18px] w-[18px]" strokeWidth={1.5} aria-hidden />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-16 pt-5">
            <DocsSidebarNav pathname={pathname} onNavigate={closeSidebar} />
          </div>
        </div>
      </div>
    </div>
  );
}
