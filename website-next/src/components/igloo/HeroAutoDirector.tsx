'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { Pause, Play, RotateCcw } from 'lucide-react';
import type { LivePhoneIframeControl, ViewportPreset } from '@/components/igloo/LivePhoneViewport';
import type { LiveAppViewId } from '@/lib/liveApp';

export type HeroAutoDirectorMode =
  | 'boot-wait'
  | 'playing'
  | 'user-idle-wait'
  | 'manual-paused'
  | 'suspended';

export type HeroAutoStep = {
  index: number;
  code: string;
  view: LiveAppViewId;
  title: string;
  shortTitle: string;
  narration: string;
  scrollY?: number;
  scrollReturnTop?: boolean;
  dwellMs: number;
};

export const HERO_DEMO_STEPS: readonly HeroAutoStep[] = [
  {
    index: 1,
    code: '01',
    view: 'home',
    title: '首页仪表盘',
    shortTitle: '首页',
    narration: '首页仪表盘 · 今日课表与高频入口一屏直达',
    scrollY: 140,
    scrollReturnTop: true,
    dwellMs: 650,
  },
  {
    index: 2,
    code: '02',
    view: 'schedule',
    title: '周视图课表',
    shortTitle: '课表',
    narration: '周视图课表 · 满格课程配色，离线秒开',
    dwellMs: 2600,
  },
  {
    index: 3,
    code: '03',
    view: 'grades',
    title: '成绩与绩点',
    shortTitle: '成绩',
    narration: '成绩与绩点 · 多学期明细与自动算绩点',
    scrollY: 260,
    dwellMs: 1700,
  },
  {
    index: 4,
    code: '04',
    view: 'exams',
    title: '考试安排',
    shortTitle: '考试',
    narration: '考试安排 · 考场、时间与座位号倒计时',
    dwellMs: 2400,
  },
  {
    index: 5,
    code: '05',
    view: 'electricity',
    title: '宿舍电费',
    shortTitle: '电费',
    narration: '宿舍电费 · 照明/空调双计费与 7 日趋势',
    scrollY: 280,
    dwellMs: 1800,
  },
  {
    index: 6,
    code: '06',
    view: 'classroom',
    title: '空教室速查',
    shortTitle: '空教室',
    narration: '空教室速查 · 按楼栋节次定位空闲自习室',
    dwellMs: 2400,
  },
  {
    index: 7,
    code: '07',
    view: 'campus_code',
    title: '校园码',
    shortTitle: '校园码',
    narration: '校园码 · 一码通亮码与余额随时查看',
    dwellMs: 2300,
  },
  {
    index: 8,
    code: '08',
    view: 'ranking',
    title: '学业与排名',
    shortTitle: '排名',
    narration: '学业与排名 · 班级/专业/学院多维对比',
    dwellMs: 2500,
  },
] as const;

export type HeroAutoDirectorProps = {
  activeView: LiveAppViewId;
  activeStage: number;
  inspectorOpen: boolean;
  iframeReady: boolean;
  viewportMode: ViewportPreset;
  /** Monotonically incremented whenever user interacts inside the same-origin Vue iframe */
  iframeActivityNonce: number;
  /** Imperative handle for smooth-scrolling inside Vue .app-shell & measuring phone shell rect */
  iframeControlRef: RefObject<LivePhoneIframeControl | null>;
  /** Switch real Vue 3 view; source distinguishes automated steps from direct user clicks */
  onSelectView: (view: LiveAppViewId, source: 'auto' | 'user') => void;
  /** Positioning classes applied to the inline frosted Director Bar */
  className?: string;
  /** 首屏加载遮罩是否已揭幕；未揭幕前暂缓 boot-wait 倒计时并屏蔽遮罩期误触接管 */
  stageRevealed?: boolean;
};

type Point = { x: number; y: number };

type RippleEvent = {
  id: number;
  x: number;
  y: number;
  kind: 'click' | 'touch' | 'scroll';
};

const IDLE_RESUME_MS = 12_000;
const BOOT_DELAY_MS = 1_300;
const POINTER_MOVE_THRESHOLD_PX = 14;

const DIRECTOR_KEYFRAMES_CSS = `
@keyframes heroDirectorRipple {
  0% {
    transform: translate(-50%, -50%) scale(0.24);
    opacity: 0.95;
  }
  100% {
    transform: translate(-50%, -50%) scale(1.18);
    opacity: 0;
  }
}
@keyframes heroDirectorFocusRing {
  0% {
    transform: translate(-50%, -50%) scale(0.6);
    opacity: 0.92;
  }
  100% {
    transform: translate(-50%, -50%) scale(1.55);
    opacity: 0;
  }
}
@keyframes heroDirectorHandFloat {
  0%, 100% {
    transform: translateY(0px);
  }
  50% {
    transform: translateY(-3px);
  }
}
`;

function detectTouchPointerStyle(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 1024;
}

function getElementCenter(el: HTMLElement): Point {
  const rect = el.getBoundingClientRect();
  return {
    x: rect.left + rect.width * 0.5,
    y: rect.top + rect.height * 0.5,
  };
}

