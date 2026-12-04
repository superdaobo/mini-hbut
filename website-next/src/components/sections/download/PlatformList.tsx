'use client';

import { ArrowUpRight, Download as DownloadIcon } from 'lucide-react';
import clsx from 'clsx';
import { APP_STORE_LINKS } from '@/content/home';
import {
  assetsForPlatform,
  formatBytes,
  PLATFORM_ORDER,
  RELEASE_PAGE_LINKS,
  type Platform,
} from '@/lib/releases';
import { ASSET_LABEL, DOWNLOAD_COPY, PLATFORM_META } from './copy';
import PlatformIcon from './PlatformIcon';
import { AppStoreLink, ExternalLink, Skeleton, UnavailableButton } from './parts';
import type { ReleaseState } from './useLatestRelease';

const ROW_TEXT_LINK_CLASS =
  'inline-flex min-h-[38px] items-center py-1.5 text-[13.5px] text-fg-muted underline-offset-4 transition-colors duration-200 hover:text-white hover:underline sm:min-h-0 sm:py-1 sm:text-xs';

type Props = {
  state: ReleaseState;
  current: Platform | null | undefined;
};

/** 稳定锚点：Hero「安卓下载」等会精确定位到 download-android / download-ios */
const ROW_ID: Record<Platform, string> = {
  windows: 'download-windows',
  macos: 'download-macos',
  android: 'download-android',
  ios: 'download-ios',
  linux: 'download-linux',
};

/** 全部平台：Igloo 暗空半透石板列表行 */
export default function PlatformList({ state, current }: Props) {
  return (
    <ul className="grid gap-3">
      {PLATFORM_ORDER.map((platform) => (
        <PlatformRow key={platform} platform={platform} state={state} isCurrent={current === platform} />
      ))}
    </ul>
  );
}

function PlatformRow({
  platform,
  state,
  isCurrent,
}: {
  platform: Platform;
  state: ReleaseState;
  isCurrent: boolean;
}) {
  const meta = PLATFORM_META[platform];
  const headingId = `${ROW_ID[platform]}-title`;

  return (
    <li
      id={ROW_ID[platform]}
      aria-labelledby={headingId}
      className={clsx(
        'igloo-void-card group relative flex flex-col gap-4 rounded-[16px] px-5 py-5 transition-all duration-300 hover:border-white/25 hover:bg-[#1f2735]/80 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-6',
        isCurrent
          ? 'border-blue-400/45 bg-[#1f2838]/75 shadow-[0_0_0_1px_rgba(77,100,255,0.16)]'
          : 'border-white/10 bg-[#1b212c]/55',
      )}
    >
      <div className="flex min-w-0 items-center gap-4">
        <span
          className={clsx(
            'grid size-11 shrink-0 place-items-center rounded-[11px] border bg-[#14181f]/80 transition-colors duration-300',
            isCurrent
              ? 'border-blue-400/40 text-white'
              : 'border-white/10 text-[#a4afc2] group-hover:border-blue-400/35 group-hover:text-white',
          )}
        >
          <PlatformIcon platform={platform} size={20} />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h4 id={headingId} className="text-[16px] font-medium tracking-tight text-white">
              {meta.name}
            </h4>
            {isCurrent && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-400/35 bg-blue-500/15 px-2.5 py-0.5 font-mono text-[12.5px] font-medium text-blue-200 sm:text-[11px]">
                <span className="size-1.5 rounded-full bg-blue-400" aria-hidden="true" />
                {DOWNLOAD_COPY.recommendedBadge}
              </span>
            )}
          </div>
          <p className="mt-1 text-[13.5px] leading-relaxed text-[#b4becf] sm:text-xs sm:text-[#a4afc2]">
            {meta.requirement}
          </p>
        </div>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 sm:justify-end">
        {platform === 'ios' ? (
          <IosActions state={state} isCurrent={isCurrent} />
        ) : (
          <DesktopActions platform={platform} state={state} isCurrent={isCurrent} />
        )}
      </div>
    </li>
  );
}

function IosActions({ state, isCurrent }: { state: ReleaseState; isCurrent: boolean }) {
  const ipa = state.status === 'ready' ? assetsForPlatform(state.release, 'ios').find((a) => a.kind === 'ipa') : undefined;
  return (
    <>
      <AppStoreLink
        className={clsx(
          'igloo-bracket-btn min-h-[40px] px-4 py-2 text-[13.5px] tracking-[0.04em] sm:px-3.5',
          isCurrent ? 'bg-white text-[#14181f] hover:bg-blue-500 hover:text-white' : 'hover:bg-blue-500/25',
        )}
      >
        {DOWNLOAD_COPY.appStore}
        <ArrowUpRight size={14} strokeWidth={1.7} aria-hidden="true" />
      </AppStoreLink>
      <a href={APP_STORE_LINKS.testFlight} className={ROW_TEXT_LINK_CLASS}>
        {DOWNLOAD_COPY.testFlight}
      </a>
      {ipa && (
        <ExternalLink href={ipa.url} className={ROW_TEXT_LINK_CLASS} title={ipa.fileName}>
          {ASSET_LABEL.ipa}
        </ExternalLink>
      )}
    </>
  );
}

function DesktopActions({
  platform,
  state,
  isCurrent,
}: {
  platform: Platform;
  state: ReleaseState;
  isCurrent: boolean;
}) {
  if (state.status === 'loading') {
    return (
      <>
        <Skeleton className="h-9 w-32" />
        <span className="sr-only">{DOWNLOAD_COPY.versionLoading}</span>
      </>
    );
  }

  if (state.status === 'error') {
    return (
      <ExternalLink
        href={RELEASE_PAGE_LINKS[0].url}
        className="igloo-bracket-btn min-h-[40px] px-4 py-2 text-[13.5px] sm:px-3.5"
      >
        {DOWNLOAD_COPY.githubShort}
        <ArrowUpRight size={15} strokeWidth={1.6} aria-hidden="true" />
      </ExternalLink>
    );
  }

  const [primary, ...others] = assetsForPlatform(state.release, platform);
  if (!primary) return <UnavailableButton label={DOWNLOAD_COPY.unavailable} small />;

  const size = formatBytes(primary.size);
  return (
    <>
      <ExternalLink
        href={primary.url}
        className={clsx(
          'igloo-bracket-btn min-h-[40px] px-4 py-2 text-[13.5px] tracking-[0.04em] sm:px-3.5',
          isCurrent ? 'bg-white text-[#14181f] hover:bg-blue-500 hover:text-white' : 'hover:bg-blue-500/25',
        )}
        title={primary.fileName}
      >
        <DownloadIcon size={15} strokeWidth={1.7} aria-hidden="true" />
        <span>{`${DOWNLOAD_COPY.download} ${primary.format}`}</span>
        {size && (
          <span className="font-mono text-[13.5px] font-normal opacity-80 tabular-nums sm:text-xs">
            {size}
          </span>
        )}
      </ExternalLink>
      {others.map((asset) => {
        const otherSize = formatBytes(asset.size);
        return (
          <ExternalLink key={asset.kind} href={asset.url} className={ROW_TEXT_LINK_CLASS} title={asset.fileName}>
            {asset.format}
            {otherSize ? (
              <span className="ml-1.5 font-mono text-[13.5px] text-white/55 tabular-nums sm:text-xs sm:text-white/45">
                {otherSize}
              </span>
            ) : null}
          </ExternalLink>
        );
      })}
    </>
  );
}
