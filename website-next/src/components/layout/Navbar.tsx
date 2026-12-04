'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowRight, ArrowUpRight, Search } from 'lucide-react';
import SmartLink from '@/components/layout/SmartLink';
import { GITHUB_URL, NAV_LINKS } from '@/content/home';
import { withBase } from '@/lib/basePath';

const MENU_OVERLAY_ID = 'lusion-menu-overlay';
const HEADER_PROBE_Y = 46;

type NavbarProps = {
  /** 非首页（如文档页）使用半透明浅灰实底，避免内容穿透 */
  solid?: boolean;
};

export default function Navbar({ solid = false }: NavbarProps) {
  const pathname = usePathname();
  const router = useRouter();

  const [open, setOpen] = useState(false);
  const [overDark, setOverDark] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [query, setQuery] = useState('');

  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);

  const close = useCallback(() => setOpen(false), []);

  // 自动检测导航栏中点（y = 40）是否落在 [data-nav-theme="dark"] 区块上，以及页面是否已滚动
  useEffect(() => {
    if (solid) {
      setOverDark(false);
      setScrolled(false);
      return;
    }

    let rafId = 0;

    const evaluate = () => {
      rafId = 0;
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      const isScrolled = y > 18;
      setScrolled((prev) => (prev === isScrolled ? prev : isScrolled));

      const darkSections = document.querySelectorAll<HTMLElement>('[data-nav-theme="dark"]');
      let isDark = false;
      for (let i = 0; i < darkSections.length; i += 1) {
        const rect = darkSections[i].getBoundingClientRect();
        if (rect.top <= HEADER_PROBE_Y && rect.bottom > HEADER_PROBE_Y) {
          isDark = true;
          break;
        }
      }
      setOverDark((prev) => (prev === isDark ? prev : isDark));
    };

    const schedule = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(evaluate);
    };

    evaluate();
    const settleTimer = window.setTimeout(evaluate, 220);

    // 监听 IntersectionObserver + 各类滚动与历史跳转事件，确保桌面与移动端均不错过深色边界
    const io = new IntersectionObserver(schedule, {
      rootMargin: '-12px 0px -85% 0px',
      threshold: [0, 0.01, 0.25, 0.5, 1],
    });
    document.querySelectorAll<HTMLElement>('[data-nav-theme="dark"]').forEach((el) => io.observe(el));

    window.addEventListener('scroll', schedule, { passive: true });
    document.addEventListener('scroll', schedule, { passive: true, capture: true });
    window.addEventListener('resize', schedule, { passive: true });
    window.addEventListener('hashchange', schedule, { passive: true });
    window.addEventListener('popstate', schedule, { passive: true });
    window.addEventListener('wheel', schedule, { passive: true });
    window.addEventListener('touchmove', schedule, { passive: true });

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
      io.disconnect();
      window.removeEventListener('scroll', schedule);
      document.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('hashchange', schedule);
      window.removeEventListener('popstate', schedule);
      window.removeEventListener('wheel', schedule);
      window.removeEventListener('touchmove', schedule);
    };
  }, [solid, pathname]);

  // 路由切换时自动关闭菜单
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Esc 关闭，关闭后焦点自然回到 MENU 按钮（不锁 body 滚动，避免与 Lenis 竞争）
  useEffect(() => {
    if (!open) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        menuButtonRef.current?.focus({ preventScroll: true });
      }
      return;
    }

    wasOpenRef.current = true;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const isActiveRoute = (href: string): boolean => {
    if (href === '/') return pathname === '/' || pathname === '';
    if (href.startsWith('/#')) return false;
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const handleSearchSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = query.trim();
    close();
    setQuery('');
    router.push(trimmed ? `/search?q=${encodeURIComponent(trimmed)}` : '/search');
  };

  const inverted = !solid && overDark;

  return (
    <>
      <header
        className={`fixed inset-x-0 top-0 z-50 transition-[background-color,border-color,color] duration-300 ease-[var(--ease-lusion)] ${
          solid
            ? 'pointer-events-auto border-b border-black/[0.06] bg-off-white/90 backdrop-blur-md'
            : 'pointer-events-none bg-transparent'
        }`}
      >
        <div className="studio-container flex h-[76px] items-center justify-between gap-3 md:h-[84px]">
          {/* 左侧品牌字标（首屏保持纯粹无底字标，滚动后切入与右侧对称的柔雾胶囊，杜绝深浅卡片文字碰撞） */}
          <SmartLink
            href="/"
            aria-label="Mini-HBUT 首页"
            onNavigate={close}
            className={`pointer-events-auto inline-flex min-w-0 items-center gap-2 rounded-full transition-all duration-300 ease-[var(--ease-lusion)] sm:gap-2.5 ${
              solid
                ? 'py-1 text-ink sm:pr-2'
                : scrolled
                  ? inverted
                    ? 'bg-white/[0.14] px-3 py-1.5 text-white shadow-[0_8px_24px_rgba(0,0,0,0.35)] ring-1 ring-white/25 backdrop-blur-md sm:px-3.5 sm:py-2'
                    : 'bg-white/95 px-3 py-1.5 text-ink shadow-[var(--pill-shadow)] ring-1 ring-black/[0.08] backdrop-blur-md sm:px-3.5 sm:py-2'
                  : inverted
                    ? 'bg-white/[0.14] px-3 py-1.5 text-white ring-1 ring-white/25 backdrop-blur-md sm:px-3.5 sm:py-2'
                    : 'py-1 text-ink sm:pr-2'
            }`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={withBase('/icon.svg')}
              alt=""
              width={26}
              height={26}
              className="size-[26px] shrink-0 rounded-[7px]"
            />
            <span className="whitespace-nowrap font-display text-[15px] font-semibold tracking-[0.06em] uppercase sm:text-[17px]">
              MINI-HBUT
            </span>
          </SmartLink>

          {/* 右侧 Lusion 控制胶囊组 */}
          <div className="pointer-events-auto flex shrink-0 items-center gap-2 sm:gap-3">
            {/* 圆形快捷搜索按钮 */}
            <SmartLink
              href="/search"
              aria-label="站内搜索"
              onNavigate={close}
              className={`inline-flex size-[42px] shrink-0 items-center justify-center rounded-full transition-colors duration-300 ease-[var(--ease-lusion)] sm:size-[46px] ${
                inverted
                  ? 'bg-white/15 text-white backdrop-blur-sm hover:bg-blue-600 hover:text-white'
                  : 'bg-dark-white text-ink hover:bg-blue-600 hover:text-white'
              }`}
            >
              <Search size={18} strokeWidth={1.75} aria-hidden="true" />
            </SmartLink>

            {/* Lusion 深色主动作胶囊（下载） */}
            <SmartLink
              href="/#download"
              onNavigate={close}
              className={`lusion-header-pill group hidden sm:inline-flex ${inverted ? 'ring-1 ring-white/15' : ''}`}
            >
              <span className="transition-transform duration-300 ease-[var(--ease-lusion)] group-hover:-translate-x-0.5">
                下载
              </span>
              <span className="relative inline-flex size-4 items-center justify-center" aria-hidden="true">
                <span className="size-[6px] rounded-full bg-white transition-all duration-300 ease-[var(--ease-lusion)] group-hover:scale-0 group-hover:opacity-0" />
                <ArrowRight
                  size={14}
                  strokeWidth={2}
                  className="absolute -translate-x-2 opacity-0 transition-all duration-300 ease-[var(--ease-lusion)] group-hover:translate-x-0 group-hover:opacity-100"
                />
              </span>
            </SmartLink>

            {/* Lusion MENU •• 切换胶囊 */}
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              aria-controls={MENU_OVERLAY_ID}
              aria-label={open ? '关闭导航菜单' : '打开导航菜单'}
              className={`group inline-flex h-[42px] shrink-0 cursor-pointer items-center gap-2 rounded-full px-3.5 text-[12.5px] font-medium uppercase tracking-[0.04em] transition-all duration-300 ease-[var(--ease-lusion)] active:scale-[0.97] sm:h-[46px] sm:gap-2.5 sm:px-5 sm:text-[13px] ${
                open
                  ? 'bg-white text-ink shadow-[0_10px_30px_rgba(11,11,18,0.16)]'
                  : inverted
                    ? 'bg-white/95 text-ink hover:bg-white'
                    : 'bg-dark-white text-ink hover:bg-white hover:shadow-[var(--pill-shadow)]'
              }`}
            >
              <span className="min-w-[38px] text-left sm:min-w-[42px]">{open ? 'CLOSE' : 'MENU'}</span>
              <span
                aria-hidden="true"
                className={`relative inline-flex size-4 items-center justify-center transition-transform duration-300 ease-[var(--ease-lusion)] ${
                  open ? 'rotate-90' : 'group-hover:rotate-90'
                }`}
              >
                <span
                  className={`absolute rounded-full bg-current transition-all duration-300 ease-[var(--ease-lusion)] ${
                    open
                      ? 'h-[1.75px] w-3.5 translate-x-0 rotate-45'
                      : 'size-[4.5px] -translate-x-[4px] rotate-0'
                  }`}
                />
                <span
                  className={`absolute rounded-full bg-current transition-all duration-300 ease-[var(--ease-lusion)] ${
                    open
                      ? 'h-[1.75px] w-3.5 translate-x-0 -rotate-45'
                      : 'size-[4.5px] translate-x-[4px] rotate-0'
                  }`}
                />
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* 右侧轻暗角遮罩：点击关闭菜单 */}
      <div
        aria-hidden="true"
        onClick={close}
        className={`fixed inset-0 z-40 bg-gradient-to-l from-[#0b0b12]/55 via-[#0b0b12]/15 to-transparent transition-opacity duration-300 ease-[var(--ease-lusion)] ${
          open ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />

      {/* Lusion 右上角三卡悬浮菜单 */}
      <div
        id={MENU_OVERLAY_ID}
        role="region"
        aria-label="站点导航菜单"
        aria-hidden={!open}
        data-lenis-prevent=""
        className={`fixed top-[84px] right-[var(--grid-pad-x)] z-50 flex max-h-[calc(100svh-104px)] w-[min(320px,calc(100vw-40px))] flex-col gap-2.5 overflow-y-auto p-1 md:top-[88px] ${
          open ? 'visible pointer-events-auto' : 'invisible pointer-events-none'
        }`}
      >
        {/* 卡片 1：纯白主导航 */}
        <nav
          aria-label="主导航"
          className={`origin-top-right rounded-[14px] bg-white p-5 shadow-xl ring-1 ring-black/[0.06] transition-all duration-[420ms] ease-[var(--ease-lusion)] ${
            open ? 'translate-y-0 rotate-0 opacity-100 delay-0' : '-translate-y-3 rotate-[2.5deg] opacity-0 delay-0'
          }`}
        >
          <ul className="space-y-0.5">
            {NAV_LINKS.map((link) => {
              const active = isActiveRoute(link.href);
              return (
                <li key={link.href}>
                  <SmartLink
                    href={link.href}
                    onNavigate={close}
                    aria-current={active ? 'page' : undefined}
                    tabIndex={open ? undefined : -1}
                    className="group flex items-center justify-between gap-3 rounded-lg py-2 text-[20px] font-medium leading-tight tracking-[-0.015em] text-ink transition-colors duration-200 hover:text-blue-600"
                  >
                    <span className="flex min-w-0 items-center overflow-hidden">
                      <ArrowRight
                        size={18}
                        strokeWidth={2}
                        aria-hidden="true"
                        className="-ml-[26px] mr-2 shrink-0 text-blue-600 opacity-0 transition-all duration-300 ease-[var(--ease-lusion)] group-hover:ml-0 group-hover:opacity-100"
                      />
                      <span className="truncate">{link.label}</span>
                    </span>
                    {active ? (
                      <span className="size-2 shrink-0 rounded-full bg-blue-600" aria-hidden="true" />
                    ) : null}
                  </SmartLink>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* 卡片 2：纯白快捷文档搜索 */}
        <form
          onSubmit={handleSearchSubmit}
          className={`origin-top-right rounded-[14px] bg-white p-5 shadow-xl ring-1 ring-black/[0.06] transition-all duration-[460ms] ease-[var(--ease-lusion)] ${
            open
              ? 'translate-y-0 rotate-0 opacity-100 delay-[55ms]'
              : '-translate-y-3 -rotate-[2deg] opacity-0 delay-0'
          }`}
        >
          <label
            htmlFor="lusion-quick-search"
            className="block font-mono text-[11.5px] font-medium uppercase tracking-[0.06em] text-ink-subtle"
          >
            快速搜索文档
          </label>
          <div className="mt-3 flex items-center gap-1.5 rounded-full bg-off-white p-1.5 pl-4 ring-1 ring-black/[0.06] transition-shadow focus-within:ring-2 focus-within:ring-blue-500">
            <input
              id="lusion-quick-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="课表、成绩、OIDC…"
              tabIndex={open ? undefined : -1}
              className="min-w-0 flex-1 bg-transparent text-[14px] text-ink placeholder:text-ink-subtle focus:outline-none"
            />
            <button
              type="submit"
              aria-label="搜索文档"
              tabIndex={open ? undefined : -1}
              className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-ink text-white transition-colors duration-200 hover:bg-blue-600"
            >
              <ArrowRight size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        </form>

        {/* 卡片 3：黑曜石 GitHub 源码入口（外层负责错峰旋转入场，内层负责零延迟悬停变色） */}
        <div
          className={`origin-top-right transition-all duration-[500ms] ease-[var(--ease-lusion)] ${
            open
              ? 'translate-y-0 rotate-0 opacity-100 delay-[110ms]'
              : '-translate-y-3 rotate-[2deg] opacity-0 delay-0'
          }`}
        >
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={close}
            tabIndex={open ? undefined : -1}
            className="group flex items-center justify-between gap-4 rounded-[14px] bg-obsidian p-5 text-white shadow-xl transition-colors duration-300 ease-[var(--ease-lusion)] hover:bg-blue-600"
          >
            <div className="min-w-0">
              <span className="block font-display text-[17px] font-semibold tracking-[0.04em] uppercase">
                GITHUB 源码
              </span>
              <span className="mt-1 block font-mono text-[12px] text-white/65 transition-colors group-hover:text-white/90">
                GPL-3.0 · 开放源代码
              </span>
            </div>
            <span
              aria-hidden="true"
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-white/10 transition-all duration-300 ease-[var(--ease-lusion)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:bg-white/20"
            >
              <ArrowUpRight size={18} strokeWidth={2} />
            </span>
          </a>
        </div>
      </div>
    </>
  );
}
