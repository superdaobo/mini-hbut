'use client';

import type { RefObject } from 'react';
import { ChevronDown } from 'lucide-react';
import { formatBytes, RELEASE_PAGE_LINKS } from '@/lib/releases';
import { ASSET_LABEL, DOWNLOAD_COPY, MIRROR_NOTES, PLATFORM_META, mirrorName } from './copy';
import { ExternalLink } from './parts';
import type { ReleaseState } from './useLatestRelease';

type Props = {
  state: ReleaseState;
  detailsRef: RefObject<HTMLDetailsElement | null>;
};

const MIRROR_LINK_CLASS =
  'inline-flex items-center py-1 text-[13.5px] text-blue-300 underline-offset-4 transition-colors duration-200 hover:text-white hover:underline sm:py-0 sm:text-xs';

/** 原生 <details> 折叠：线路说明 + 每个安装包的全部线路 + 发布页（Igloo 暗空半透石板容器） */
export default function MirrorDetails({ state, detailsRef }: Props) {
  const assets = state.status === 'ready' ? state.release.assets : [];

  return (
    <details
      ref={detailsRef}
      id="download-mirrors"
      className="igloo-void-card group rounded-[16px] bg-[#1b212c]/55 transition-colors duration-300 hover:border-white/20"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-5 text-[15px] font-medium text-white transition-colors sm:px-6 sm:text-base [&::-webkit-details-marker]:hidden">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-mono text-[13px] tracking-[0.12em] text-blue-300 uppercase sm:text-xs sm:tracking-[0.14em]">
            {'// MIRRORS'}
          </span>
          <span>{DOWNLOAD_COPY.mirrorsSummary}</span>
        </span>
        <ChevronDown
          size={18}
          strokeWidth={1.6}
          aria-hidden="true"
          className="shrink-0 text-[#a4afc2] transition-transform duration-300 ease-lusion group-open:rotate-180 group-open:text-blue-300"
        />
      </summary>

      <div className="space-y-8 border-t border-white/10 px-5 pb-8 pt-6 sm:px-6">
        <p className="max-w-3xl text-[13.5px] leading-relaxed text-[#b4becf] sm:text-xs">{DOWNLOAD_COPY.mirrorsIntro}</p>

        {/* 线路类别说明 */}
        <dl className="grid gap-px overflow-hidden rounded-[12px] border border-white/10 bg-white/10 md:grid-cols-3">
          {MIRROR_NOTES.map((note) => (
            <div key={note.kind} className="bg-[#14181f]/90 p-5">
              <dt className="text-[14.5px] font-medium text-white sm:text-sm">{note.title}</dt>
              <dd className="mt-1.5 break-all font-mono text-[13.5px] text-blue-300/90 sm:text-xs">{note.hosts}</dd>
              <dd className="mt-3 text-[13.5px] leading-relaxed text-[#b4becf] sm:text-xs sm:text-[#a4afc2]">
                {note.desc}
              </dd>
            </div>
          ))}
        </dl>

        {/* 每个安装包的全部线路 */}
        {assets.length > 0 && (
          <div>
            <h4 className="text-[14.5px] font-medium text-white sm:text-sm">
              {DOWNLOAD_COPY.mirrorsPerFile}
              {state.status === 'ready' && (
                <span className="ml-2.5 font-mono text-[13px] font-normal text-white/60 tabular-nums sm:text-xs sm:text-white/50">
                  v{state.release.version}
                </span>
              )}
            </h4>
            <ul className="mt-4 divide-y divide-white/[0.08] border-y border-white/[0.08]">
              {assets.map((asset) => {
                const size = formatBytes(asset.size);
                return (
                  <li key={asset.kind} className="py-4">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="text-[14.5px] font-medium text-white sm:text-sm">
                        {PLATFORM_META[asset.platform].name} · {ASSET_LABEL[asset.kind]}
                      </span>
                      <span
                        title={asset.fileName}
                        className="max-w-full min-w-0 truncate font-mono text-[13px] text-[#b4becf] sm:text-xs sm:text-[#a4afc2]"
                      >
                        {asset.fileName}
                      </span>
                      {size && (
                        <span className="font-mono text-[13px] text-white/55 tabular-nums sm:text-xs sm:text-white/45">
                          {size}
                        </span>
                      )}
                    </div>
                    {asset.sha256 && (
                      <p className="mt-1.5 break-all font-mono text-[13.5px] text-white/60 sm:text-xs sm:text-white/45">
                        {DOWNLOAD_COPY.sha256} {asset.sha256}
                      </p>
                    )}
                    {asset.inferred && (
                      <p className="mt-1.5 text-[13.5px] text-white/60 sm:text-xs sm:text-white/45">
                        {DOWNLOAD_COPY.inferredNote}
                      </p>
                    )}
                    <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-2">
                      {asset.mirrors.map((mirror) => (
                        <ExternalLink key={mirror.url} href={mirror.url} className={MIRROR_LINK_CLASS} title={mirror.url}>
                          {mirrorName(mirror)}
                        </ExternalLink>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* 发布页 */}
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
          <span className="text-[14px] font-medium text-white sm:text-sm">{DOWNLOAD_COPY.mirrorsReleasePage}</span>
          {RELEASE_PAGE_LINKS.map((link) => (
            <ExternalLink key={link.url} href={link.url} className={MIRROR_LINK_CLASS} title={link.url}>
              {mirrorName(link)}
            </ExternalLink>
          ))}
        </div>
      </div>
    </details>
  );
}
