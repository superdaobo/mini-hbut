'use client';

import { useCallback, useEffect, useState } from 'react';
import { fetchLatestRelease, type ReleaseInfo } from '@/lib/releases';

export type ReleaseState =
  | { status: 'loading'; release: null }
  | { status: 'ready'; release: ReleaseInfo }
  | { status: 'error'; release: null };

export type ReleaseStatus = ReleaseState['status'];

/** 客户端拉取最新稳定版；卸载或重试时取消进行中的请求 */
export function useLatestRelease(): { state: ReleaseState; retry: () => void } {
  const [state, setState] = useState<ReleaseState>({ status: 'loading', release: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    fetchLatestRelease(controller.signal).then(
      (release) => {
        if (active) setState({ status: 'ready', release });
      },
      (error: unknown) => {
        // 只有本组件主动取消（卸载 / 重试）才忽略；其它任何失败都进入错误态
        if (!active || controller.signal.aborted) return;
        if (process.env.NODE_ENV !== 'production') {
          console.warn('[download] 获取最新版本失败', error);
        }
        setState({ status: 'error', release: null });
      },
    );

    return () => {
      active = false;
      controller.abort();
    };
  }, [attempt]);

  const retry = useCallback(() => {
    setState({ status: 'loading', release: null });
    setAttempt((n) => n + 1);
  }, []);

  return { state, retry };
}