function isRectVisibleInViewport(rect: DOMRect, margin = 36): boolean {
  if (typeof window === 'undefined') return false;
  return (
    rect.width > 4 &&
    rect.height > 4 &&
    rect.left >= 0 &&
    rect.right <= window.innerWidth &&
    rect.top >= margin &&
    rect.bottom <= window.innerHeight - margin
  );
}

function measureStepTarget(
  view: LiveAppViewId,
  isTouchStyle: boolean,
  viewportMode: ViewportPreset,
): Point | null {
  if (typeof document === 'undefined') return null;

  if (!isTouchStyle && viewportMode === 'phone') {
    const desktopNode = document.querySelector<HTMLElement>(`[data-hero-node="${view}"]`);
    if (desktopNode) {
      const pill = desktopNode.querySelector<HTMLElement>('[data-hero-node-pill="true"]') ?? desktopNode;
      const rect = pill.getBoundingClientRect();
      if (isRectVisibleInViewport(rect, 16)) {
        return getElementCenter(pill);
      }
    }
  }

  if (isTouchStyle) {
    const mobileNode = document.querySelector<HTMLElement>(`[data-hero-mobile-node="${view}"]`);
    if (mobileNode) {
      const rect = mobileNode.getBoundingClientRect();
      if (isRectVisibleInViewport(rect, 54)) {
        return getElementCenter(mobileNode);
      }
    }
  }

  // Fallback for wide tablet mode (rails hidden) or off-fold mobile nodes: target the visible step dot in Director Bar
  const stepDots = document.querySelectorAll<HTMLElement>(`[data-hero-step-dot="${view}"]`);
  for (let i = 0; i < stepDots.length; i += 1) {
    const dot = stepDots[i];
    const rect = dot.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return getElementCenter(dot);
    }
  }

  return null;
}

function computeSpawnPoint(target: Point, shellRect: DOMRect | null): Point {
  if (shellRect && shellRect.width > 80 && shellRect.height > 120) {
    return {
      x: shellRect.left + shellRect.width * 0.5,
      y: shellRect.top + shellRect.height * 0.42,
    };
  }
  return {
    x: target.x + (target.x < (typeof window !== 'undefined' ? window.innerWidth * 0.5 : 640) ? 72 : -72),
    y: target.y + 44,
  };
}

