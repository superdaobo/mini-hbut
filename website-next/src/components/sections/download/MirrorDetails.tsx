'use client';

import { lazy, Suspense, useState, type RefObject } from 'react';
import { ChevronDown } from 'lucide-react';
import { DOWNLOAD_COPY } from './copy';
import type { ReleaseState } from './useLatestRelease';

const MirrorContent = lazy(() => import('./MirrorContent'));

type Props = {
  state: ReleaseState;
  detailsRef: RefObject<HTMLDetailsElement | null>;
};

/** 原生 <details> 折叠：线路说明 + 每个安装包的全部线路 + 发布页（Igloo 暗空半透石板容器） */
export default function MirrorDetails({ state, detailsRef }: Props) {
  const [opened, setOpened] = useState(false);

  return (
    <details
      ref={detailsRef}
      onToggle={event => { if (event.currentTarget.open) setOpened(true); }}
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

      {opened && <Suspense fallback={<p role="status" className="px-5 pb-5">正在打开下载线路…</p>}><MirrorContent state={state} /></Suspense>}
      <noscript><a href="https://github.com/superdaobo/mini-hbut/releases" className="mx-5 underline">打开完整发布页</a></noscript>
    </details>
  );
}
