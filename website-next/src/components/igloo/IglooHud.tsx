'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowRight, ArrowUpRight, Search, X } from 'lucide-react';
import SmartLink from '@/components/layout/SmartLink';
import { dispatchPrefetchRelease, scrollToId } from '@/components/SmoothScroll';
import { GITHUB_URL, IGLOO_HUD, NAV_LINKS } from '@/content/home';
import { withBase } from '@/lib/basePath';

const HUD_MENU_ID = 'igloo-hud-menu';

export type IglooHudProps = {
  /** 首屏 Top-Left 版权与 Top-Right Manifesto 可见（scrollProgress < 0.08） */
  heroVisible: boolean;
  /** 首屏 Bottom-Left 滚动提示可见（scrollProgress < 0.06） */
  scrollHintVisible: boolean;
  /** 进入深色尾区（#download / #about / Footer），平滑淡出底部 HUD */
  inDarkZone: boolean;
  /** 若尾区某段为浅白底，自动翻转为深石板墨色防撞色 */
  onLightZone?: boolean;
  /** 空间深度遥测（米） */
  depthMeters: number;
  /** 3D 物理驱散是否处于展开状态 */
  exploded: boolean;
  /** 深色结构检视模态是否打开 */
  inspectorOpen: boolean;
  onToggleExplode: () => void;
  onCloseInspector: () => void;
};

