'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export type PreloaderPhase = 'loading' | 'completing' | 'revealing' | 'done';

export type IglooPreloaderProps = {
  /** 外部上报的真实目标进度（0–100）；ready=false 前严格封顶于 92% */
  targetProgress: number;
  /** 场景是否已就绪（WebGL 首帧渲染完成、降级层就绪或 7000ms 硬超时触发） */
  ready: boolean;
  /** 当前加载阶段可读提示文案 */
  stageLabel?: string;
  /** 揭幕放行时触发一次（进入 revealing 或 reduced-motion 直接切至 done） */
  onRevealed?: () => void;
};

/** ready=false 前允许推进的最大显示百分比，杜绝未就绪提前到达 100% */
export const PRELOADER_LOADING_CAP = 92;
/** 就绪后平滑冲刺至 100% 的补间时长（220–320ms 区间） */
const COMPLETING_DURATION_MS = 260;
/** 抵达 100% 后的短暂停顿，让用户清晰感知完整进度收束 */
const HOLD_AT_100_MS = 90;
/** completing 阶段最长硬超时，防止后台 tab rAF 节流导致死锁 */
const COMPLETING_HARD_TIMEOUT_MS = 500;
/** revealing 阶段淡出过渡时长与确定性卸载延时（绝不依赖 onTransitionEnd） */
const REVEAL_UNMOUNT_DELAY_MS = 540;

const PHASE_ORDER: Record<PreloaderPhase, number> = {
  loading: 0,
  completing: 1,
  revealing: 2,
  done: 3,
};

const DEFAULT_STAGE_LABEL = '初始化冰川空间';

function clampProgress(value: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(0, value));
}

function easeOutCubic(t: number): number {
  const inv = 1 - Math.min(1, Math.max(0, t));
  return 1 - inv * inv * inv;
}

/** 格式化百分比读数（00% ~ 99% 两位补零，100% 完整三位） */
export function formatPreloaderPercent(progress: number): string {
  const rounded = Math.round(clampProgress(progress, 100));
  return rounded >= 100 ? '100%' : `${String(rounded).padStart(2, '0')}%`;
}

/** 根据当前阶段与就绪状态解析展示文案 */
export function resolvePreloaderLabel(
  phase: PreloaderPhase,
  ready: boolean,
  stageLabel?: string,
): string {
  if (ready || phase === 'completing' || phase === 'revealing' || phase === 'done') {
    return '场景就绪';
  }
  return stageLabel && stageLabel.trim().length > 0 ? stageLabel : DEFAULT_STAGE_LABEL;
}

