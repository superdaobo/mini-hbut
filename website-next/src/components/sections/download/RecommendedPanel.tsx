'use client';

import { ArrowUpRight, Download as DownloadIcon } from 'lucide-react';
import { APP_STORE_LINKS } from '@/content/home';
import {
  assetsForPlatform,
  formatBytes,
  RELEASE_PAGE_LINKS,
  type Platform,
} from '@/lib/releases';
import { ARCH_LABEL, ASSET_LABEL, DOWNLOAD_COPY, PLATFORM_META } from './copy';
import PlatformIcon from './PlatformIcon';
import { AppStoreLink, ExternalLink, Skeleton, UnavailableButton } from './parts';
import type { ReleaseState } from './useLatestRelease';

const ACTION_TEXT_LINK_CLASS =
  'inline-flex items-center py-1.5 text-[13.5px] text-fg-muted underline-offset-4 transition-colors duration-200 hover:text-white hover:underline sm:text-xs';

type Props = {
  /** undefined = 尚未检测（首帧）；null = 无法识别 */
  detected: Platform | null | undefined;
  state: ReleaseState;
  onOpenMirrors: () => void;
  onSeeAll: () => void;
};

/** 「为你的设备推荐」Igloo 暗空石板半透主卡片（#1b212c + 顶部电光蓝细线 + 四角折角标尺） */
export default function RecommendedPanel({ detected, state, onOpenMirrors, onSeeAll }: Props) {
  return (
    <div className="igloo-void-card relative overflow-hidden rounded-[20px] bg-gradient-to-br from-[#232b39]/75 via-[#1b212c]/70 to-[#14181f]/85 p-6 shadow-[0_24px_60px_rgba(6,9,14,0.42)] sm:p-8 lg:p-10">
      {/* 顶部电光蓝渐变细线 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-blue-400/90 via-blue-300/45 to-transparent"
      />
      {/* 四角 Igloo 折角装饰 */}
      <span aria-hidden="true" className="pointer-events-none absolute top-3 left-3 size-2.5 border-t border-l border-white/30" />
      <span aria-hidden="true" className="pointer-events-none absolute top-3 right-3 size-2.5 border-t border-r border-white/30" />
      <span aria-hidden="true" className="pointer-events-none absolute bottom-3 left-3 size-2.5 border-b border-l border-white/30" />
      <span aria-hidden="true" className="pointer-events-none absolute right-3 bottom-3 size-2.5 border-r border-b border-white/30" />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="inline-flex items-center gap-2 font-mono text-[13px] font-medium tracking-[0.1em] text-blue-300 uppercase sm:text-[12px] sm:tracking-[0.12em]">
          <span className="size-1.5 rounded-full bg-blue-400 shadow-[0_0_8px_rgba(77,100,255,0.85)]" aria-hidden="true" />
          {DOWNLOAD_COPY.recommendTitle}
        </p>
        {detected && state.status === 'ready' && (
          <span className="font-mono text-[13px] tracking-[0.1em] text-white/60 uppercase tabular-nums sm:text-[12px] sm:tracking-[0.12em] sm:text-white/50">
            v{state.release.version} · {PLATFORM_META[detected].name}
          </span>
        )}
      </div>

      {detected === undefined ? (
        <PanelSkeleton />
      ) : detected === null ? (
        <div className="mt-6 flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[15px] leading-relaxed text-[#b4becf] sm:text-sm">{DOWNLOAD_COPY.recommendUnknown}</p>
          <button type="button" onClick={onSeeAll} className="btn btn-primary shrink-0 self-start sm:self-auto">
            {DOWNLOAD_COPY.seeAll}
          </button>
        </div>
      ) : (
        <PanelBody platform={detected} state={state} onOpenMirrors={onOpenMirrors} />
      )}
    </div>
  );
}

function PanelSkeleton() {
  return (
    <div className="mt-6 flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between" aria-hidden="true">
      <div className="flex items-center gap-5">
        <span className="block size-14 shrink-0 animate-pulse rounded-[15px] bg-white/[0.08]" />
        <div className="space-y-3">
          <Skeleton className="h-6 w-36" />
          <Skeleton className="h-4 w-56" />
        </div>
      </div>
      <Skeleton className="h-[52px] w-48" />
    </div>
  );
}

