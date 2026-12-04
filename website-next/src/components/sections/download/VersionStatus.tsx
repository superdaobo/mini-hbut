'use client';

import Link from 'next/link';
import { ArrowRight, RotateCw } from 'lucide-react';
import { formatReleaseDate } from '@/lib/releases';
import { DOWNLOAD_COPY } from './copy';
import { Skeleton } from './parts';
import type { ReleaseState } from './useLatestRelease';

type Props = {
  state: ReleaseState;
  onRetry: () => void;
};

/** 标题右侧：Igloo 最新版本遥测胶囊 / 加载占位 / 安静的错误态 + 折角更新日志入口 */
export default function VersionStatus({ state, onRetry }: Props) {
  const date = state.status === 'ready' ? formatReleaseDate(state.release.date) : '';

  return (
    <div className="flex min-h-[64px] shrink-0 flex-col items-start gap-3 lg:items-end" aria-live="polite">
      {state.status === 'loading' && (
        <div className="igloo-void-card flex h-10 items-center rounded-full bg-[#1b212c]/70 px-4">
          <Skeleton className="h-3.5 w-44" />
          <span className="sr-only">{DOWNLOAD_COPY.versionLoading}</span>
        </div>
      )}

      {state.status === 'ready' && (
        <p className="igloo-void-card inline-flex min-h-10 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-full border-white/12 bg-[#1b212c]/70 px-4 py-2 text-[13px] text-[#c4cde0] tabular-nums sm:text-[12px] sm:text-[#b4becf]">
          <span
            className="size-2 shrink-0 rounded-full bg-blue-400 shadow-[0_0_8px_rgba(77,100,255,0.85)]"
            aria-hidden="true"
          />
          <span>{DOWNLOAD_COPY.latestLabel}</span>
          <span className="font-mono font-medium text-white">v{state.release.version}</span>
          {date && (
            <>
              <span aria-hidden="true" className="text-white/35">
                ·
              </span>
              <time dateTime={state.release.date} className="font-mono text-[13px] text-[#b4becf] sm:text-[12px] sm:text-[#a4afc2]">
                {date}
              </time>
            </>
          )}
        </p>
      )}

      {state.status === 'error' && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-[14px] text-[#b4becf] sm:text-sm sm:text-[#a8b2c4]">{DOWNLOAD_COPY.versionError}</p>
          <button
            type="button"
            onClick={onRetry}
            className="igloo-bracket-btn min-h-[38px] px-3.5 py-2 text-[13px] sm:min-h-0 sm:px-3 sm:py-1.5 sm:text-[12px]"
          >
            <RotateCw size={14} strokeWidth={1.6} aria-hidden="true" />
            {DOWNLOAD_COPY.retry}
          </button>
        </div>
      )}

      <Link
        href="/releases"
        className="igloo-bracket-btn group min-h-[40px] px-4 py-2 text-[13.5px] tracking-[0.08em] text-blue-200 uppercase hover:bg-blue-500/20 hover:text-white sm:min-h-0 sm:px-3.5 sm:text-[12px] sm:tracking-[0.1em]"
      >
        <span>{DOWNLOAD_COPY.changelog}</span>
        <ArrowRight
          size={14}
          strokeWidth={1.7}
          aria-hidden="true"
          className="transition-transform duration-300 ease-lusion group-hover:translate-x-1"
        />
      </Link>
    </div>
  );
}