export default function IglooPreloader({
  targetProgress,
  ready,
  stageLabel = DEFAULT_STAGE_LABEL,
  onRevealed,
}: IglooPreloaderProps) {
  // SSR 首帧恒为可见 loading 态与 00%，严禁在 render 阶段读取浏览器全局 API（零水合报错）
  const [phase, setPhase] = useState<PreloaderPhase>('loading');
  const [displayProgress, setDisplayProgress] = useState<number>(0);
  const [reducedMotion, setReducedMotion] = useState<boolean>(false);

  const phaseRef = useRef<PreloaderPhase>('loading');
  const displayProgressRef = useRef<number>(0);
  const targetProgressRef = useRef<number>(clampProgress(targetProgress, 100));
  targetProgressRef.current = clampProgress(targetProgress, 100);
  const reducedMotionRef = useRef<boolean>(false);
  reducedMotionRef.current = reducedMotion;
  const onRevealedRef = useRef(onRevealed);
  onRevealedRef.current = onRevealed;
  const revealedNotifiedRef = useRef<boolean>(false);

  /** 单向状态机跃迁保护，禁止回退或重复迁移 */
  const transitionPhase = useCallback((next: PreloaderPhase) => {
    if (PHASE_ORDER[next] <= PHASE_ORDER[phaseRef.current]) return;
    phaseRef.current = next;
    setPhase(next);
  }, []);

  /** 幂等通知舞台放行交互与自动演示 */
  const notifyRevealed = useCallback(() => {
    if (revealedNotifiedRef.current) return;
    revealedNotifiedRef.current = true;
    onRevealedRef.current?.();
  }, []);

  const commitDisplayProgress = useCallback((nextValue: number, force = false) => {
    const clamped = clampProgress(nextValue, 100);
    const monotonic = Math.max(displayProgressRef.current, clamped);
    const prev = displayProgressRef.current;
    displayProgressRef.current = monotonic;
    if (force || Math.abs(monotonic - prev) >= 0.25 || monotonic >= 100) {
      setDisplayProgress(monotonic);
    }
  }, []);

  // 仅在客户端 effect 中读取 prefers-reduced-motion（确保 SSR 与首次水合完全一致）
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => {
      reducedMotionRef.current = mq.matches;
      setReducedMotion(mq.matches);
    };
    sync();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', sync);
      return () => mq.removeEventListener('change', sync);
    }
    mq.addListener(sync);
    return () => mq.removeListener(sync);
  }, []);

  // 阶段 1a：减动效模式下同步离散真实进度（无需 rAF 补间，同样严格封顶 92%）
  useEffect(() => {
    if (phase !== 'loading' || ready || !reducedMotion) return;
    const capped = clampProgress(targetProgress, PRELOADER_LOADING_CAP);
    if (capped > displayProgressRef.current) {
      commitDisplayProgress(capped, true);
    }
  }, [phase, ready, reducedMotion, targetProgress, commitDisplayProgress]);

  // 阶段 1b：loading — 持续 rAF 平滑插值追赶 targetProgressRef 并带轻微渐近蠕动，ready=false 前严格封顶 92%
  useEffect(() => {
    if (phase !== 'loading') return;

    // 收到 ready 信号后立即流转（减动效或后台标签页走快速通道直达 done）
    if (ready) {
      if (reducedMotion || document.visibilityState === 'hidden') {
        commitDisplayProgress(100, true);
        notifyRevealed();
        transitionPhase('done');
      } else {
        transitionPhase('completing');
      }
      return;
    }

    if (reducedMotion) return;

    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      if (phaseRef.current !== 'loading') return;

      const dt = Math.min(Math.max((now - lastTime) / 1000, 0), 0.05);
      lastTime = now;

      const cur = displayProgressRef.current;
      const extTarget = clampProgress(targetProgressRef.current, PRELOADER_LOADING_CAP);
      let next = cur;

      if (extTarget > cur + 0.05) {
        // 真实里程碑超前时平滑追赶
        const factor = 1 - Math.exp(-8.5 * dt);
        next = cur + (extTarget - cur) * factor;
      } else if (cur < PRELOADER_LOADING_CAP) {
        // 等待耗时阶段时的轻微渐近蠕动，避免进度条静止假死，且严格不突破 92%
        const creepCeiling = Math.min(PRELOADER_LOADING_CAP, Math.max(extTarget + 14, 28));
        if (cur < creepCeiling) {
          const remaining = creepCeiling - cur;
          next = cur + Math.max(remaining * 0.45, 0.8) * dt;
        } else {
          const remainingToCap = PRELOADER_LOADING_CAP - cur;
          next = cur + remainingToCap * 0.12 * dt;
        }
      }

      commitDisplayProgress(Math.min(PRELOADER_LOADING_CAP, next));
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [phase, ready, reducedMotion, commitDisplayProgress, notifyRevealed, transitionPhase]);

  // 阶段 2：completing — 260ms 平滑推至 100% + 90ms 完整收束停顿 + 500ms 防后台 tab rAF 节流硬兜底
  useEffect(() => {
    if (phase !== 'completing') return;

    if (reducedMotion || document.visibilityState === 'hidden') {
      commitDisplayProgress(100, true);
      notifyRevealed();
      transitionPhase('done');
      return;
    }

    const startValue = Math.min(displayProgressRef.current, 99);
    const startTime = performance.now();
    let rafId = 0;
    let holdTimer = 0;
    let hardTimer = 0;

    const finishCompleting = () => {
      if (phaseRef.current !== 'completing') return;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (holdTimer) {
        window.clearTimeout(holdTimer);
        holdTimer = 0;
      }
      if (hardTimer) {
        window.clearTimeout(hardTimer);
        hardTimer = 0;
      }
      commitDisplayProgress(100, true);
      if (document.visibilityState === 'hidden' || reducedMotionRef.current) {
        notifyRevealed();
        transitionPhase('done');
      } else {
        transitionPhase('revealing');
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        finishCompleting();
      }
    };

    // 最长 500ms 硬超时保护，杜绝后台 tab 或低帧率设备 rAF 暂停卡死
    hardTimer = window.setTimeout(finishCompleting, COMPLETING_HARD_TIMEOUT_MS);
    document.addEventListener('visibilitychange', onVisibilityChange);

    const step = (now: number) => {
      if (phaseRef.current !== 'completing') return;
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / COMPLETING_DURATION_MS);
      const value = startValue + (100 - startValue) * easeOutCubic(t);
      commitDisplayProgress(value, t >= 1);

      if (t < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        rafId = 0;
        holdTimer = window.setTimeout(finishCompleting, HOLD_AT_100_MS);
      }
    };

    rafId = window.requestAnimationFrame(step);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (holdTimer) window.clearTimeout(holdTimer);
      if (hardTimer) window.clearTimeout(hardTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [phase, reducedMotion, commitDisplayProgress, notifyRevealed, transitionPhase]);

  // 阶段 3：revealing — 立即放行舞台交互，使用确定性 540ms 定时器卸载（绝不依赖 onTransitionEnd）
  useEffect(() => {
    if (phase !== 'revealing') return;

    notifyRevealed();

    if (reducedMotion || document.visibilityState === 'hidden') {
      transitionPhase('done');
      return;
    }

    const unmountTimer = window.setTimeout(() => {
      transitionPhase('done');
    }, REVEAL_UNMOUNT_DELAY_MS);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        window.clearTimeout(unmountTimer);
        transitionPhase('done');
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearTimeout(unmountTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [phase, reducedMotion, notifyRevealed, transitionPhase]);

  if (phase === 'done') {
    return null;
  }

  const isRevealing = phase === 'revealing';
  const clampedProgress = clampProgress(displayProgress, 100);
  const roundedProgress = Math.round(clampedProgress);
  const percentText = formatPreloaderPercent(clampedProgress);
  const statusText = resolvePreloaderLabel(phase, ready, stageLabel);
  // 徽标外圈细弧进度反馈（半径 52，固定两位小数保证 SSR 与各浏览器引擎水合字符完全一致）
  const ringCircumference = 326.73;
  const ringOffset = Number((ringCircumference * (1 - clampedProgress / 100)).toFixed(2));

  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={roundedProgress}
      aria-label="正在加载 3D 空间场景"
      aria-hidden={isRevealing ? true : undefined}
      data-preloader-phase={phase}
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center touch-none overscroll-contain bg-[#A0A5B1] transition-opacity duration-500 ease-out select-none"
      style={{
        opacity: isRevealing ? 0 : 1,
        pointerEvents: isRevealing ? 'none' : 'auto',
      }}
    >
      {/* 冰川雾气晕影与建筑点阵网格 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 62% 52% at 50% 46%, rgba(232, 238, 248, 0.3) 0%, rgba(160, 165, 177, 0) 72%)',
        }}
      />
      <div aria-hidden="true" className="igloo-dot-grid pointer-events-none absolute inset-0 opacity-25" />

      {/* 中央几何 "M" 准星徽标与真进度面板 */}
      <div
        className="relative flex flex-col items-center gap-6 px-6 transition-transform duration-500 ease-out"
        style={{
          transform: isRevealing ? 'scale(0.96)' : 'scale(1)',
        }}
      >
        <div className="relative h-24 w-24">
          <svg
            aria-hidden="true"
            viewBox="0 0 120 120"
            className="h-full w-full"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            {/* 外圈建筑虚线准星环 */}
            <circle
              cx="60"
              cy="60"
              r="52"
              stroke="rgba(255, 255, 255, 0.24)"
              strokeWidth="0.9"
              strokeDasharray="24 6"
            />
            {/* 与真实进度联动的发光实线弧 */}
            <circle
              cx="60"
              cy="60"
              r="52"
              stroke="rgba(255, 255, 255, 0.88)"
              strokeWidth="1.25"
              strokeLinecap="round"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringOffset}
              transform="rotate(-90 60 60)"
            />
            {/* 内圈晶体八边形 */}
            <polygon
              points="44,18 76,18 102,44 102,76 76,102 44,102 18,76 18,44"
              stroke="rgba(255, 255, 255, 0.22)"
              strokeWidth="0.8"
            />
            {/* 四向准星刻线 */}
            <line x1="60" y1="2" x2="60" y2="12" stroke="rgba(255,255,255,0.65)" strokeWidth="1" />
            <line x1="60" y1="108" x2="60" y2="118" stroke="rgba(255,255,255,0.65)" strokeWidth="1" />
            <line x1="2" y1="60" x2="12" y2="60" stroke="rgba(255,255,255,0.65)" strokeWidth="1" />
            <line x1="108" y1="60" x2="118" y2="60" stroke="rgba(255,255,255,0.65)" strokeWidth="1" />

            {/* 几何 "M" 徽标 */}
            <path
              d="M36 78 V42 L60 64 L84 42 V78"
              stroke="#FFFFFF"
              strokeWidth="2.4"
              strokeLinecap="square"
              strokeLinejoin="miter"
            />
            {/* 冰川双峰内嵌呼应线 */}
            <path
              d="M46 78 L60 66 L74 78"
              stroke="rgba(222, 238, 255, 0.76)"
              strokeWidth="1.2"
              strokeLinecap="square"
              strokeLinejoin="miter"
            />
          </svg>
        </div>

        {/* 清晰进度条 + 百分比读数 + 当前阶段提示 */}
        <div className="flex w-56 flex-col items-center gap-3 sm:w-64">
          <div className="flex w-full items-baseline justify-between gap-3 font-mono text-[11px] tracking-[0.14em] text-white/85">
            <span className="truncate font-sans text-[12px] font-medium tracking-[0.04em] text-white/90">
              {statusText}
            </span>
            <span className="shrink-0 text-[12.5px] font-semibold text-white tabular-nums">
              {percentText}
            </span>
          </div>

          <div className="relative h-[2px] w-full overflow-hidden rounded-full bg-white/25">
            <div
              className="h-full w-full origin-left bg-white shadow-[0_0_12px_rgba(255,255,255,0.85)]"
              style={{
                transform: `scaleX(${clampedProgress / 100})`,
              }}
            />
          </div>

          <span className="font-mono text-[10px] tracking-[0.26em] text-white/70 uppercase">
            MINI-HBUT // SPATIAL
          </span>
        </div>
      </div>
    </div>
  );
}
