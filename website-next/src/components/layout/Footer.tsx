'use client';

import { ArrowRight, ArrowUp } from 'lucide-react';
import SmartLink from '@/components/layout/SmartLink';
import { scrollToId } from '@/components/SmoothScroll';
import { BACKUP_SITE_URL, FOOTER, ICP_TEXT, ICP_URL, LICENSE_URL } from '@/content/home';
import { withBase } from '@/lib/basePath';

type FooterProps = {
  /** 'light' 用于文档/版本/隐私/搜索等次级浅色页；'igloo' 用于首页深邃石板暗空收口 */
  theme?: 'light' | 'igloo';
};

export default function Footer({ theme = 'light' }: FooterProps) {
  const handleBackToTop = () => {
    if (typeof document !== 'undefined' && document.getElementById('top')) {
      scrollToId('top');
      return;
    }
    if (typeof window !== 'undefined') {
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
    }
  };

  if (theme === 'igloo') {
    return (
      <footer data-nav-theme="dark" className="section-dark">
        {/* Part A: Igloo 深邃石板暗空页脚 */}
        <div className="relative overflow-hidden border-t border-white/[0.08] bg-[#10141b] pt-24 pb-14 text-white md:pt-28 md:pb-16">
          <div
            aria-hidden="true"
            className="igloo-dot-grid pointer-events-none absolute inset-0 opacity-[0.1]"
          />
          <div className="studio-container relative">
            {/* 顶部三区栅格 */}
            <div className="grid grid-cols-1 gap-12 md:grid-cols-12 md:gap-8">
              {/* 左：品牌字标 + 一句话介绍 */}
              <div className="md:col-span-5 lg:col-span-4">
                <SmartLink href="/" className="inline-flex items-center gap-2.5 rounded-sm">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={withBase('/icon.svg')}
                    alt=""
                    width={28}
                    height={28}
                    loading="lazy"
                    decoding="async"
                    className="size-7 shrink-0 rounded-[7px]"
                  />
                  <span className="font-display text-[17px] font-semibold tracking-[0.08em] text-white uppercase">
                    MINI-HBUT
                  </span>
                </SmartLink>
                <p className="mt-5 max-w-[34ch] text-[15px] leading-relaxed text-[#b4becf] sm:text-[14.5px] sm:text-[#a8b2c4]">
                  {FOOTER.tagline}
                </p>
                <p className="mt-4 font-mono text-[13px] tracking-[0.1em] text-white/55 uppercase sm:text-[11.5px] sm:tracking-[0.12em] sm:text-white/40">
                  {'////// LOCAL-FIRST · OPEN SOURCE'}
                </p>
              </div>

              {/* 中：等宽导航列 */}
              <nav aria-label="页脚导航" className="grid grid-cols-2 gap-8 sm:max-w-sm md:col-span-4 lg:col-span-5">
                {FOOTER.columns.map((col) => (
                  <div key={col.title}>
                    <h2 className="font-mono text-[13px] font-medium tracking-[0.12em] text-white/60 uppercase sm:text-[11.5px] sm:text-white/45">
                      {`// ${col.title}`}
                    </h2>
                    <ul className="mt-4 space-y-1.5 font-mono text-[15px] sm:space-y-2.5 sm:text-[14px]">
                      {col.links.map((link) => (
                        <li key={link.href}>
                          <SmartLink
                            href={link.href}
                            className="inline-block py-1 text-white/80 transition-colors duration-200 hover:text-blue-300"
                          >
                            {link.label}
                          </SmartLink>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </nav>

              {/* 右：Igloo 折角返回顶部按钮 + 精简等宽辅助链接 */}
              <div className="flex flex-col items-start justify-between gap-8 md:col-span-3 md:items-end">
                <button
                  type="button"
                  onClick={handleBackToTop}
                  aria-label="返回顶部"
                  className="igloo-bracket-btn group size-12 p-0 text-white hover:bg-white/14"
                >
                  <ArrowUp
                    size={18}
                    strokeWidth={1.75}
                    aria-hidden="true"
                    className="transition-transform duration-300 ease-[var(--ease-lusion)] group-hover:-translate-y-0.5"
                  />
                </button>

                <ul className="flex flex-wrap gap-x-5 gap-y-2 font-mono text-[13px] sm:text-[12px] md:flex-col md:items-end">
                  <li>
                    <SmartLink
                      href="/privacy"
                      className="inline-block py-1 text-white/65 transition-colors hover:text-blue-300 sm:py-0 sm:text-white/50"
                    >
                      隐私政策
                    </SmartLink>
                  </li>
                  <li>
                    <a
                      href={BACKUP_SITE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block py-1 text-white/65 transition-colors hover:text-blue-300 sm:py-0 sm:text-white/50"
                    >
                      GitHub Pages 备用站
                    </a>
                  </li>
                  <li>
                    <a
                      href={ICP_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block py-1 text-white/65 transition-colors hover:text-blue-300 sm:py-0 sm:text-white/50"
                    >
                      {ICP_TEXT}
                    </a>
                  </li>
                </ul>
              </div>
            </div>

            {/* 底部细线元信息行 */}
            <div className="mt-14 flex flex-col gap-3 border-t border-white/[0.08] pt-8 font-mono text-[13px] leading-relaxed text-white/60 sm:flex-row sm:items-center sm:justify-between sm:text-[12px] sm:text-white/45">
              <p className="max-w-[58ch]">
                <a
                  href={LICENSE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="transition-colors hover:text-blue-300"
                >
                  {FOOTER.license}
                </a>
              </p>
              <p className="shrink-0">
                {'// © 2026 Mini-HBUT · by '}
                <span className="font-medium text-white/80 sm:text-white/75">{FOOTER.author}</span>
              </p>
            </div>
          </div>
        </div>

        {/* Part B: Igloo 深邃石板底部门户带（折角框） */}
        <div className="relative overflow-hidden border-t border-white/[0.08] bg-[#0c1016] text-white">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_65%_70%_at_50%_100%,rgba(77,100,255,0.12),transparent_70%)]"
          />
          <div className="studio-container relative py-14 md:py-20">
            {/* 顶栏：建筑十字 + 等宽引导文案 */}
            <div className="flex items-center justify-between gap-3 sm:gap-4">
              <span className="lusion-cross text-white/45" aria-hidden="true" />
              <p className="min-w-0 text-center font-mono text-[13px] leading-relaxed tracking-[0.1em] text-white/65 uppercase sm:text-[12px] sm:tracking-[0.12em] sm:text-white/55">
                KEEP EXPLORING · 完整使用与开发文档
              </p>
              <span className="lusion-cross text-white/45" aria-hidden="true" />
            </div>

            {/* 全宽折角门户入口 */}
            <SmartLink
              href="/docs"
              className="igloo-void-card group relative mt-8 flex items-end justify-between gap-6 rounded-[18px] bg-[#161c26]/70 px-6 py-8 transition-all duration-300 ease-[var(--ease-lusion)] hover:border-blue-400/40 hover:bg-[#1b2330]/85 md:mt-10 md:px-10 md:py-10"
            >
              {/* 四角 Igloo 折角刻度 */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-3 left-3 size-3 border-t border-l border-white/45 transition-colors duration-300 group-hover:border-blue-300"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-3 right-3 size-3 border-t border-r border-white/45 transition-colors duration-300 group-hover:border-blue-300"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-3 left-3 size-3 border-b border-l border-white/45 transition-colors duration-300 group-hover:border-blue-300"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-3 bottom-3 size-3 border-r border-b border-white/45 transition-colors duration-300 group-hover:border-blue-300"
              />

              <div className="min-w-0">
                <span className="block font-mono text-[13px] tracking-[0.1em] text-blue-300 uppercase sm:text-[12px] sm:tracking-[0.12em]">
                  {'////// KEEP EXPLORING · NEXT PORTAL'}
                </span>
                <span className="display-xl mt-2 block text-white transition-colors duration-300 ease-[var(--ease-lusion)] group-hover:text-blue-200">
                  文档中心
                </span>
              </div>

              <span
                aria-hidden="true"
                className="igloo-bracket-btn pointer-events-none size-14 shrink-0 p-0 text-white transition-all duration-300 ease-[var(--ease-lusion)] group-hover:bg-blue-500/80 md:size-18"
              >
                <ArrowRight
                  size={24}
                  strokeWidth={1.65}
                  className="transition-transform duration-300 ease-[var(--ease-lusion)] group-hover:translate-x-1"
                />
              </span>
            </SmartLink>
          </div>
        </div>
      </footer>
    );
  }

  return (
    <footer>
      {/* Part A: 纯白画廊页脚（次级页面 light 默认主题） */}
      <div className="border-t border-black/[0.08] bg-white pt-24 pb-14 text-ink md:pt-28 md:pb-16">
        <div className="studio-container">
          {/* 顶部三区栅格 */}
          <div className="grid grid-cols-1 gap-12 md:grid-cols-12 md:gap-8">
            {/* 左：品牌字标 + 一句话介绍 */}
            <div className="md:col-span-5 lg:col-span-4">
              <SmartLink href="/" className="inline-flex items-center gap-2.5 rounded-sm">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={withBase('/icon.svg')}
                  alt=""
                  width={28}
                  height={28}
                  loading="lazy"
                  decoding="async"
                  className="size-7 shrink-0 rounded-[7px]"
                />
                <span className="font-display text-[17px] font-semibold tracking-[0.06em] text-ink uppercase">
                  MINI-HBUT
                </span>
              </SmartLink>
              <p className="mt-5 max-w-[34ch] text-[15px] leading-relaxed text-ink-muted sm:text-[14.5px]">
                {FOOTER.tagline}
              </p>
            </div>

            {/* 中：导航列 */}
            <nav aria-label="页脚导航" className="grid grid-cols-2 gap-8 sm:max-w-sm md:col-span-4 lg:col-span-5">
              {FOOTER.columns.map((col) => (
                <div key={col.title}>
                  <h2 className="font-mono text-[13px] font-medium tracking-[0.06em] text-ink-subtle uppercase sm:text-[11.5px]">
                    {col.title}
                  </h2>
                  <ul className="mt-4 space-y-1.5 text-[15px] sm:space-y-2.5 sm:text-[14px]">
                    {col.links.map((link) => (
                      <li key={link.href}>
                        <SmartLink
                          href={link.href}
                          className="inline-block py-1 text-ink-muted transition-colors duration-200 hover:text-blue-600"
                        >
                          {link.label}
                        </SmartLink>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </nav>

            {/* 右：黑色圆形返回顶部按钮 + 精简辅助链接 */}
            <div className="flex flex-col items-start justify-between gap-8 md:col-span-3 md:items-end">
              <button
                type="button"
                onClick={handleBackToTop}
                aria-label="返回顶部"
                className="group inline-flex size-14 cursor-pointer items-center justify-center rounded-full bg-black text-white transition-all duration-300 ease-[var(--ease-lusion)] hover:bg-blue-600 active:scale-95"
              >
                <ArrowUp
                  size={22}
                  strokeWidth={1.75}
                  aria-hidden="true"
                  className="transition-transform duration-300 ease-[var(--ease-lusion)] group-hover:-translate-y-0.5"
                />
              </button>

              <ul className="flex flex-wrap gap-x-5 gap-y-2 text-[13px] sm:text-[12px] md:flex-col md:items-end">
                <li>
                  <SmartLink
                    href="/privacy"
                    className="inline-block py-1 text-ink-subtle transition-colors hover:text-blue-600 sm:py-0"
                  >
                    隐私政策
                  </SmartLink>
                </li>
                <li>
                  <a
                    href={BACKUP_SITE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block py-1 text-ink-subtle transition-colors hover:text-blue-600 sm:py-0"
                  >
                    GitHub Pages 备用站
                  </a>
                </li>
                <li>
                  <a
                    href={ICP_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block py-1 text-ink-subtle transition-colors hover:text-blue-600 sm:py-0"
                  >
                    {ICP_TEXT}
                  </a>
                </li>
              </ul>
            </div>
          </div>

          {/* 底部细线元信息行 */}
          <div className="mt-14 flex flex-col gap-3 border-t border-black/[0.08] pt-8 text-[13px] leading-relaxed text-ink-subtle sm:flex-row sm:items-center sm:justify-between sm:text-[12px]">
            <p className="max-w-[56ch]">
              <a
                href={LICENSE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="transition-colors hover:text-blue-600"
              >
                {FOOTER.license}
              </a>
            </p>
            <p className="shrink-0">
              © 2026 Mini-HBUT · by <span className="font-medium text-ink-muted">{FOOTER.author}</span>
            </p>
          </div>
        </div>
      </div>

      {/* Part B: Lusion 标志性深色下一页引导带 */}
      <div data-nav-theme="dark" className="section-dark bg-obsidian text-white">
        <div className="studio-container py-14 md:py-20">
          {/* 顶栏：双白色建筑十字 + 等宽引导文案 */}
          <div className="flex items-center justify-between gap-3 sm:gap-4">
            <span className="lusion-cross text-white/75" aria-hidden="true" />
            <p className="min-w-0 text-center font-mono text-[13px] leading-relaxed tracking-[0.08em] text-white/65 uppercase sm:text-[12px]">
              KEEP EXPLORING · 完整使用与开发文档
            </p>
            <span className="lusion-cross text-white/75" aria-hidden="true" />
          </div>

          {/* 全宽可点击下一页入口 */}
          <SmartLink
            href="/docs"
            className="group mt-8 flex items-end justify-between gap-6 border-t border-white/15 pt-8 md:mt-10 md:pt-10"
          >
            <div className="min-w-0">
              <span className="block font-mono text-[13px] tracking-[0.06em] text-blue-300 uppercase sm:text-[12px]">
                NEXT PAGE
              </span>
              <span className="display-xl mt-2 block text-white transition-colors duration-300 ease-[var(--ease-lusion)] group-hover:text-blue-300">
                文档中心
              </span>
            </div>
            <span
              aria-hidden="true"
              className="inline-flex size-16 shrink-0 items-center justify-center rounded-full border border-white/25 text-white transition-all duration-300 ease-[var(--ease-lusion)] group-hover:border-blue-500 group-hover:bg-blue-500 md:size-20"
            >
              <ArrowRight
                size={28}
                strokeWidth={1.6}
                className="transition-transform duration-300 ease-[var(--ease-lusion)] group-hover:translate-x-1"
              />
            </span>
          </SmartLink>
        </div>
      </div>
    </footer>
  );
}
