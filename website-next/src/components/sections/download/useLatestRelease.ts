'use client';

import { useCallback, useEffect, useState } from 'react';
import { fetchLatestRelease, type ReleaseInfo } from '@/lib/releases';

export type ReleaseState =
  | { status: 'loading'; release: null }
  | { status: 'ready'; release: ReleaseInfo }
  | { status: 'error'; release: null };

export type ReleaseStatus = ReleaseState['status'];

/** 客户端按需拉取最新稳定版；enabled 首次变为 true 后锁存并单次触发，卸载或重试时取消进行中的请求 */
export function useLatestRelease(enabled = true): { state: ReleaseState; retry: () => void } {
  const [state, setState] = useState<ReleaseState>({ status: 'loading', release: null });
  const [activated, setActivated] = useState(enabled);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (enabled) setActivated(true);
  }, [enabled]);

  useEffect(() => {
    if (!activated) return;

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
  }, [activated, attempt]);

  const retry = useCallback(() => {
    setActivated(true);
    setState({ status: 'loading', release: null });
    setAttempt((n) => n + 1);
  }, []);

  return { state, retry };
}