export default function IglooHud({
  heroVisible,
  scrollHintVisible,
  inDarkZone,
  onLightZone = false,
  depthMeters,
  exploded,
  inspectorOpen,
  onToggleExplode,
  onCloseInspector,
}: IglooHudProps) {
  const pathname = usePathname();
  const router = useRouter();

  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState('');

  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const wasMenuOpenRef = useRef(false);

  const isMenuOpen = menuOpen && !inspectorOpen;
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  // 打开深色结构检视器或切换路由时自动收起 HUD 下拉菜单
  useEffect(() => {
    if (inspectorOpen) setMenuOpen(false);
  }, [inspectorOpen]);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  // 菜单开启时支持 Esc 关闭并将焦点平滑还给 MENU 按钮
  useEffect(() => {
    if (!isMenuOpen) {
      if (wasMenuOpenRef.current) {
        wasMenuOpenRef.current = false;
        menuButtonRef.current?.focus({ preventScroll: true });
      }
      return;
    }

    wasMenuOpenRef.current = true;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isMenuOpen]);

  const handleBrandClick = () => {
    closeMenu();
    if (inspectorOpen) {
      onCloseInspector();
    }
    window.requestAnimationFrame(() => scrollToId('top'));
  };

  const handleScrollTarget = (id: string) => {
    closeMenu();
    scrollToId(id);
  };

  const handleSearchSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = query.trim();
    closeMenu();
    setQuery('');
    router.push(trimmed ? `/search?q=${encodeURIComponent(trimmed)}` : '/search');
  };

  const isActiveRoute = (href: string): boolean => {
    if (href === '/') return pathname === '/' || pathname === '';
    if (href.startsWith('/#')) return false;
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  // 视觉色调：检视器或深色尾区为纯白微光；冰川雾气中为纯白主文 + #2e333b 深石板注释；浅白尾段自动切深石板墨色
  const lightFallback = !inspectorOpen && onLightZone;
  const darkSurface = (inspectorOpen || inDarkZone) && !lightFallback;

  const primaryTextClass = lightFallback
    ? 'text-igloo-slate'
    : 'text-white [text-shadow:0_1px_12px_rgba(20,24,31,0.28)]';

  const bracketToneClass = lightFallback
    ? 'bg-igloo-void/85 text-white hover:bg-igloo-void'
    : darkSurface
      ? 'bg-[#14181f]/65 text-white hover:bg-white/[0.16] sm:bg-white/[0.08] sm:hover:bg-white/[0.16]'
      : 'bg-[#14181f]/50 text-white hover:bg-[#14181f]/65 sm:bg-[#14181f]/28 sm:hover:bg-[#14181f]/42';

  const scrolledPastHero = !heroVisible && !inspectorOpen;
  const brandCapsuleClass = inspectorOpen
    ? 'rounded-sm'
    : scrolledPastHero
      ? lightFallback
        ? 'min-h-[38px] rounded-full border border-black/15 bg-white/80 px-3 py-1.5 backdrop-blur-md sm:min-h-0'
        : 'min-h-[38px] rounded-full border border-white/20 bg-[#14181f]/55 px-3 py-1.5 backdrop-blur-md sm:min-h-0'
      : lightFallback
        ? 'min-h-[38px] rounded-full border border-black/15 bg-white/75 px-3 py-1.5 backdrop-blur-md sm:min-h-0 sm:rounded-sm sm:border-transparent sm:bg-transparent sm:p-0 sm:backdrop-blur-none'
        : 'min-h-[38px] rounded-full border border-white/20 bg-[#14181f]/42 px-3 py-1.5 backdrop-blur-md sm:min-h-0 sm:rounded-sm sm:border-transparent sm:bg-transparent sm:p-0 sm:backdrop-blur-none';

  const depthFormatted = depthMeters.toFixed(1).padStart(4, '0');
  const bottomHidden = inspectorOpen || inDarkZone;

  return (
    <>
      {/* 滚离首屏后的极简顶部磨砂底衬，防止固定顶部 HUD 与下方章节标题、卡片及页脚碰撞 */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-x-0 top-0 z-[39] h-[72px] transition-opacity duration-300 sm:h-[82px] ${
          scrolledPastHero ? 'opacity-100' : 'opacity-0'
        } ${
          lightFallback
            ? 'bg-gradient-to-b from-[#f0f1fa]/90 via-[#f0f1fa]/60 to-transparent backdrop-blur-[8px] [mask-image:linear-gradient(to_bottom,black_68%,transparent_100%)]'
            : inDarkZone
              ? 'bg-gradient-to-b from-[#14181f]/88 via-[#14181f]/55 to-transparent backdrop-blur-[8px] [mask-image:linear-gradient(to_bottom,black_68%,transparent_100%)]'
              : 'bg-gradient-to-b from-[#14181f]/52 via-[#14181f]/22 to-transparent backdrop-blur-[6px] [mask-image:linear-gradient(to_bottom,black_65%,transparent_100%)] sm:from-[#14181f]/30 sm:via-[#14181f]/12 sm:backdrop-blur-[5px]'
        }`}
      />

      {/* 菜单展开时的全屏透明点击关闭层 */}
      {isMenuOpen ? (
        <div
          aria-hidden="true"
          onClick={closeMenu}
          className="fixed inset-0 z-[44] bg-[#0d1016]/30 backdrop-blur-[2px] transition-opacity duration-300"
        />
      ) : null}

      {/* 纯粹四角 Igloo 等宽空间 HUD（零传统顶栏、零大标题遮挡、永不与中央实机重叠） */}
      <div
        className={`pointer-events-none fixed inset-0 flex flex-col justify-between p-4 font-mono text-[13px] sm:p-8 sm:text-[12px] lg:p-10 ${
          inspectorOpen ? 'z-[60]' : isMenuOpen ? 'z-[46]' : 'z-40'
        }`}
      >
        {/* ==================== 顶部双角（Top-Left & Top-Right） ==================== */}
        <div className="flex items-start justify-between gap-2 sm:gap-4">
          {/* Top-Left: 新 M 图形图标 + MINI-HBUT + 首屏版权注记（md+ 避免移动端压盖首屏真机） */}
          <div className="pointer-events-none min-w-0">
            <button
              type="button"
              onClick={handleBrandClick}
              aria-label="Mini-HBUT 返回顶部"
              className={`pointer-events-auto group inline-flex cursor-pointer items-center gap-2 text-left transition-all duration-300 ease-[var(--ease-lusion)] hover:opacity-90 sm:gap-2.5 ${brandCapsuleClass} ${primaryTextClass}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={withBase('/icon.svg')}
                alt=""
                width={26}
                height={26}
                className="size-[26px] shrink-0 rounded-[6px] drop-shadow-[0_0_10px_rgba(255,255,255,0.45)] transition-transform duration-300 ease-[var(--ease-lusion)] group-hover:scale-105"
              />
              <span className="whitespace-nowrap text-[14px] font-semibold tracking-[0.16em] uppercase sm:text-[13px] sm:tracking-[0.2em]">
                {IGLOO_HUD.brand}
              </span>
            </button>

            {/* 首屏渐隐版权注记（仅 md+ & scrollProgress < 0.08，柔和深色微底确保在密集 3D 积木前清晰可读） */}
            <div
              aria-hidden={!heroVisible || inspectorOpen}
              className={`mt-3.5 hidden max-w-[238px] space-y-1 rounded-[10px] border border-white/15 bg-[#14181f]/38 px-3 py-2 backdrop-blur-md transition-all duration-500 ease-[var(--ease-lusion)] md:block ${
                heroVisible && !inspectorOpen
                  ? `${isMenuOpen ? 'pointer-events-none' : 'pointer-events-auto'} translate-y-0 opacity-100`
                  : 'pointer-events-none -translate-y-2 opacity-0'
              }`}
            >
              <p className="text-[11px] leading-snug tracking-[0.04em] text-white/65">
                {IGLOO_HUD.copyright}
              </p>
              <p className="text-[11.5px] leading-[1.55] text-white/95">
                <span className="block">{IGLOO_HUD.sublines[0]}</span>
                <span className="block">{IGLOO_HUD.sublines[1]}</span>
              </p>
            </div>
          </div>

          {/* Top-Right: 检视器模式仅显 [ Close ]；常规模式显示紧凑 [ 下载 ] [ 文档 ] [ MENU ] + 首屏 Manifesto */}
          <div className="pointer-events-none flex shrink-0 flex-col items-end">
            {inspectorOpen ? (
              <button
                type="button"
                onClick={onCloseInspector}
                aria-label="关闭结构检视器"
                className="pointer-events-auto igloo-bracket-btn min-h-[38px] bg-white/[0.08] px-4 py-2 text-[13px] tracking-[0.12em] uppercase hover:bg-white/[0.18] sm:min-h-0 sm:text-[12px]"
              >
                <X size={14} strokeWidth={2} aria-hidden="true" />
                <span>Close</span>
              </button>
            ) : (
              <>
                {/* 独立包裹右上角快捷按钮栏与下拉菜单锚点，彻底隔离下方 Manifesto 占位高度，确保菜单紧贴按钮正下方 10px 且右边缘严格对齐 */}
                <div className="pointer-events-auto relative">
                  <nav aria-label="快捷空间导航" className="flex items-center gap-1.5 sm:gap-2">
                    {/* 下载（桌面 & 移动端常显；悬停或点击即提前预取版本数据） */}
                    <button
                      type="button"
                      onPointerEnter={dispatchPrefetchRelease}
                      onClick={() => {
                        dispatchPrefetchRelease();
                        handleScrollTarget('download');
                      }}
                      className={`igloo-bracket-btn min-h-[38px] px-3.5 py-2 text-[13px] tracking-[0.06em] md:min-h-0 md:px-3.5 md:py-2 md:text-[12px] ${bracketToneClass}`}
                    >
                      下载
                    </button>

                    {/* 文档（md+ 展示，移动端收进 MENU） */}
                    <SmartLink
                      href="/docs"
                      onNavigate={closeMenu}
                      className={`igloo-bracket-btn hidden px-3.5 py-2 text-[12px] tracking-[0.06em] md:inline-flex ${bracketToneClass}`}
                    >
                      文档
                    </SmartLink>

                    {/* MENU 切换角标按钮（固定最小宽度防止 MENU <-> CLOSE 切换时左侧按钮水平跳动） */}
                    <button
                      ref={menuButtonRef}
                      type="button"
                      onClick={() => setMenuOpen((prev) => !prev)}
                      aria-expanded={isMenuOpen}
                      aria-controls={HUD_MENU_ID}
                      aria-label={isMenuOpen ? '关闭导航菜单' : '打开导航菜单'}
                      className={`igloo-bracket-btn min-h-[38px] min-w-[70px] px-3.5 py-2 text-[13px] tracking-[0.1em] uppercase md:min-h-0 md:min-w-[68px] md:px-3.5 md:py-2 md:text-[12px] ${
                        isMenuOpen
                          ? 'bg-[#14181f]/92 text-white shadow-[0_10px_28px_rgba(0,0,0,0.38)] hover:bg-[#14181f]'
                          : bracketToneClass
                      }`}
                    >
                      {isMenuOpen ? 'CLOSE' : 'MENU'}
                    </button>
                  </nav>

                  {/* Igloo 深色磨砂玻璃下拉菜单：直接锚定在快捷按钮栏正下方 10px，右边缘与 CLOSE 按钮 1:1 垂直对齐 */}
                  <div
                    id={HUD_MENU_ID}
                    role="region"
                    aria-label="站点导航菜单"
                    aria-hidden={!isMenuOpen}
                    data-lenis-prevent=""
                    className={`absolute top-[calc(100%+10px)] right-0 z-[50] max-h-[calc(100svh-96px)] w-[min(304px,calc(100vw-32px))] origin-top-right overflow-y-auto rounded-[14px] border border-white/15 bg-[#14181f]/92 p-5 text-white shadow-[0_24px_64px_rgba(0,0,0,0.52)] backdrop-blur-xl transition-all duration-300 ease-[var(--ease-lusion)] ${
                      isMenuOpen
                        ? 'visible pointer-events-auto translate-y-0 scale-100 opacity-100'
                        : 'invisible pointer-events-none -translate-y-2 scale-[0.98] opacity-0'
                    }`}
                  >
                  <p className="text-[12px] tracking-[0.14em] text-white/55 uppercase sm:text-[11px] sm:tracking-[0.16em]">
                    {'////// NAVIGATION'}
                  </p>

                  <ul className="mt-3 divide-y divide-white/[0.08] border-y border-white/[0.1]">
                    {NAV_LINKS.map((link, idx) => {
                      const active = isActiveRoute(link.href);
                      const code = String(idx + 1).padStart(2, '0');
                      return (
                        <li key={link.href}>
                          <SmartLink
                            href={link.href}
                            onNavigate={closeMenu}
                            aria-current={active ? 'page' : undefined}
                            tabIndex={isMenuOpen ? undefined : -1}
                            className="group flex items-center justify-between gap-3 py-3 font-sans text-[15.5px] font-medium text-white/90 transition-colors hover:text-white sm:py-2.5 sm:text-[14.5px] sm:text-white/85"
                          >
                            <span className="flex min-w-0 items-center gap-2.5">
                              <span className="font-mono text-[12.5px] tracking-[0.08em] text-white/50 transition-colors group-hover:text-white/80 sm:text-[11px] sm:text-white/40">
                                {code}
                              </span>
                              <span className="truncate">{link.label}</span>
                            </span>
                            <ArrowRight
                              size={15}
                              strokeWidth={1.75}
                              aria-hidden="true"
                              className="shrink-0 text-white/40 transition-all duration-200 group-hover:translate-x-0.5 group-hover:text-white"
                            />
                          </SmartLink>
                        </li>
                      );
                    })}
                  </ul>

                  {/* 快捷文档搜索 */}
                  <form onSubmit={handleSearchSubmit} className="mt-4">
                    <label
                      htmlFor="igloo-hud-search"
                      className="block text-[12px] tracking-[0.14em] text-white/55 uppercase sm:text-[11px]"
                    >
                      {'/// DOCS SEARCH'}
                    </label>
                    <div className="mt-2 flex items-center gap-1.5 rounded-[8px] border border-white/15 bg-white/[0.05] px-2.5 py-2 transition-colors focus-within:border-white/45 sm:py-1.5">
                      <Search size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-white/50" />
                      <input
                        id="igloo-hud-search"
                        type="search"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="课表、成绩、OIDC…"
                        tabIndex={isMenuOpen ? undefined : -1}
                        className="min-w-0 flex-1 bg-transparent font-sans text-[16px] text-white placeholder:text-white/40 focus:outline-none sm:text-[13.5px]"
                      />
                      <button
                        type="submit"
                        aria-label="提交文档搜索"
                        tabIndex={isMenuOpen ? undefined : -1}
                        className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[5px] bg-white/12 text-white transition-colors hover:bg-white/25 sm:size-6"
                      >
                        <ArrowRight size={14} strokeWidth={2} aria-hidden="true" />
                      </button>
                    </div>
                  </form>

                  {/* GitHub 开源源码链接 */}
                  <a
                    href={GITHUB_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={closeMenu}
                    tabIndex={isMenuOpen ? undefined : -1}
                    className="group mt-4 flex items-center justify-between gap-3 rounded-[8px] border border-white/12 bg-white/[0.04] px-3.5 py-3 transition-colors hover:border-white/30 hover:bg-white/[0.1] sm:py-2.5"
                  >
                    <div className="min-w-0">
                      <span className="block text-[13px] font-semibold tracking-[0.1em] text-white uppercase sm:text-[12px] sm:tracking-[0.12em]">
                        GitHub Source
                      </span>
                      <span className="mt-0.5 block text-[12.5px] text-white/60 sm:text-[11px] sm:text-white/50">
                        GPL-3.0 · Open Source
                      </span>
                    </div>
                    <ArrowUpRight
                      size={16}
                      strokeWidth={1.75}
                      aria-hidden="true"
                      className="shrink-0 text-white/60 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-white"
                    />
                  </a>
                  </div>
                </div>

                {/* 首屏 Manifesto（仅 md+ & scrollProgress < 0.08，柔雾微底防止背后 3D 深色积木经过时降对比度） */}
                <div
                  aria-hidden={!heroVisible || isMenuOpen}
                  className={`mt-3.5 hidden max-w-[26ch] rounded-[10px] border border-white/15 bg-[#14181f]/36 px-3.5 py-2.5 text-right backdrop-blur-md transition-all duration-500 ease-[var(--ease-lusion)] md:block ${
                    heroVisible && !isMenuOpen
                      ? 'pointer-events-auto translate-y-0 opacity-100'
                      : 'pointer-events-none -translate-y-2 opacity-0'
                  }`}
                >
                  <p className="text-[11px] tracking-[0.06em] text-white/65">
                    {IGLOO_HUD.manifestoTag}
                  </p>
                  <p className="mt-1.5 text-[11.5px] leading-[1.6] text-white/95">
                    {IGLOO_HUD.manifestoBody}
                  </p>
                </div>
              </>
            )}
          </div>
        </div>

        {/* ==================== 底部双角（仅在冰雾空间段显示，进入深色尾区或检视器时平滑淡出） ==================== */}
        <div
          aria-hidden={bottomHidden}
          className={`flex items-end justify-between gap-4 transition-opacity duration-300 ${
            bottomHidden ? 'pointer-events-none opacity-0' : 'opacity-100'
          }`}
        >
          {/* Bottom-Left: 首屏滚动提示 + 常驻微声量 3D 物理驱散开关 */}
          <div className={bottomHidden ? 'pointer-events-none' : 'pointer-events-auto'}>
            <div
              aria-hidden={!scrollHintVisible}
              className={`mb-2 hidden w-fit rounded-[8px] border border-white/14 bg-[#14181f]/36 px-2.5 py-1.5 text-[11px] leading-[1.5] text-white/92 backdrop-blur-md transition-all duration-500 ease-[var(--ease-lusion)] md:block ${
                scrollHintVisible
                  ? 'translate-y-0 opacity-100'
                  : 'pointer-events-none translate-y-2 opacity-0'
              }`}
            >
              <span className="block">{IGLOO_HUD.scrollHint[0]}</span>
              <span className="block">{IGLOO_HUD.scrollHint[1]}</span>
            </div>

            <button
              type="button"
              onClick={onToggleExplode}
              aria-pressed={exploded}
              tabIndex={bottomHidden ? -1 : undefined}
              title={`3D Physics Scatter: ${exploded ? 'On' : 'Off'}`}
              className={`group inline-flex cursor-pointer items-center gap-2 text-[12.5px] tracking-[0.04em] transition-opacity hover:opacity-90 sm:gap-1.5 sm:text-[11.5px] ${
                lightFallback
                  ? 'rounded-full bg-igloo-void/85 px-3 py-1.5 text-white backdrop-blur-md sm:rounded-full sm:px-3 sm:py-1.5'
                  : 'rounded-full border border-white/20 bg-[#14181f]/48 px-3 py-1.5 text-white backdrop-blur-md'
              }`}
            >
              <span
                aria-hidden="true"
                className={`inline-block size-2 rounded-full transition-all duration-300 sm:size-1.5 ${
                  exploded
                    ? 'bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]'
                    : 'border border-white/75 bg-transparent'
                }`}
              />
              <span>3D 物理驱散: {exploded ? '展开' : '收起'}</span>
            </button>
          </div>

          {/* Bottom-Right: md+ 空间深度遥测 */}
          <div className="hidden items-center gap-2 rounded-full border border-white/16 bg-[#14181f]/42 px-3 py-1.5 backdrop-blur-md md:flex">
            <span
              aria-hidden="true"
              className="h-px w-5 bg-white/45"
            />
            <span className="text-[11px] tracking-[0.12em] text-white/90 uppercase tabular-nums">
              DEPTH // {depthFormatted}m
            </span>
          </div>
        </div>
      </div>
    </>
  );
}