export default function HeroAutoDirector({
  activeView,
  activeStage,
  inspectorOpen,
  iframeReady,
  viewportMode,
  iframeActivityNonce,
  iframeControlRef,
  onSelectView,
  className,
  stageRevealed = true,
}: HeroAutoDirectorProps) {
  const [mode, setMode] = useState<HeroAutoDirectorMode>('boot-wait');
  const [stepIndex, setStepIndex] = useState<number>(0);
  const [idleCountdownSec, setIdleCountdownSec] = useState<number>(12);
  const [replayNonce, setReplayNonce] = useState<number>(0);
  const [iframeEverReady, setIframeEverReady] = useState<boolean>(false);
  const [tabVisible, setTabVisible] = useState<boolean>(true);
  const [portalReady, setPortalReady] = useState<boolean>(false);
  const [isTouchStyle, setIsTouchStyle] = useState<boolean>(false);

  // Virtual cursor visual state
  const [cursorVisible, setCursorVisible] = useState<boolean>(false);
  const [cursorPos, setCursorPos] = useState<Point>({ x: -120, y: -120 });
  const [cursorDurationMs, setCursorDurationMs] = useState<number>(620);
  const [cursorPressing, setCursorPressing] = useState<boolean>(false);
  const [ripples, setRipples] = useState<RippleEvent[]>([]);

  // Synchronized live refs (prevent stale closures inside async choreography & passive listeners)
  const modeRef = useRef<HeroAutoDirectorMode>(mode);
  modeRef.current = mode;
  const stepIndexRef = useRef<number>(stepIndex);
  stepIndexRef.current = stepIndex;
  const activeViewRef = useRef<LiveAppViewId>(activeView);
  activeViewRef.current = activeView;
  const iframeReadyRef = useRef<boolean>(iframeReady);
  iframeReadyRef.current = iframeReady;
  const viewportModeRef = useRef<ViewportPreset>(viewportMode);
  viewportModeRef.current = viewportMode;
  const onSelectViewRef = useRef(onSelectView);
  onSelectViewRef.current = onSelectView;
  const isTouchRef = useRef<boolean>(isTouchStyle);
  isTouchRef.current = isTouchStyle;
  const cursorVisibleRef = useRef<boolean>(cursorVisible);
  cursorVisibleRef.current = cursorVisible;

  const suspended = activeStage !== 0 || inspectorOpen;
  const suspendedRef = useRef<boolean>(suspended);
  suspendedRef.current = suspended;
  const stageRevealedRef = useRef<boolean>(stageRevealed);
  stageRevealedRef.current = stageRevealed;
  const prevSuspendedRef = useRef<boolean>(suspended);
  const modeBeforeSuspendRef = useRef<HeroAutoDirectorMode>('boot-wait');

  const idleDeadlineRef = useRef<number>(0);
  const pointerAnchorRef = useRef<{ x: number; y: number; initialized: boolean }>({
    x: 0,
    y: 0,
    initialized: false,
  });
  const prevIframeActivityRef = useRef<number>(iframeActivityNonce);
  const runTokenRef = useRef<number>(0);
  const pendingSleepCleanupsRef = useRef<Set<() => void>>(new Set());
  const rippleSeqRef = useRef<number>(1);
  const rippleTimersRef = useRef<Set<number>>(new Set());

  const clearStepTimers = useCallback(() => {
    runTokenRef.current += 1;
    const cleanups = Array.from(pendingSleepCleanupsRef.current);
    pendingSleepCleanupsRef.current.clear();
    for (let i = 0; i < cleanups.length; i += 1) {
      cleanups[i]();
    }
  }, []);

  const sleep = useCallback((ms: number, token: number): Promise<boolean> => {
    if (token !== runTokenRef.current) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        pendingSleepCleanupsRef.current.delete(cancel);
        resolve(ok);
      };
      const timerId = window.setTimeout(() => {
        finish(token === runTokenRef.current);
      }, ms);
      const cancel = () => {
        window.clearTimeout(timerId);
        finish(false);
      };
      pendingSleepCleanupsRef.current.add(cancel);
    });
  }, []);

  const spawnRipple = useCallback((x: number, y: number, kind: RippleEvent['kind']) => {
    const id = rippleSeqRef.current;
    rippleSeqRef.current += 1;
    setRipples((prev) => [...prev.slice(-3), { id, x, y, kind }]);
    const timerId = window.setTimeout(() => {
      rippleTimersRef.current.delete(timerId);
      setRipples((prev) => prev.filter((item) => item.id !== id));
    }, 680);
    rippleTimersRef.current.add(timerId);
  }, []);

  /* ---------- 1. Client Hydration, Pointer Style Detection & Reduced Motion Respect ---------- */
  useEffect(() => {
    setPortalReady(true);
    const syncPointerStyle = () => {
      const next = detectTouchPointerStyle();
      isTouchRef.current = next;
      setIsTouchStyle(next);
    };
    syncPointerStyle();

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setMode('manual-paused');
    }

    const coarseMq = window.matchMedia('(pointer: coarse)');
    const onVisibility = () => {
      setTabVisible(document.visibilityState === 'visible');
    };
    onVisibility();

    window.addEventListener('resize', syncPointerStyle, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    if (typeof coarseMq.addEventListener === 'function') {
      coarseMq.addEventListener('change', syncPointerStyle);
    }

    return () => {
      window.removeEventListener('resize', syncPointerStyle);
      document.removeEventListener('visibilitychange', onVisibility);
      if (typeof coarseMq.removeEventListener === 'function') {
        coarseMq.removeEventListener('change', syncPointerStyle);
      }
      clearStepTimers();
      for (const timerId of rippleTimersRef.current) {
        window.clearTimeout(timerId);
      }
      rippleTimersRef.current.clear();
    };
  }, [clearStepTimers]);

  /* ---------- 2. Latch First Ready State (Immune to Mobile / HMR Route Reload Flicker) ---------- */
  useEffect(() => {
    if (iframeReady && !iframeEverReady) {
      setIframeEverReady(true);
    }
  }, [iframeReady, iframeEverReady]);

  /* ---------- 3. Instant User Takeover -> Hide Virtual Pointer & Start 12s Idle Countdown ---------- */
  const registerUserActivity = useCallback(() => {
    if (!stageRevealedRef.current) return;
    if (suspendedRef.current) return;
    if (modeRef.current === 'manual-paused') return;

    clearStepTimers();
    setCursorVisible(false);
    setCursorPressing(false);

    idleDeadlineRef.current = Date.now() + IDLE_RESUME_MS;
    setIdleCountdownSec(12);
    if (modeRef.current !== 'user-idle-wait') {
      setMode('user-idle-wait');
    }
  }, [clearStepTimers]);

  // Listen to same-origin Vue iframe user activity signals
  useEffect(() => {
    if (iframeActivityNonce === prevIframeActivityRef.current) return;
    prevIframeActivityRef.current = iframeActivityNonce;
    registerUserActivity();
  }, [iframeActivityNonce, registerUserActivity]);

  // Global passive activity detection (with >14px movement guard against desk vibration)
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!e.isTrusted || suspendedRef.current) return;
      const anchor = pointerAnchorRef.current;
      if (!anchor.initialized) {
        anchor.x = e.clientX;
        anchor.y = e.clientY;
        anchor.initialized = true;
        return;
      }
      if (Math.hypot(e.clientX - anchor.x, e.clientY - anchor.y) > POINTER_MOVE_THRESHOLD_PX) {
        anchor.x = e.clientX;
        anchor.y = e.clientY;
        registerUserActivity();
      }
    };

    const onPointerOrTouchDown = (e: Event) => {
      if (!e.isTrusted || suspendedRef.current) return;
      if (e.target instanceof Element && e.target.closest('[data-hero-director-bar="true"]')) {
        return;
      }
      registerUserActivity();
    };

    const onWheelOrKey = (e: Event) => {
      if (!e.isTrusted || suspendedRef.current) return;
      registerUserActivity();
    };

    const onWindowScroll = () => {
      if (suspendedRef.current) return;
      if (window.scrollY > 18) {
        registerUserActivity();
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerOrTouchDown, { passive: true });
    window.addEventListener('touchstart', onPointerOrTouchDown, { passive: true });
    window.addEventListener('wheel', onWheelOrKey, { passive: true, capture: true });
    window.addEventListener('keydown', onWheelOrKey, { passive: true });
    window.addEventListener('scroll', onWindowScroll, { passive: true });

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerOrTouchDown);
      window.removeEventListener('touchstart', onPointerOrTouchDown);
      window.removeEventListener('wheel', onWheelOrKey, { capture: true });
      window.removeEventListener('keydown', onWheelOrKey);
      window.removeEventListener('scroll', onWindowScroll);
    };
  }, [registerUserActivity]);

  /* ---------- 4. Suspend Smoothly When Scrolled Out of Hero or Inspector Opens ---------- */
  useEffect(() => {
    if (prevSuspendedRef.current === suspended) return;
    prevSuspendedRef.current = suspended;

    if (suspended) {
      if (modeRef.current !== 'suspended') {
        modeBeforeSuspendRef.current = modeRef.current;
      }
      clearStepTimers();
      setCursorVisible(false);
      setCursorPressing(false);
      setMode('suspended');
      return;
    }

    // Returning to Hero (activeStage === 0 && !inspectorOpen)
    if (modeBeforeSuspendRef.current === 'manual-paused') {
      setMode('manual-paused');
      return;
    }
    idleDeadlineRef.current = Date.now() + IDLE_RESUME_MS;
    setIdleCountdownSec(12);
    pointerAnchorRef.current.initialized = false;
    setMode('user-idle-wait');
  }, [suspended, clearStepTimers]);

  /* ---------- 5. Initial 1.3s Boot Timer After Stage Revealed & Real Vue Iframe Are Ready ---------- */
  useEffect(() => {
    if (stageRevealed) {
      pointerAnchorRef.current.initialized = false;
    }
  }, [stageRevealed]);

  useEffect(() => {
    if (mode !== 'boot-wait' || !stageRevealed || suspended || !tabVisible || !iframeEverReady) return;

    const bootId = window.setTimeout(() => {
      if (modeRef.current !== 'boot-wait' || !stageRevealedRef.current || suspendedRef.current) return;
      pointerAnchorRef.current.initialized = false;
      setStepIndex(0);
      setMode('playing');
    }, BOOT_DELAY_MS);

    return () => {
      window.clearTimeout(bootId);
    };
  }, [mode, stageRevealed, suspended, tabVisible, iframeEverReady]);

  /* ---------- 6. Smart 12-Second Inactivity Auto-Resume Countdown ---------- */
  useEffect(() => {
    if (mode !== 'user-idle-wait' || !stageRevealed || suspended || !tabVisible || !iframeEverReady) return;

    if (idleDeadlineRef.current <= Date.now()) {
      idleDeadlineRef.current = Date.now() + IDLE_RESUME_MS;
    }

    const tick = () => {
      const remainingMs = idleDeadlineRef.current - Date.now();
      if (remainingMs <= 0) {
        const currentIdx = HERO_DEMO_STEPS.findIndex((s) => s.view === activeViewRef.current);
        const nextIdx =
          currentIdx >= 0
            ? (currentIdx + 1) % HERO_DEMO_STEPS.length
            : (stepIndexRef.current + 1) % HERO_DEMO_STEPS.length;
        pointerAnchorRef.current.initialized = false;
        stepIndexRef.current = nextIdx;
        setStepIndex(nextIdx);
        setIdleCountdownSec(0);
        setMode('playing');
        return;
      }
      const nextSec = Math.min(12, Math.max(1, Math.ceil(remainingMs / 1000)));
      setIdleCountdownSec((prev) => (prev === nextSec ? prev : nextSec));
    };

    tick();
    const intervalId = window.setInterval(tick, 250);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [mode, stageRevealed, suspended, tabVisible, iframeEverReady]);

  /* ---------- 7. Automated 8-Step Nous Choreography Loop ---------- */
  useEffect(() => {
    if (mode !== 'playing' || !stageRevealed || suspended || !tabVisible || !iframeEverReady) {
      clearStepTimers();
      setCursorVisible(false);
      setCursorPressing(false);
      return;
    }

    clearStepTimers();
    const token = runTokenRef.current;

    const runLoop = async () => {
      let idx = stepIndexRef.current % HERO_DEMO_STEPS.length;

      while (token === runTokenRef.current) {
        const step = HERO_DEMO_STEPS[idx];
        setStepIndex(idx);

        const targetPt = measureStepTarget(step.view, isTouchRef.current, viewportModeRef.current);
        if (!targetPt) {
          if (!(await sleep(480, token))) return;
          continue;
        }

        // First frame fade-in from a natural nearby spawn point before gliding
        if (!cursorVisibleRef.current) {
          const shellRect =
            iframeControlRef.current?.getShellRect() ??
            document.querySelector<HTMLElement>('[data-hero-phone-stage="true"]')?.getBoundingClientRect() ??
            null;
          const spawnPt = computeSpawnPoint(targetPt, shellRect);
          setCursorDurationMs(0);
          setCursorPos(spawnPt);
          setCursorVisible(true);
          if (!(await sleep(52, token))) return;
        }

        // Smooth glide to module node (620ms Nous easing)
        setCursorDurationMs(620);
        setCursorPos(targetPt);
        if (!(await sleep(660, token))) return;

        // Press down + ripple + switch real Vue 3 view
        setCursorPressing(true);
        spawnRipple(targetPt.x, targetPt.y, isTouchRef.current ? 'touch' : 'click');
        onSelectViewRef.current(step.view, 'auto');
        if (!(await sleep(190, token))) return;
        setCursorPressing(false);

        // Optional in-phone interactive scroll choreography (home peek / grades list / electricity 7-day chart)
        if (step.scrollY && step.scrollY > 0) {
          // Wait for route paint (and wait briefly if mobile/HMR iframe is reloading)
          if (!(await sleep(640, token))) return;
          let waitTries = 0;
          while (!iframeReadyRef.current && waitTries < 14) {
            if (!(await sleep(90, token))) return;
            waitTries += 1;
          }

          const shellRect =
            iframeControlRef.current?.getShellRect() ??
            document.querySelector<HTMLElement>('[data-hero-phone-stage="true"]')?.getBoundingClientRect() ??
            null;

          if (shellRect && shellRect.width > 120 && shellRect.height > 200) {
            const touch = isTouchRef.current;
            const startX = shellRect.left + shellRect.width * (touch ? 0.56 : 0.54);
            const startY = shellRect.top + shellRect.height * (touch ? 0.67 : 0.52);

            // Glide smoothly into phone screen
            setCursorDurationMs(580);
            setCursorPos({ x: startX, y: startY });
            if (!(await sleep(620, token))) return;

            if (touch) {
              // Natural upward finger swipe gesture on mobile / iPad
              setCursorPressing(true);
              spawnRipple(startX, startY, 'touch');
              if (!(await sleep(110, token))) return;
              iframeControlRef.current?.scrollTo(step.scrollY);
              setCursorDurationMs(760);
              setCursorPos({ x: startX - 6, y: shellRect.top + shellRect.height * 0.43 });
              if (!(await sleep(790, token))) return;
              setCursorPressing(false);
            } else {
              // Subtle wheel-scroll cue on desktop
              spawnRipple(startX, startY, 'scroll');
              iframeControlRef.current?.scrollTo(step.scrollY);
              setCursorDurationMs(740);
              setCursorPos({ x: startX, y: startY + 34 });
              if (!(await sleep(770, token))) return;
            }

            if (step.scrollReturnTop) {
              if (!(await sleep(820, token))) return;
              iframeControlRef.current?.scrollTo(0);
              if (touch) {
                setCursorPressing(true);
                setCursorDurationMs(660);
                setCursorPos({ x: startX, y: startY });
                if (!(await sleep(690, token))) return;
                setCursorPressing(false);
              } else {
                setCursorDurationMs(640);
                setCursorPos({ x: startX, y: startY });
                if (!(await sleep(670, token))) return;
              }
            }
          }

          if (!(await sleep(step.dwellMs, token))) return;
        } else {
          if (!(await sleep(step.dwellMs, token))) return;
        }

        idx = (idx + 1) % HERO_DEMO_STEPS.length;
      }
    };

    void runLoop();

    return () => {
      clearStepTimers();
    };
  }, [mode, stageRevealed, suspended, tabVisible, iframeEverReady, replayNonce, clearStepTimers, sleep, spawnRipple, iframeControlRef]);

  /* ---------- Director Bar Controls ---------- */
  const handleTogglePlayPause = useCallback(() => {
    if (modeRef.current === 'playing' || modeRef.current === 'boot-wait') {
      clearStepTimers();
      setCursorVisible(false);
      setCursorPressing(false);
      setMode('manual-paused');
      return;
    }

    const currentIdx = HERO_DEMO_STEPS.findIndex((s) => s.view === activeViewRef.current);
    const resumeIdx =
      modeRef.current === 'user-idle-wait' && currentIdx >= 0
        ? (currentIdx + 1) % HERO_DEMO_STEPS.length
        : currentIdx >= 0
          ? currentIdx
          : stepIndexRef.current;

    pointerAnchorRef.current.initialized = false;
    stepIndexRef.current = resumeIdx;
    setStepIndex(resumeIdx);
    setMode('playing');
  }, [clearStepTimers]);

  const handleReplay = useCallback(() => {
    clearStepTimers();
    pointerAnchorRef.current.initialized = false;
    setCursorVisible(false);
    setCursorPressing(false);
    stepIndexRef.current = 0;
    setStepIndex(0);
    setReplayNonce((n) => n + 1);
    setMode('playing');
  }, [clearStepTimers]);

  const handleJumpStep = useCallback(
    (step: HeroAutoStep) => {
      clearStepTimers();
      setCursorVisible(false);
      setCursorPressing(false);
      stepIndexRef.current = step.index - 1;
      setStepIndex(step.index - 1);
      onSelectViewRef.current(step.view, 'user');

      if (modeRef.current !== 'manual-paused') {
        idleDeadlineRef.current = Date.now() + IDLE_RESUME_MS;
        setIdleCountdownSec(12);
        setMode('user-idle-wait');
      }
    },
    [clearStepTimers],
  );

  /* ---------- Synchronized Display Step & Status Telemetry ---------- */
  const matchedViewIdx = HERO_DEMO_STEPS.findIndex((s) => s.view === activeView);
  const displayIdx =
    mode === 'playing'
      ? stepIndex
      : matchedViewIdx >= 0
        ? matchedViewIdx
        : stepIndex;
  const displayStep = HERO_DEMO_STEPS[displayIdx] ?? HERO_DEMO_STEPS[0];

  const isPlayingOrBooting = mode === 'playing' || mode === 'boot-wait';
  const showDotPlaying = mode === 'playing' && iframeEverReady;
  const showDotIdle = mode === 'user-idle-wait';

  const statusDesktopText = !iframeEverReady
    ? '等待客户端就绪'
    : mode === 'playing'
      ? '自动演示中'
      : mode === 'boot-wait'
        ? '即将自动演示'
        : mode === 'user-idle-wait'
          ? `已接管操作 · ${idleCountdownSec}s后自动续播`
          : '已暂停';

  const statusMobileText = !iframeEverReady
    ? '等待客户端'
    : mode === 'playing'
      ? '自动演示中'
      : mode === 'boot-wait'
        ? '即将演示'
        : mode === 'user-idle-wait'
          ? `已接管 · ${idleCountdownSec}s续播`
          : '已暂停';

  /* ---------- Portaled Viewport-Fixed Virtual Pointer & Ripples Overlay (z-[45]) ---------- */
  const pointerOverlay = (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[45] overflow-hidden select-none"
    >
      <style>{DIRECTOR_KEYFRAMES_CSS}</style>

      {/* Expanding Click / Touch Ripples & Subtle Focus Rings */}
      {ripples.map((r) => {
        const isTouchRipple = r.kind === 'touch';
        const isScrollRipple = r.kind === 'scroll';
        return (
          <div key={r.id} className="pointer-events-none fixed top-0 left-0">
            <span
              style={{
                position: 'fixed',
                left: `${r.x}px`,
                top: `${r.y}px`,
                width: isTouchRipple ? '46px' : isScrollRipple ? '36px' : '44px',
                height: isTouchRipple ? '46px' : isScrollRipple ? '36px' : '44px',
                borderRadius: '9999px',
                border: isTouchRipple
                  ? '2px solid rgba(255, 255, 255, 0.85)'
                  : '2px solid rgba(59, 130, 246, 0.78)',
                backgroundColor: isTouchRipple
                  ? 'rgba(255, 255, 255, 0.22)'
                  : 'rgba(59, 130, 246, 0.16)',
                animation: 'heroDirectorRipple 620ms cubic-bezier(0.16, 1, 0.3, 1) forwards',
              }}
            />
            {!isTouchRipple ? (
              <span
                style={{
                  position: 'fixed',
                  left: `${r.x}px`,
                  top: `${r.y}px`,
                  width: '18px',
                  height: '18px',
                  borderRadius: '9999px',
                  border: '1.5px solid rgba(147, 197, 253, 0.88)',
                  boxShadow: '0 0 18px 3px rgba(59, 130, 246, 0.48)',
                  animation: 'heroDirectorFocusRing 520ms ease-out forwards',
                }}
              />
            ) : null}
          </div>
        );
      })}

      {/* Animated Nous Virtual Cursor (Desktop Pointer vs Mobile/iPad Pointing Hand) */}
      <div
        style={{
          transform: `translate3d(${cursorPos.x.toFixed(1)}px, ${cursorPos.y.toFixed(1)}px, 0)`,
          transition:
            cursorDurationMs > 0
              ? `transform ${cursorDurationMs}ms cubic-bezier(0.65, 0, 0.35, 1), opacity 240ms ease`
              : 'opacity 240ms ease',
          opacity: cursorVisible && !suspended ? 1 : 0,
        }}
        className="pointer-events-none fixed top-0 left-0 will-change-transform"
      >
        {isTouchStyle ? (
          <div className="relative">
            {/* 46×46px Frosted White Radial Fingertip Bloom */}
            <span
              style={{
                width: '46px',
                height: '46px',
                background:
                  'radial-gradient(circle, rgba(255,255,255,0.78) 0%, rgba(255,255,255,0.28) 46%, rgba(255,255,255,0) 72%)',
                transform: `translate(-50%, -50%) scale(${cursorPressing ? 1.04 : 0.78})`,
                opacity: cursorPressing ? 0.95 : 0.4,
                transition: 'transform 160ms ease-out, opacity 180ms ease-out',
              }}
              className="pointer-events-none absolute top-0 left-0 rounded-full"
            />
            {/* Illustrated Pointing Hand SVG (Fingertip Anchored Precisely at 0,0) */}
            <div
              style={{
                transform: 'translate(-11px, -3px)',
                animation: cursorPressing ? 'none' : 'heroDirectorHandFloat 2.4s ease-in-out infinite',
              }}
            >
              <svg
                width="34"
                height="40"
                viewBox="0 0 34 40"
                fill="none"
                style={{
                  filter: 'drop-shadow(0 4px 8px rgba(10, 14, 22, 0.42))',
                  transformOrigin: '11px 4px',
                  transform: cursorPressing ? 'rotate(-6deg) scale(0.92)' : 'rotate(0deg) scale(1)',
                  transition: 'transform 150ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              >
                <path
                  d="M11 3.2C9.35 3.2 8.1 4.45 8.1 6.1V19.6L5.6 17.1C4.4 15.9 2.5 16.0 1.6 17.3C0.9 18.3 1.0 19.7 1.9 20.6L8.9 28.9C10.9 31.3 13.7 32.8 16.9 32.8H20.8C26.1 32.8 30.2 28.7 30.2 23.4V16.6C30.2 14.95 28.9 13.65 27.25 13.65C26.25 13.65 25.35 14.1 24.8 14.85C24.5 13.4 23.25 12.35 21.75 12.35C20.7 12.35 19.75 12.85 19.2 13.65C18.85 12.25 17.6 11.2 16.1 11.2C15.2 11.2 14.4 11.55 13.85 12.15V6.1C13.85 4.45 12.65 3.2 11 3.2Z"
                  fill="#ffffff"
                  stroke="#1e293b"
                  strokeWidth="1.75"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                <path
                  d="M14.1 14.2V19.2M19.3 14.8V19.4M24.6 16.0V20.0"
                  stroke="#94a3b8"
                  strokeWidth="1.25"
                  strokeLinecap="round"
                />
              </svg>
            </div>
          </div>
        ) : (
          /* Desktop Crisp Arrow Pointer SVG (Tip Anchored Precisely at 0,0) */
          <div style={{ transform: 'translate(-2px, -2px)' }}>
            <svg
              width="26"
              height="28"
              viewBox="0 0 26 28"
              fill="none"
              style={{
                filter: 'drop-shadow(0 3px 6px rgba(0, 0, 0, 0.34))',
                transformOrigin: '2px 2px',
                transform: cursorPressing ? 'scale(0.82)' : 'scale(1)',
                transition: 'transform 140ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            >
              <path
                d="M2.2 2.2L2.2 22.8L7.9 17.5L12.1 25.4L15.4 23.7L11.2 15.8L18.8 15.8L2.2 2.2Z"
                fill="#0f172a"
                stroke="#ffffff"
                strokeWidth="1.8"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </svg>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Inline Compact Frosted-Glass Director Bar (导演条) */}
      <div
        data-hero-director-bar="true"
        role="region"
        aria-label="首页自动演示控制条"
        aria-hidden={activeStage > 0}
        className={clsx(
          'pointer-events-auto z-30 rounded-2xl border border-white/18 bg-[#14181f]/68 text-white shadow-[0_14px_34px_rgba(10,14,22,0.34)] backdrop-blur-md transition-opacity duration-300 lg:rounded-full',
          activeStage > 0 ? 'pointer-events-none opacity-0' : 'opacity-100',
          className,
        )}
      >
        {/* Desktop & Wide Single-Row Frosted Pill (sm+) */}
        <div className="hidden items-center gap-1.5 px-2.5 py-1.5 sm:flex xl:gap-2 xl:px-3">
          {/* Status Indicator + Live Countdown */}
          <div className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] font-medium whitespace-nowrap tabular-nums">
            <span
              aria-hidden="true"
              className={clsx(
                'size-2 shrink-0 rounded-full transition-colors',
                showDotPlaying
                  ? 'animate-pulse bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                  : showDotIdle
                    ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]'
                    : !iframeEverReady
                      ? 'animate-pulse bg-sky-300 shadow-[0_0_6px_rgba(125,211,252,0.75)]'
                      : 'bg-white/40',
              )}
            />
            <span className="text-white/92 xl:hidden">{statusMobileText}</span>
            <span className="hidden text-white/92 xl:inline">{statusDesktopText}</span>
          </div>

          <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-white/16" />

          {/* Step i/8 Badge + 1-Line Concise Narration */}
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="shrink-0 rounded-full border border-white/15 bg-white/[0.08] px-2 py-0.5 font-mono text-[11px] font-medium text-white/85 tabular-nums">
              步骤 {displayStep.index}/8
            </span>
            <span className="truncate font-sans text-[12px] font-medium text-white/92 xl:hidden">
              {displayStep.title}
            </span>
            <span className="hidden truncate font-sans text-[12px] text-white/90 xl:inline">
              {displayStep.narration}
            </span>
          </div>

          {/* Interactive 1–8 Step Dots */}
          <div
            role="group"
            aria-label="演示步骤快捷跳转"
            className="flex shrink-0 items-center gap-0.5"
          >
            {HERO_DEMO_STEPS.map((step) => {
              const active = step.index === displayStep.index;
              return (
                <button
                  key={step.view}
                  type="button"
                  data-hero-step-dot={step.view}
                  onClick={() => handleJumpStep(step)}
                  aria-pressed={active}
                  aria-label={`步骤 ${step.index}：${step.title}`}
                  title={`${step.code} ${step.title}`}
                  tabIndex={activeStage > 0 ? -1 : undefined}
                  className="group inline-flex min-h-[28px] min-w-[13px] cursor-pointer items-center justify-center rounded-full px-[2px] focus-visible:outline-white xl:min-w-[16px] xl:px-0.5"
                >
                  <span
                    className={clsx(
                      'block h-[6px] rounded-full transition-all duration-300',
                      active
                        ? 'w-3.5 bg-white shadow-[0_0_10px_rgba(255,255,255,0.85)] xl:w-4'
                        : 'w-[6px] bg-white/32 group-hover:bg-white/75',
                    )}
                  />
                </button>
              );
            })}
          </div>

          <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-white/16" />

          {/* Explicit Pause / Resume + Replay Controls */}
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={handleTogglePlayPause}
              aria-label={isPlayingOrBooting ? '暂停自动演示' : '继续自动演示'}
              tabIndex={activeStage > 0 ? -1 : undefined}
              className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded-full border border-white/18 bg-white/[0.08] px-2 py-1 font-mono text-[11.5px] font-medium whitespace-nowrap text-white/92 transition hover:border-white/38 hover:bg-white/18 hover:text-white focus-visible:outline-white xl:px-2.5"
            >
              {isPlayingOrBooting ? (
                <>
                  <Pause size={11.5} aria-hidden="true" />
                  <span>暂停</span>
                </>
              ) : (
                <>
                  <Play size={11.5} aria-hidden="true" />
                  <span>继续</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleReplay}
              aria-label="重播自动演示"
              tabIndex={activeStage > 0 ? -1 : undefined}
              className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded-full border border-white/14 bg-white/[0.05] px-2 py-1 font-mono text-[11.5px] font-medium whitespace-nowrap text-white/85 transition hover:border-white/34 hover:bg-white/16 hover:text-white focus-visible:outline-white xl:px-2.5"
            >
              <RotateCcw size={11.5} aria-hidden="true" />
              <span>重播</span>
            </button>
          </div>
        </div>

        {/* Mobile Ultra-Compact 2-Row Frosted Card (< sm, 0px Horizontal Overflow) */}
        <div className="flex flex-col gap-1.5 px-3 py-2 sm:hidden">
          {/* Row 1: Status + Pause/Resume + Replay */}
          <div className="flex min-w-0 items-center justify-between gap-2">
            <div className="inline-flex min-w-0 items-center gap-1.5 font-mono text-[11.5px] font-medium tabular-nums">
              <span
                aria-hidden="true"
                className={clsx(
                  'size-2 shrink-0 rounded-full transition-colors',
                  showDotPlaying
                    ? 'animate-pulse bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                    : showDotIdle
                      ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]'
                      : !iframeEverReady
                        ? 'animate-pulse bg-sky-300'
                        : 'bg-white/40',
                )}
              />
              <span className="truncate text-white/95">{statusMobileText}</span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={handleTogglePlayPause}
                aria-label={isPlayingOrBooting ? '暂停自动演示' : '继续自动演示'}
                tabIndex={activeStage > 0 ? -1 : undefined}
                className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded-full border border-white/20 bg-white/[0.09] px-2.5 py-1 font-mono text-[11.5px] font-medium text-white transition hover:bg-white/20"
              >
                {isPlayingOrBooting ? (
                  <>
                    <Pause size={11} aria-hidden="true" />
                    <span>暂停</span>
                  </>
                ) : (
                  <>
                    <Play size={11} aria-hidden="true" />
                    <span>继续</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleReplay}
                aria-label="重播自动演示"
                tabIndex={activeStage > 0 ? -1 : undefined}
                className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded-full border border-white/15 bg-white/[0.05] px-2 py-1 font-mono text-[11.5px] font-medium text-white/90 transition hover:bg-white/16"
              >
                <RotateCcw size={11} aria-hidden="true" />
                <span>重播</span>
              </button>
            </div>
          </div>

          {/* Row 2: Step i/8 + Concise Narration + 8 Interactive Dots */}
          <div className="flex min-w-0 items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <span className="shrink-0 rounded-full border border-white/14 bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-white/85 tabular-nums">
                步骤 {displayStep.index}/8
              </span>
              <span className="truncate font-sans text-[12px] text-white/88">
                {displayStep.narration}
              </span>
            </div>

            <div
              role="group"
              aria-label="演示步骤切换"
              className="flex shrink-0 items-center gap-0.5"
            >
              {HERO_DEMO_STEPS.map((step) => {
                const active = step.index === displayStep.index;
                return (
                  <button
                    key={step.view}
                    type="button"
                    data-hero-step-dot={step.view}
                    onClick={() => handleJumpStep(step)}
                    aria-pressed={active}
                    aria-label={`步骤 ${step.index}：${step.title}`}
                    tabIndex={activeStage > 0 ? -1 : undefined}
                    className="inline-flex min-h-[26px] min-w-[12px] cursor-pointer items-center justify-center px-0.5"
                  >
                    <span
                      className={clsx(
                        'block h-[5px] rounded-full transition-all duration-300',
                        active
                          ? 'w-3 bg-white shadow-[0_0_8px_rgba(255,255,255,0.85)]'
                          : 'w-[5px] bg-white/32',
                      )}
                    />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Portal Fixed Cursor & Ripples Directly to Body so Stacking Contexts Never Clip Them */}
      {portalReady && typeof document !== 'undefined' ? createPortal(pointerOverlay, document.body) : null}
    </>
  );
}
