'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { DOWNLOAD_INTRO } from '@/content/home';
import { PREFETCH_RELEASE_EVENT, scrollToId } from '@/components/SmoothScroll';
import { detectPlatform, type Platform } from '@/lib/releases';
import { DOWNLOAD_COPY } from '@/components/sections/download/copy';
import MirrorDetails from '@/components/sections/download/MirrorDetails';
import PlatformList from '@/components/sections/download/PlatformList';
import RecommendedPanel from '@/components/sections/download/RecommendedPanel';
import VersionStatus from '@/components/sections/download/VersionStatus';
import { useLatestRelease } from '@/components/sections/download/useLatestRelease';
import { revealClass, useRevealOnce } from '@/components/sections/download/useRevealOnce';

/** 仅在客户端调用：读取 UA 与平台提示 */
function detectClientPlatform(): Platform | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return detectPlatform(nav.userAgent, {
    platform: nav.platform,
    uaDataPlatform: nav.userAgentData?.platform,
    maxTouchPoints: nav.maxTouchPoints,
  });
}

export default function Download() {
  const sectionRef = useRef<HTMLElement>(null);
  const [shouldFetch, setShouldFetch] = useState(false);
  const { state, retry } = useLatestRelease(shouldFetch);
  // undefined = 首帧尚未检测（与服务端渲染一致，避免 hydration mismatch）
  const [detected, setDetected] = useState<Platform | null | undefined>(undefined);
  const mirrorsRef = useRef<HTMLDetailsElement>(null);

  const header = useRevealOnce<HTMLDivElement>();
  const body = useRevealOnce<HTMLDivElement>();

  useEffect(() => {
    setDetected(detectClientPlatform());
  }, []);

  // 折线以下懒加载：仅当接近视口、直达 #download* 锚点或收到预取事件时才发起版本探测请求
  useEffect(() => {
    if (shouldFetch) return;
    if (/^#download/i.test(window.location.hash)) {
      setShouldFetch(true);
      return;
    }

    const activate = () => setShouldFetch(true);
    const onHashChange = () => {
      if (/^#download/i.test(window.location.hash)) activate();
    };

    window.addEventListener('hashchange', onHashChange);
    window.addEventListener(PREFETCH_RELEASE_EVENT, activate);

    let observer: IntersectionObserver | null = null;
    const el = sectionRef.current;
    if (el && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            activate();
          }
        },
        { rootMargin: '600px 0px 200px 0px' },
      );
      observer.observe(el);
    } else {
      activate();
    }

    return () => {
      observer?.disconnect();
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener(PREFETCH_RELEASE_EVENT, activate);
    };
  }, [shouldFetch]);

  const openMirrors = useCallback(() => {
    const el = mirrorsRef.current;
    if (el) el.open = true;
    scrollToId('download-mirrors');
  }, []);

  const seeAll = useCallback(() => {
    scrollToId('download-platforms');
  }, []);

  return (
    <section
      ref={sectionRef}
      id="download"
      aria-labelledby="download-title"
      data-nav-theme="dark"
      className="section-dark igloo-void-bg relative overflow-hidden border-t border-white/[0.08] pt-28 pb-24 text-white md:pt-36 md:pb-32"
    >
      {/* Igloo 暗空体积光与点阵标尺 */}
      <div aria-hidden="true" className="igloo-dot-grid pointer-events-none absolute inset-0 opacity-[0.14]" />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_62%_42%_at_50%_0%,rgba(128,147,255,0.11),transparent_70%)]"
      />

      <div className="studio-container relative">
        {/* 顶部建筑十字准星与章节索引 */}
        <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-5 sm:gap-4">
          <span className="lusion-cross text-white/35" aria-hidden="true" />
          <span className="min-w-0 text-center font-mono text-[12.5px] leading-relaxed tracking-[0.12em] text-white/60 uppercase sm:text-[11px] sm:tracking-[0.18em] sm:text-white/45">
            CHAMBER 04 · MULTI-PLATFORM DISTRIBUTION
          </span>
          <span className="lusion-cross text-white/35" aria-hidden="true" />
        </div>

        {/* 标题 + 版本状态 */}
        <div
          ref={header.ref}
          className={clsx(
            'mt-14 flex flex-col gap-8 md:mt-20 lg:flex-row lg:items-end lg:justify-between lg:gap-12',
            revealClass(header.phase),
          )}
        >
          <div className="max-w-4xl">
            <p className="font-mono text-[13px] font-medium tracking-[0.14em] text-blue-300 uppercase sm:text-[12px]">
              {'////// DISTRIBUTION'}
            </p>
            <h2 id="download-title" className="display-xl mt-3 text-white">
              {DOWNLOAD_INTRO.title}
            </h2>
            <p className="lead mt-6 max-w-2xl text-pretty text-[#b4becf]">{DOWNLOAD_INTRO.sub}</p>
          </div>
          <VersionStatus state={state} onRetry={retry} />
        </div>

        <div ref={body.ref} className={clsx('mt-14 md:mt-20', revealClass(body.phase))}>
          {/* 为你的设备推荐 */}
          <RecommendedPanel detected={detected} state={state} onOpenMirrors={openMirrors} onSeeAll={seeAll} />

          {/* 全部平台 */}
          <div id="download-platforms" className="mt-16 md:mt-20">
            <div className="flex items-center justify-between gap-4">
              <h3 className="font-mono text-[13px] font-medium tracking-[0.12em] text-white/65 uppercase sm:text-xs sm:tracking-[0.14em] sm:text-white/55">
                {`// ${DOWNLOAD_COPY.allPlatforms}`}
              </h3>
              <span className="font-mono text-[13px] tracking-[0.12em] text-white/55 uppercase tabular-nums sm:text-xs sm:tracking-[0.14em] sm:text-white/45">
                05 PLATFORMS
              </span>
            </div>
            <div className="mt-4">
              <PlatformList state={state} current={detected} />
            </div>
          </div>

          {/* 下载线路 */}
          <div className="mt-10 md:mt-12">
            <MirrorDetails state={state} detailsRef={mirrorsRef} />
          </div>
        </div>

        {/* 底部建筑十字准星收口 */}
        <div className="mt-16 flex items-center justify-between gap-3 border-t border-white/10 pt-6 sm:gap-4 md:mt-24">
          <span className="lusion-cross text-white/35" aria-hidden="true" />
          <span className="min-w-0 text-center font-mono text-[12.5px] leading-relaxed tracking-[0.12em] text-white/60 uppercase sm:text-[11px] sm:tracking-[0.18em] sm:text-white/45">
            WINDOWS · MACOS · ANDROID · IOS · LINUX
          </span>
          <span className="lusion-cross text-white/35" aria-hidden="true" />
        </div>
      </div>
    </section>
  );
}