function PanelBody({
  platform,
  state,
  onOpenMirrors,
}: {
  platform: Platform;
  state: ReleaseState;
  onOpenMirrors: () => void;
}) {
  const meta = PLATFORM_META[platform];
  const isIos = platform === 'ios';
  const assets = isIos ? [] : assetsForPlatform(state.release, platform);
  const [primary, ...others] = assets;
  const primarySize = primary ? formatBytes(primary.size) : '';
  const primaryArch = primary ? (ARCH_LABEL[primary.arch] ?? primary.arch) : '';

  return (
    <div className="mt-6 flex flex-col gap-8 lg:flex-row lg:items-center lg:justify-between">
      {/* 左：平台图标 + 标题 + 文件元信息 */}
      <div className="flex min-w-0 items-start gap-5">
        <span className="grid size-14 shrink-0 place-items-center rounded-[15px] border border-white/12 bg-[#14181f]/80 text-white">
          <PlatformIcon platform={platform} size={26} />
        </span>
        <div className="min-w-0">
          <h3 className="display-md text-white">{meta.name}</h3>
          <p className="mt-1.5 text-[15px] leading-relaxed text-[#b4becf] sm:text-sm sm:text-[#a8b2c4]">
            {meta.requirement}
          </p>
          {!isIos && state.status === 'loading' && <Skeleton className="mt-3.5 h-6 w-64 max-w-full" />}
          {!isIos && state.status === 'ready' && primary && (
            <div className="mt-3.5 flex flex-wrap items-center gap-2 font-mono text-[12.5px] tabular-nums sm:text-xs">
              <span
                title={primary.fileName}
                className="max-w-full truncate rounded-md border border-white/10 bg-[#11151c]/75 px-2.5 py-1.5 text-[12.5px] text-white/90 sm:py-1 sm:text-xs"
              >
                {primary.fileName}
              </span>
              {primarySize && (
                <span className="rounded-md border border-white/[0.09] bg-white/[0.05] px-2.5 py-1.5 text-[#c4cde0] sm:py-1 sm:text-[#b4becf]">
                  {primarySize}
                </span>
              )}
              {primaryArch && (
                <span className="rounded-md border border-blue-400/30 bg-blue-500/15 px-2.5 py-1.5 text-blue-200 sm:py-1">
                  {primaryArch}
                </span>
              )}
            </div>
          )}
          {!isIos && state.status === 'error' && (
            <p className="mt-3.5 text-[15px] leading-relaxed text-[#b4becf] sm:text-sm sm:text-[#a8b2c4]">
              {DOWNLOAD_COPY.fetchFailedHint}
            </p>
          )}
        </div>
      </div>

      {/* 右：高对比纯白电光蓝扩散主按钮 + Igloo 折角辅助格式与线路 */}
      <div className="flex min-w-0 shrink-0 flex-col items-start gap-4 lg:items-end">
        {isIos ? (
          <>
            <AppStoreLink className="lusion-pill lusion-pill--dark group">
              <span className="lusion-pill__dot group-hover:[transform:scale(88)]" aria-hidden="true" />
              <span className="lusion-pill__label inline-flex items-center gap-2">
                <PlatformIcon platform="ios" size={16} />
                {DOWNLOAD_COPY.openAppStore}
              </span>
              <span className="lusion-pill__arrow" aria-hidden="true">
                <ArrowUpRight size={16} strokeWidth={1.75} />
              </span>
            </AppStoreLink>
            <a href={APP_STORE_LINKS.testFlight} className={ACTION_TEXT_LINK_CLASS}>
              {DOWNLOAD_COPY.testFlight}
            </a>
          </>
        ) : state.status === 'loading' ? (
          <Skeleton className="h-[52px] w-52" />
        ) : state.status === 'error' ? (
          <ExternalLink
            href={RELEASE_PAGE_LINKS[0].url}
            className="igloo-bracket-btn min-h-[42px] px-4 py-2.5 text-[13.5px] sm:min-h-0 sm:text-[12.5px]"
          >
            {DOWNLOAD_COPY.githubFallback}
            <ArrowUpRight size={16} strokeWidth={1.6} aria-hidden="true" />
          </ExternalLink>
        ) : primary ? (
          <>
            <ExternalLink
              href={primary.url}
              className="lusion-pill lusion-pill--dark group"
              title={primary.fileName}
            >
              <span className="lusion-pill__dot group-hover:[transform:scale(88)]" aria-hidden="true" />
              <span className="lusion-pill__label">{`${DOWNLOAD_COPY.download} ${ASSET_LABEL[primary.kind]}`}</span>
              <span className="lusion-pill__arrow" aria-hidden="true">
                <DownloadIcon size={16} strokeWidth={1.75} />
              </span>
            </ExternalLink>
            {others.length > 0 && (
              <div className="flex flex-wrap items-center gap-2.5 lg:justify-end">
                <span className="font-mono text-[13.5px] text-white/60 sm:text-xs sm:text-white/45">
                  {DOWNLOAD_COPY.otherFormats}
                </span>
                {others.map((asset) => {
                  const size = formatBytes(asset.size);
                  return (
                    <ExternalLink
                      key={asset.kind}
                      href={asset.url}
                      className="igloo-bracket-btn min-h-[38px] px-3.5 py-1.5 text-[13.5px] tracking-[0.04em] hover:bg-blue-500/20 sm:min-h-0 sm:px-3 sm:text-xs"
                      title={asset.fileName}
                    >
                      {ASSET_LABEL[asset.kind]}
                      {size ? (
                        <span className="font-mono text-[12.5px] font-normal text-white/70 tabular-nums sm:text-[11px] sm:text-white/60">
                          {size}
                        </span>
                      ) : null}
                    </ExternalLink>
                  );
                })}
              </div>
            )}
            <button type="button" onClick={onOpenMirrors} className={`${ACTION_TEXT_LINK_CLASS} cursor-pointer`}>
              {DOWNLOAD_COPY.slowHint}
            </button>
          </>
        ) : (
          <UnavailableButton label={DOWNLOAD_COPY.unavailable} />
        )}
      </div>
    </div>
  );
}
