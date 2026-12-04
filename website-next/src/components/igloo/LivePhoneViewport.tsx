'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import clsx from 'clsx';
import { Check, Copy, RefreshCw, RotateCcw, Smartphone, Tablet } from 'lucide-react';
import { withBase } from '@/lib/basePath';
import {
  LIVE_APP_STUDENT_ID,
  buildLiveAppHash,
  buildLiveAppUrl,
  isLiveHmrMode,
  resolveLiveAppBaseUrl,
  type LiveAppViewId,
} from '@/lib/liveApp';

export type ViewportPreset = 'phone' | 'wide';

export type LivePhoneIframeControl = {
  scrollTo: (y: number) => void;
  getShellRect: () => DOMRect | null;
};

export type LivePhoneViewportProps = {
  activeView: LiveAppViewId;
  onSelectView: (view: LiveAppViewId) => void;
  navNonce?: number;
  /** Hero-compact sizing (maxInnerWidth 296px on desktop so the entire phone + controls fit inside 100svh Hero) */
  heroMode?: boolean;
  /** Controlled viewport mode ('phone' | 'wide'); omit to manage internally */
  viewportMode?: ViewportPreset;
  /** Fired whenever viewport mode switches between 'phone' and 'wide' */
  onViewportModeChange?: (mode: ViewportPreset) => void;
  /** Compact footer controls when sticky phone is docked in detail chapters (LAYER_01–LAYER_03) */
  compactControls?: boolean;
  /** Floating badge label shown cleanly above the chassis when docked (e.g. "LAYER_01 // 周视图课表") */
  activeBadgeLabel?: string;
  /** Disable inner ±5° mouse-follow tilt when an outer stage already transforms the device */
  disableTilt?: boolean;
  /** Fired when user moves (>10px), clicks, touches, or scrolls inside the same-origin Vue iframe */
  onUserActivity?: () => void;
  /** Imperative bridge allowing HeroAutoDirector to smooth-scroll inside the Vue app & measure shell rect */
  iframeControlRef?: RefObject<LivePhoneIframeControl | null>;
  /** Fired whenever iframe ready state toggles */
  onIframeReadyChange?: (ready: boolean) => void;
};

type ProbeStatus = 'probing' | 'static-vue' | 'hmr-vue' | 'unavailable';

type AppChromeTheme = {
  isDark: boolean;
  topBg: string;
  bottomBg: string;
};

const DEFAULT_DARK_CHROME: AppChromeTheme = {
  isDark: true,
  topBg: '#0f172a',
  bottomBg: '#0f172a',
};

const DEFAULT_LIGHT_CHROME: AppChromeTheme = {
  isDark: false,
  topBg: '#f0f4f8',
  bottomBg: '#f8fafc',
};

const VALID_VIEWS = new Set<LiveAppViewId>([
  'home',
  'schedule',
  'grades',
  'exams',
  'electricity',
  'classroom',
  'notifications',
  'campus_code',
  'ranking',
  'settings',
]);

const LOGICAL_VIEWPORT: Record<ViewportPreset, { width: number; height: number; bezelPad: number }> = {
  phone: { width: 390, height: 844, bezelPad: 10 },
  wide: { width: 768, height: 640, bezelPad: 12 },
};

const SYNC_COMMANDS = [
  {
    cmd: 'npm run dev',
    hint: '自动从原站复制预编译包并启动',
  },
  {
    cmd: 'npm run dev:live',
    hint: '直连 apps/client Vite :1421 源码毫秒热更新',
  },
] as const;

const DEMO_MSG_READY = 'mini-hbut-demo:ready';
const DEMO_MSG_NAVIGATE = 'mini-hbut-demo:navigate';
const DEMO_MSG_VIEW_CHANGED = 'mini-hbut-demo:view-changed';

const SLOW_NETWORK_HINT_MS = 5000;
const AUTO_RETRY_TIMEOUT_MS = 22000;
const MAX_AUTO_RETRIES = 2;
const AUTO_RETRY_BACKOFF_MS = [800, 2000] as const;

function parseHashToView(hash: string): LiveAppViewId | null {
  const clean = String(hash || '').trim();
  if (!clean) return null;

  const homeMatch = clean.match(new RegExp(`^#/${LIVE_APP_STUDENT_ID}/?$`));
  if (homeMatch) return 'home';

  const viewMatch = clean.match(new RegExp(`^#/${LIVE_APP_STUDENT_ID}/([a-z0-9_]+)`));
  if (!viewMatch) return null;

  const raw = viewMatch[1];
  if (raw === 'me') return 'settings';
  if (VALID_VIEWS.has(raw as LiveAppViewId)) return raw as LiveAppViewId;
  return null;
}

function isLocalDevHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = String(window.location.hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

function resolveIframeTargetOrigin(src: string): string {
  if (typeof window === 'undefined') return '*';
  try {
    return new URL(src, window.location.href).origin;
  } catch {
    return window.location.origin;
  }
}

/** 仅用于手动重新加载、重置或慢网静默重试；常规模块切换统一走 postMessage 无刷新路由 */
function buildRetryUrl(view: LiveAppViewId, retrySeq: number): string {
  if (retrySeq <= 0) return buildLiveAppUrl(view);
  const base = resolveLiveAppBaseUrl().replace(/#.*$/, '');
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}_retry=${retrySeq}${buildLiveAppHash(view)}`;
}

function parseOpaqueRgb(color: string | null | undefined): { css: string; lum: number } | null {
  if (!color) return null;
  const match = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(
    color.trim(),
  );
  if (!match) return null;
  const alpha = match[4] !== undefined ? Number(match[4]) : 1;
  if (!Number.isFinite(alpha) || alpha < 0.85) return null;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const lum = (r * 299 + g * 587 + b * 114) / 1000;
  return { css: `rgb(${r}, ${g}, ${b})`, lum };
}

function readIframeChromeTheme(doc: Document | null | undefined): AppChromeTheme | null {
  if (!doc) return null;
  const root = doc.documentElement;
  const body = doc.body;
  const view = doc.defaultView;
  if (!root || !view) return null;

  const hasDarkClass =
    root.classList.contains('dark') ||
    Boolean(body?.classList.contains('dark')) ||
    root.getAttribute('data-theme') === 'dark';

  const candidates: Array<Element | null> = [body, doc.getElementById('app'), root];
  let parsedBg: { css: string; lum: number } | null = null;
  for (let i = 0; i < candidates.length; i += 1) {
    const el = candidates[i];
    if (!el) continue;
    const bg = view.getComputedStyle(el).backgroundColor;
    const parsed = parseOpaqueRgb(bg);
    if (parsed) {
      parsedBg = parsed;
      break;
    }
  }

  if (hasDarkClass) {
    const darkBg = parsedBg && parsedBg.lum < 140 ? parsedBg.css : DEFAULT_DARK_CHROME.topBg;
    return { isDark: true, topBg: darkBg, bottomBg: darkBg };
  }

  if (parsedBg) {
    if (parsedBg.lum < 140) {
      return { isDark: true, topBg: parsedBg.css, bottomBg: parsedBg.css };
    }
    return { isDark: false, topBg: parsedBg.css, bottomBg: parsedBg.css };
  }

  return DEFAULT_LIGHT_CHROME;
}

export default function LivePhoneViewport({
  activeView,
  onSelectView,
  navNonce = 0,
  heroMode = false,
  viewportMode: controlledViewportMode,
  onViewportModeChange,
  compactControls = false,
  activeBadgeLabel,
  disableTilt = false,
  onUserActivity,
  iframeControlRef,
  onIframeReadyChange,
}: LivePhoneViewportProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const [internalViewportMode, setInternalViewportMode] = useState<ViewportPreset>('phone');
  const isControlledViewport = controlledViewportMode !== undefined;
  const viewportMode: ViewportPreset = isControlledViewport
    ? controlledViewportMode
    : internalViewportMode;

  const [hostWidth, setHostWidth] = useState<number>(heroMode ? 316 : 352);
  const [viewportWidth, setViewportWidth] = useState<number>(1440);
  const [viewportHeight, setViewportHeight] = useState<number>(900);
  const [status, setStatus] = useState<ProbeStatus>('probing');
  const [iframeSrc, setIframeSrc] = useState<string>('');
  const [iframeReady, setIframeReady] = useState<boolean>(false);
  const [slowNetwork, setSlowNetwork] = useState<boolean>(false);
  const [autoRetryCount, setAutoRetryCount] = useState<number>(0);
  const [unavailableReason, setUnavailableReason] = useState<'missing' | 'timeout'>('timeout');
  const [isDevGuideEligible, setIsDevGuideEligible] = useState<boolean>(() => isLiveHmrMode());
  const [probeNonce, setProbeNonce] = useState<number>(0);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [morphing, setMorphing] = useState<boolean>(false);
  const [chromeTheme, setChromeTheme] = useState<AppChromeTheme>(DEFAULT_DARK_CHROME);

  const activeViewRef = useRef<LiveAppViewId>(activeView);
  activeViewRef.current = activeView;
  const iframeSrcRef = useRef<string>(iframeSrc);
  iframeSrcRef.current = iframeSrc;
  const onSelectViewRef = useRef(onSelectView);
  onSelectViewRef.current = onSelectView;
  const viewportModeRef = useRef<ViewportPreset>(viewportMode);
  viewportModeRef.current = viewportMode;
  const onViewportModeChangeRef = useRef(onViewportModeChange);
  onViewportModeChangeRef.current = onViewportModeChange;
  const onUserActivityRef = useRef(onUserActivity);
  onUserActivityRef.current = onUserActivity;
  const onIframeReadyChangeRef = useRef(onIframeReadyChange);
  onIframeReadyChangeRef.current = onIframeReadyChange;

  const lastSyncedViewRef = useRef<LiveAppViewId>(activeView);
  const lastNavNonceRef = useRef<number>(navNonce);
  const skipNextForwardSyncRef = useRef<boolean>(false);
  const handshakeReadyRef = useRef<boolean>(false);
  const pendingViewRef = useRef<LiveAppViewId | null>(null);
  const reloadSeqRef = useRef<number>(0);
  const loadFallbackTimerRef = useRef<number | null>(null);
  const autoRetryBackoffTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const morphTimerRef = useRef<number | null>(null);
  const prevViewportModeRef = useRef<ViewportPreset>(viewportMode);
  const iframeBridgeCleanupRef = useRef<(() => void) | null>(null);
  const smoothScrollRafRef = useRef<number>(0);
  const programmaticScrollUntilRef = useRef<number>(0);

  const setViewportMode = useCallback(
    (next: ViewportPreset) => {
      if (next === viewportModeRef.current) return;
      if (!isControlledViewport) {
        setInternalViewportMode(next);
      }
      onViewportModeChangeRef.current?.(next);
    },
    [isControlledViewport],
  );

  const cancelProgrammaticScroll = useCallback(() => {
    if (smoothScrollRafRef.current !== 0) {
      window.cancelAnimationFrame(smoothScrollRafRef.current);
      smoothScrollRafRef.current = 0;
    }
  }, []);

  const cleanupIframeBridge = useCallback(() => {
    if (iframeBridgeCleanupRef.current) {
      iframeBridgeCleanupRef.current();
      iframeBridgeCleanupRef.current = null;
    }
  }, []);

  const attachIframeBridge = useCallback(() => {
    cleanupIframeBridge();

    const iframe = iframeRef.current;
    if (!iframe) return;

    let doc: Document | null = null;
    try {
      doc = iframe.contentDocument ?? null;
      if (!doc || !doc.documentElement) return;
      // Assert same-origin readability before attaching listeners
      void doc.documentElement.className;
    } catch {
      return;
    }

    const pointerAnchor = { x: 0, y: 0, initialized: false };

    const onIframePointerMove = (e: PointerEvent) => {
      const targetIframe = iframeRef.current;
      if (!targetIframe || !doc) return;

      const rect = targetIframe.getBoundingClientRect();
      const preset = LOGICAL_VIEWPORT[viewportModeRef.current];
      const logicalW = targetIframe.clientWidth || doc.documentElement.clientWidth || preset.width;
      const logicalH =
        targetIframe.clientHeight ||
        doc.documentElement.clientHeight ||
        preset.height - (viewportModeRef.current === 'phone' ? 68 : 40);
      const scaleX = logicalW > 0 ? rect.width / logicalW : 1;
      const scaleY = logicalH > 0 ? rect.height / logicalH : 1;
      const clientX = rect.left + e.clientX * scaleX;
      const clientY = rect.top + e.clientY * scaleY;

      window.dispatchEvent(
        new CustomEvent<{ clientX: number; clientY: number }>('igloo-virtual-pointer', {
          detail: { clientX, clientY },
        }),
      );

      if (!e.isTrusted) return;
      if (!pointerAnchor.initialized) {
        pointerAnchor.x = clientX;
        pointerAnchor.y = clientY;
        pointerAnchor.initialized = true;
        return;
      }
      if (Math.hypot(clientX - pointerAnchor.x, clientY - pointerAnchor.y) > 10) {
        pointerAnchor.x = clientX;
        pointerAnchor.y = clientY;
        onUserActivityRef.current?.();
      }
    };

    const onIframePointerLeave = () => {
      pointerAnchor.initialized = false;
    };

    const onDirectUserAction = (e: Event) => {
      if (!e.isTrusted) return;
      cancelProgrammaticScroll();
      onUserActivityRef.current?.();
    };

    const onIframeScroll = () => {
      if (performance.now() <= programmaticScrollUntilRef.current) return;
      cancelProgrammaticScroll();
      onUserActivityRef.current?.();
    };

    doc.addEventListener('pointermove', onIframePointerMove, { passive: true });
    doc.addEventListener('pointerleave', onIframePointerLeave, { passive: true });
    doc.addEventListener('pointerdown', onDirectUserAction, { passive: true });
    doc.addEventListener('touchstart', onDirectUserAction, { passive: true });
    doc.addEventListener('wheel', onDirectUserAction, { passive: true });
    doc.addEventListener('keydown', onDirectUserAction, { passive: true });
    doc.addEventListener('scroll', onIframeScroll, { capture: true, passive: true });

    const boundDoc = doc;
    iframeBridgeCleanupRef.current = () => {
      try {
        boundDoc.removeEventListener('pointermove', onIframePointerMove);
        boundDoc.removeEventListener('pointerleave', onIframePointerLeave);
        boundDoc.removeEventListener('pointerdown', onDirectUserAction);
        boundDoc.removeEventListener('touchstart', onDirectUserAction);
        boundDoc.removeEventListener('wheel', onDirectUserAction);
        boundDoc.removeEventListener('keydown', onDirectUserAction);
        boundDoc.removeEventListener('scroll', onIframeScroll, true);
      } catch {
        // Ignore cleanup errors when iframe document is detached
      }
    };
  }, [cleanupIframeBridge, cancelProgrammaticScroll]);

  const smoothScrollIframeTo = useCallback(
    (targetY: number) => {
      cancelProgrammaticScroll();

      let doc: Document | null = null;
      try {
        doc = iframeRef.current?.contentDocument ?? null;
        if (!doc || !doc.documentElement) return;
        void doc.documentElement.className;
      } catch {
        return;
      }

      const scrollEl =
        doc.querySelector<HTMLElement>('.app-shell') ??
        (doc.scrollingElement as HTMLElement | null) ??
        doc.documentElement;
      if (!scrollEl) return;

      const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
      const clampedTarget = Math.max(0, Math.min(targetY, maxScroll));
      const startY = scrollEl.scrollTop;
      const delta = clampedTarget - startY;

      if (Math.abs(delta) < 2) {
        programmaticScrollUntilRef.current = performance.now() + 200;
        scrollEl.scrollTop = clampedTarget;
        return;
      }

      const reduced =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduced) {
        programmaticScrollUntilRef.current = performance.now() + 220;
        scrollEl.scrollTop = clampedTarget;
        return;
      }

      const durationMs = Math.min(820, Math.max(460, Math.abs(delta) * 2.4));
      const startTime = performance.now();
      programmaticScrollUntilRef.current = startTime + durationMs + 240;

      const stepFrame = (now: number) => {
        const elapsed = now - startTime;
        const t = Math.min(1, Math.max(0, elapsed / durationMs));
        const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

        programmaticScrollUntilRef.current = performance.now() + 220;
        try {
          scrollEl.scrollTop = startY + delta * eased;
        } catch {
          smoothScrollRafRef.current = 0;
          return;
        }

        if (t < 1) {
          smoothScrollRafRef.current = window.requestAnimationFrame(stepFrame);
        } else {
          smoothScrollRafRef.current = 0;
          programmaticScrollUntilRef.current = performance.now() + 220;
        }
      };

      smoothScrollRafRef.current = window.requestAnimationFrame(stepFrame);
    },
    [cancelProgrammaticScroll],
  );

  const markUnavailable = useCallback(
    (reason: 'missing' | 'timeout' = 'timeout') => {
      cleanupIframeBridge();
      cancelProgrammaticScroll();
      if (loadFallbackTimerRef.current !== null) {
        window.clearTimeout(loadFallbackTimerRef.current);
        loadFallbackTimerRef.current = null;
      }
      if (autoRetryBackoffTimerRef.current !== null) {
        window.clearTimeout(autoRetryBackoffTimerRef.current);
        autoRetryBackoffTimerRef.current = null;
      }
      handshakeReadyRef.current = false;
      pendingViewRef.current = null;
      setSlowNetwork(false);
      setIframeReady(false);
      setUnavailableReason(reason);
      setStatus('unavailable');
      setIframeSrc('');
    },
    [cleanupIframeBridge, cancelProgrammaticScroll],
  );

  const postNavigateToIframe = useCallback((view: LiveAppViewId): boolean => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return false;
    try {
      const targetOrigin = resolveIframeTargetOrigin(
        iframeSrcRef.current || resolveLiveAppBaseUrl(),
      );
      win.postMessage({ type: DEMO_MSG_NAVIGATE, view }, targetOrigin);
      return true;
    } catch {
      return false;
    }
  }, []);

  /* 客户端判定是否处于本地开发环境（避免 SSR 水合不一致，线上访客永不展示本地 dev 命令） */
  useEffect(() => {
    setIsDevGuideEligible(isLocalDevHost() || isLiveHmrMode());
  }, []);

  /* ---------- 0. Subtle 420ms Glass-Sheen Pulse During Phone <-> Tablet Hardware Morph ---------- */
  useEffect(() => {
    if (prevViewportModeRef.current === viewportMode) return;
    prevViewportModeRef.current = viewportMode;

    setMorphing(true);
    if (morphTimerRef.current !== null) {
      window.clearTimeout(morphTimerRef.current);
    }
    morphTimerRef.current = window.setTimeout(() => {
      morphTimerRef.current = null;
      setMorphing(false);
    }, 420);
  }, [viewportMode]);

  /* ---------- 1. Responsive ResizeObserver + Viewport Sync (0px overflow down to 320px) ---------- */
  useEffect(() => {
    const el = hostRef.current;

    const updateSizes = () => {
      const vw = Math.max(window.innerWidth || 320, 320);
      const vh = Math.max(window.innerHeight || 640, 480);
      setViewportWidth((prev) => (prev === vw ? prev : vw));
      setViewportHeight((prev) => (prev === vh ? prev : vh));
      if (vw < 768 && viewportModeRef.current === 'wide') {
        setViewportMode('phone');
      }
      if (el) {
        const nextWidth = Math.floor(el.getBoundingClientRect().width);
        if (nextWidth > 0) {
          setHostWidth((prev) => (Math.abs(prev - nextWidth) >= 1 ? nextWidth : prev));
        }
      }
    };

    updateSizes();
    window.addEventListener('resize', updateSizes, { passive: true });

    if (!el || typeof ResizeObserver === 'undefined') {
      return () => window.removeEventListener('resize', updateSizes);
    }

    const observer = new ResizeObserver(updateSizes);
    observer.observe(el);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateSizes);
    };
  }, [setViewportMode]);

  /* ---------- 2. Subtle ±5° 3D Hover Tilt on Hero Desktop (auto-zero inside phone box) ---------- */
  useEffect(() => {
    const shellNode = shellRef.current;
    if (!heroMode || disableTilt) {
      if (shellNode) {
        shellNode.style.transform = '';
      }
      return;
    }
    if (typeof window === 'undefined') return;

    const finePointer = window.matchMedia('(pointer: fine)').matches;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!finePointer || reducedMotion) return;

    const target = { rx: 0, ry: 0 };
    const current = { rx: 0, ry: 0 };
    let rafId = 0;

    const tick = () => {
      rafId = 0;
      const shell = shellRef.current;
      if (!shell) return;

      current.rx += (target.rx - current.rx) * 0.1;
      current.ry += (target.ry - current.ry) * 0.1;

      const settled =
        Math.abs(target.rx - current.rx) < 0.015 && Math.abs(target.ry - current.ry) < 0.015;
      if (settled) {
        current.rx = target.rx;
        current.ry = target.ry;
      }

      if (Math.abs(current.rx) < 0.01 && Math.abs(current.ry) < 0.01) {
        shell.style.transform = '';
      } else {
        shell.style.transform = `perspective(1100px) rotateX(${current.rx.toFixed(3)}deg) rotateY(${current.ry.toFixed(3)}deg)`;
      }

      if (!settled) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const kick = () => {
      if (rafId === 0) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const shell = shellRef.current;
      if (!shell) return;

      const rect = shell.getBoundingClientRect();
      // Auto-zero 3D tilt when cursor enters the phone bounding box so iframe clicks are 100% accurate
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        target.rx = 0;
        target.ry = 0;
        kick();
        return;
      }

      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const nx = Math.max(
        -1,
        Math.min(1, (e.clientX - cx) / Math.max(window.innerWidth * 0.44, 280)),
      );
      const ny = Math.max(
        -1,
        Math.min(1, (e.clientY - cy) / Math.max(window.innerHeight * 0.44, 280)),
      );
      target.ry = nx * 5;
      target.rx = -ny * 5;
      kick();
    };

    const resetTilt = () => {
      target.rx = 0;
      target.ry = 0;
      kick();
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', resetTilt, { passive: true });
    window.addEventListener('blur', resetTilt);

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', resetTilt);
      window.removeEventListener('blur', resetTilt);
      if (shellNode) {
        shellNode.style.transform = '';
      }
    };
  }, [heroMode, disableTilt]);

  /* ---------- 3. Direct Load for Same-Origin Static /app-demo (Probe ONLY in Cross-Origin HMR Mode) ---------- */
  useEffect(() => {
    let cancelled = false;
    const hmr = isLiveHmrMode();

    if (loadFallbackTimerRef.current !== null) {
      window.clearTimeout(loadFallbackTimerRef.current);
      loadFallbackTimerRef.current = null;
    }
    if (autoRetryBackoffTimerRef.current !== null) {
      window.clearTimeout(autoRetryBackoffTimerRef.current);
      autoRetryBackoffTimerRef.current = null;
    }

    handshakeReadyRef.current = false;
    pendingViewRef.current = null;
    setSlowNetwork(false);
    setAutoRetryCount(0);
    setIframeReady(false);

    // 静态同源模式：彻底跳过 HEAD no-store 前置探测，挂载即刻直接渲染 iframe 消除 1 跳冷回源
    if (!hmr) {
      const retrySeq = probeNonce > 0 ? (reloadSeqRef.current += 1) : 0;
      setStatus('static-vue');
      setIframeSrc(buildRetryUrl(activeViewRef.current, retrySeq));
      lastSyncedViewRef.current = activeViewRef.current;
      return;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 5000);

    const runHmrProbe = async () => {
      setStatus('probing');
      const baseUrl = resolveLiveAppBaseUrl().replace(/#.*$/, '');

      try {
        let sameOrigin = false;
        try {
          sameOrigin = new URL(baseUrl, window.location.href).origin === window.location.origin;
        } catch {
          sameOrigin = false;
        }

        if (sameOrigin) {
          const res = await fetch(baseUrl, {
            method: 'HEAD',
            cache: 'no-store',
            signal: controller.signal,
          });
          if (cancelled) return;
          if (!res.ok) {
            markUnavailable('missing');
            return;
          }
        } else {
          // Cross-origin Vite HMR reachability probe: resolves when :1421 responds, rejects when offline
          await fetch(baseUrl, {
            method: 'GET',
            mode: 'no-cors',
            cache: 'no-store',
            signal: controller.signal,
          });
          if (cancelled) return;
        }

        const retrySeq = probeNonce > 0 ? (reloadSeqRef.current += 1) : 0;
        setStatus('hmr-vue');
        setIframeSrc(buildRetryUrl(activeViewRef.current, retrySeq));
        lastSyncedViewRef.current = activeViewRef.current;
      } catch {
        if (!cancelled) {
          markUnavailable('missing');
        }
      } finally {
        window.clearTimeout(timeoutId);
      }
    };

    void runHmrProbe();

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [probeNonce, markUnavailable]);

  /* ---------- 4. Slow-Network Friendly State Machine (5s Gentle Hint + 22s Silent Auto-Retry x2) ---------- */
  useEffect(() => {
    if ((status !== 'static-vue' && status !== 'hmr-vue') || !iframeSrc || iframeReady) return;

    const slowTimer = window.setTimeout(() => {
      setSlowNetwork(true);
    }, SLOW_NETWORK_HINT_MS);

    const retryTimer = window.setTimeout(() => {
      if (autoRetryCount < MAX_AUTO_RETRIES) {
        const backoffMs = AUTO_RETRY_BACKOFF_MS[autoRetryCount] ?? 2000;
        setSlowNetwork(true);
        autoRetryBackoffTimerRef.current = window.setTimeout(() => {
          autoRetryBackoffTimerRef.current = null;
          handshakeReadyRef.current = false;
          reloadSeqRef.current += 1;
          setAutoRetryCount((count) => count + 1);
          setIframeSrc(buildRetryUrl(activeViewRef.current, reloadSeqRef.current));
        }, backoffMs);
        return;
      }
      markUnavailable('timeout');
    }, AUTO_RETRY_TIMEOUT_MS);

    return () => {
      window.clearTimeout(slowTimer);
      window.clearTimeout(retryTimer);
      if (loadFallbackTimerRef.current !== null) {
        window.clearTimeout(loadFallbackTimerRef.current);
        loadFallbackTimerRef.current = null;
      }
      if (autoRetryBackoffTimerRef.current !== null) {
        window.clearTimeout(autoRetryBackoffTimerRef.current);
        autoRetryBackoffTimerRef.current = null;
      }
    };
  }, [status, iframeReady, iframeSrc, autoRetryCount, markUnavailable]);

  /* ---------- 4.5. True Ready Handshake & View-Changed Bridge via Scoped postMessage ---------- */
  useEffect(() => {
    if (status !== 'static-vue' && status !== 'hmr-vue') return;

    const onDemoMessage = (event: MessageEvent) => {
      const frameWin = iframeRef.current?.contentWindow;
      // 严格校验事件来源窗口，避免检视器弹窗或切换过渡期间的多实例串扰
      if (!frameWin || event.source !== frameWin) return;

      const expectedOrigin = resolveIframeTargetOrigin(
        iframeSrcRef.current || resolveLiveAppBaseUrl(),
      );
      if (expectedOrigin !== '*' && event.origin !== expectedOrigin) return;

      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object') return;

      if (data.type === DEMO_MSG_READY) {
        handshakeReadyRef.current = true;
        if (loadFallbackTimerRef.current !== null) {
          window.clearTimeout(loadFallbackTimerRef.current);
          loadFallbackTimerRef.current = null;
        }
        if (data.theme === 'dark') {
          setChromeTheme((prev) => (prev.isDark ? prev : DEFAULT_DARK_CHROME));
        } else if (data.theme === 'light') {
          setChromeTheme((prev) => (!prev.isDark ? prev : DEFAULT_LIGHT_CHROME));
        }
        if (status === 'static-vue') {
          try {
            const doc = iframeRef.current?.contentDocument;
            const immediateTheme = readIframeChromeTheme(doc);
            if (immediateTheme) setChromeTheme(immediateTheme);
          } catch {
            // Ignore cross-origin reads
          }
        }
        attachIframeBridge();
        setSlowNetwork(false);
        setAutoRetryCount(0);
        // 收到客户端真就绪握手即刻揭罩（无 140ms 人为延迟）
        setIframeReady(true);

        const reportedRaw = typeof data.view === 'string' ? data.view : '';
        const reportedMapped = reportedRaw === 'me' ? 'settings' : reportedRaw;
        const reportedView = VALID_VIEWS.has(reportedMapped as LiveAppViewId)
          ? (reportedMapped as LiveAppViewId)
          : null;

        const pending = pendingViewRef.current;
        pendingViewRef.current = null;
        if (pending && pending !== reportedView) {
          lastSyncedViewRef.current = pending;
          postNavigateToIframe(pending);
        } else if (reportedView) {
          lastSyncedViewRef.current = reportedView;
        }
        return;
      }

      if (data.type === DEMO_MSG_VIEW_CHANGED) {
        const raw = typeof data.view === 'string' ? data.view : '';
        const mapped = raw === 'me' ? 'settings' : raw;
        if (VALID_VIEWS.has(mapped as LiveAppViewId)) {
          const nextView = mapped as LiveAppViewId;
          if (nextView !== lastSyncedViewRef.current) {
            lastSyncedViewRef.current = nextView;
            skipNextForwardSyncRef.current = true;
            onSelectViewRef.current(nextView);
          }
        }
      }
    };

    window.addEventListener('message', onDemoMessage);
    return () => {
      window.removeEventListener('message', onDemoMessage);
    };
  }, [status, attachIframeBridge, postNavigateToIframe]);

  /* ---------- 5. Forward Sync: Host activeView / navNonce -> Real Vue 3 Iframe (Unified Zero-Reload postMessage) ---------- */
  useEffect(() => {
    if (status !== 'static-vue' && status !== 'hmr-vue') {
      lastSyncedViewRef.current = activeView;
      lastNavNonceRef.current = navNonce;
      skipNextForwardSyncRef.current = false;
      return;
    }

    if (skipNextForwardSyncRef.current) {
      skipNextForwardSyncRef.current = false;
      lastSyncedViewRef.current = activeView;
      lastNavNonceRef.current = navNonce;
      return;
    }

    const viewChanged = activeView !== lastSyncedViewRef.current;
    const nonceChanged = navNonce !== lastNavNonceRef.current;
    if (!viewChanged && !nonceChanged) return;

    lastSyncedViewRef.current = activeView;
    lastNavNonceRef.current = navNonce;
    cancelProgrammaticScroll();

    // 桌面端与移动端统一经 postMessage 无刷新切换模块，彻底杜绝 ?_nav=N 整页重载
    if (handshakeReadyRef.current) {
      pendingViewRef.current = null;
      postNavigateToIframe(activeView);
      return;
    }

    // 若尚未收到客户端 ready 握手，缓存待切换目标视图，握手到达后立刻补发而不重载 iframe
    pendingViewRef.current = activeView;
    if (iframeReady) {
      postNavigateToIframe(activeView);
    }
  }, [activeView, navNonce, status, iframeReady, cancelProgrammaticScroll, postNavigateToIframe]);

  /* ---------- 6. Passive Reverse-Sync Fallback: Same-Origin Hash Change -> Host activeView ---------- */
  useEffect(() => {
    if (status !== 'static-vue' || !iframeReady) return;

    let win: Window | null = null;
    try {
      win = iframeRef.current?.contentWindow ?? null;
      void win?.location.hash;
    } catch {
      return;
    }
    if (!win) return;

    const syncFromIframe = () => {
      try {
        const parsed = parseHashToView(win?.location.hash ?? '');
        if (parsed && parsed !== lastSyncedViewRef.current) {
          lastSyncedViewRef.current = parsed;
          skipNextForwardSyncRef.current = true;
          onSelectViewRef.current(parsed);
        }
      } catch {
        // Ignore if cross-origin navigation occurred
      }
    };

    win.addEventListener('hashchange', syncFromIframe);

    return () => {
      try {
        win?.removeEventListener('hashchange', syncFromIframe);
      } catch {
        // Ignore detached iframe cleanup
      }
    };
  }, [status, iframeReady]);

  /* ---------- 7. Auto Theme Matching: Sync Top Safe-Area & Bottom Home Bar with Real Vue App ---------- */
  useEffect(() => {
    if (!iframeReady || (status !== 'static-vue' && status !== 'hmr-vue')) return;

    let doc: Document | null = null;
    try {
      doc = iframeRef.current?.contentDocument ?? null;
      if (!doc || !doc.documentElement) return;
      // Access classList to assert same-origin readability
      void doc.documentElement.className;
    } catch {
      // Cross-origin HMR keeps default dark #0f172a theme cleanly
      return;
    }

    const syncTheme = () => {
      try {
        const next = readIframeChromeTheme(doc);
        if (!next) return;
        setChromeTheme((prev) =>
          prev.isDark === next.isDark &&
          prev.topBg === next.topBg &&
          prev.bottomBg === next.bottomBg
            ? prev
            : next,
        );
      } catch {
        // Ignore transient detached iframe reads
      }
    };

    syncTheme();
    const settleA = window.setTimeout(syncTheme, 280);
    const settleB = window.setTimeout(syncTheme, 900);

    let observer: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(syncTheme);
      observer.observe(doc.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'style', 'data-theme'],
      });
      if (doc.body) {
        observer.observe(doc.body, {
          attributes: true,
          attributeFilter: ['class', 'style', 'data-theme'],
        });
      }
    }

    return () => {
      window.clearTimeout(settleA);
      window.clearTimeout(settleB);
      observer?.disconnect();
    };
  }, [status, iframeReady, iframeSrc]);

  /* ---------- 8. Same-Origin Iframe Activity & 3D Virtual Pointer Bridge (Strict-Mode Safe) ---------- */
  useEffect(() => {
    if (!iframeReady || (status !== 'static-vue' && status !== 'hmr-vue')) return;
    attachIframeBridge();
    return () => {
      cleanupIframeBridge();
    };
  }, [status, iframeReady, iframeSrc, attachIframeBridge, cleanupIframeBridge]);

  /* ---------- 9. Imperative Handle & Ready Callback Sync ---------- */
  useEffect(() => {
    if (!iframeControlRef) return;
    iframeControlRef.current = {
      scrollTo: smoothScrollIframeTo,
      getShellRect: () => shellRef.current?.getBoundingClientRect() ?? null,
    };
    return () => {
      iframeControlRef.current = null;
    };
  }, [iframeControlRef, smoothScrollIframeTo]);

  useEffect(() => {
    onIframeReadyChangeRef.current?.(iframeReady);
  }, [iframeReady]);

  /* ---------- Cleanup timers & listeners on unmount ---------- */
  useEffect(() => {
    return () => {
      cleanupIframeBridge();
      cancelProgrammaticScroll();
      onIframeReadyChangeRef.current?.(false);
      if (loadFallbackTimerRef.current !== null) {
        window.clearTimeout(loadFallbackTimerRef.current);
      }
      if (autoRetryBackoffTimerRef.current !== null) {
        window.clearTimeout(autoRetryBackoffTimerRef.current);
      }
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (morphTimerRef.current !== null) window.clearTimeout(morphTimerRef.current);
    };
  }, [cleanupIframeBridge, cancelProgrammaticScroll]);

  const handleIframeLoad = useCallback(() => {
    let domLooksRendered = false;

    if (status === 'static-vue') {
      try {
        const doc = iframeRef.current?.contentDocument;
        if (doc) {
          // 忽略浏览器初始 about:blank 过渡帧
          if (doc.URL === 'about:blank') return;
          const hasAppRoot = Boolean(doc.getElementById('app'));
          const title = String(doc.title || '');
          const hasNonEmptyBody = Boolean(
            doc.body && (doc.body.children.length > 0 || doc.body.textContent?.trim()),
          );
          // 仅同源确认页面是真实 404 或明确缺失 #app 挂载点才判定不可用
          if (!hasAppRoot && (/404|not found/i.test(title) || hasNonEmptyBody)) {
            markUnavailable('missing');
            return;
          }
          if (!hasAppRoot) return;
          const immediateTheme = readIframeChromeTheme(doc);
          if (immediateTheme) {
            setChromeTheme(immediateTheme);
          }
          const transitionRoot = doc.querySelector('.view-transition-root');
          domLooksRendered = Boolean(
            transitionRoot && transitionRoot.children.length > 0 && !doc.getElementById('native-splash'),
          );
        }
      } catch {
        // Cross-origin: allow load
      }
    }

    attachIframeBridge();

    // 若已收到客户端真就绪握手或 DOM 已实际渲染首屏业务视图，立刻揭罩（零人为延迟）
    if (handshakeReadyRef.current || domLooksRendered) {
      if (loadFallbackTimerRef.current !== null) {
        window.clearTimeout(loadFallbackTimerRef.current);
        loadFallbackTimerRef.current = null;
      }
      setSlowNetwork(false);
      setAutoRetryCount(0);
      setIframeReady(true);
      return;
    }

    // 兜底：等待客户端 Vue 首屏组件渲染并发送 mini-hbut-demo:ready 握手；
    // 若运行旧版演示包或 postMessage 未到达，则最多 1800ms 后自动揭罩（不阻塞可用性）
    if (loadFallbackTimerRef.current !== null) {
      window.clearTimeout(loadFallbackTimerRef.current);
    }
    loadFallbackTimerRef.current = window.setTimeout(() => {
      loadFallbackTimerRef.current = null;
      if (status === 'static-vue') {
        try {
          const doc = iframeRef.current?.contentDocument;
          if (doc && !doc.getElementById('app')) return;
          const immediateTheme = readIframeChromeTheme(doc);
          if (immediateTheme) setChromeTheme(immediateTheme);
        } catch {
          // ignore
        }
      }
      attachIframeBridge();
      setSlowNetwork(false);
      setAutoRetryCount(0);
      setIframeReady(true);
    }, 1800);
  }, [status, markUnavailable, attachIframeBridge]);

  const handleManualReload = useCallback(() => {
    cancelProgrammaticScroll();
    if (loadFallbackTimerRef.current !== null) {
      window.clearTimeout(loadFallbackTimerRef.current);
      loadFallbackTimerRef.current = null;
    }
    if (autoRetryBackoffTimerRef.current !== null) {
      window.clearTimeout(autoRetryBackoffTimerRef.current);
      autoRetryBackoffTimerRef.current = null;
    }
    if (status === 'unavailable' || status === 'probing') {
      setProbeNonce((n) => n + 1);
      return;
    }
    handshakeReadyRef.current = false;
    pendingViewRef.current = null;
    reloadSeqRef.current += 1;
    setSlowNetwork(false);
    setAutoRetryCount(0);
    setIframeReady(false);
    setIframeSrc(buildRetryUrl(activeViewRef.current, reloadSeqRef.current));
  }, [status, cancelProgrammaticScroll]);

  const handleReset = useCallback(() => {
    cancelProgrammaticScroll();
    if (loadFallbackTimerRef.current !== null) {
      window.clearTimeout(loadFallbackTimerRef.current);
      loadFallbackTimerRef.current = null;
    }
    if (autoRetryBackoffTimerRef.current !== null) {
      window.clearTimeout(autoRetryBackoffTimerRef.current);
      autoRetryBackoffTimerRef.current = null;
    }
    if (status === 'unavailable' || status === 'probing') {
      setProbeNonce((n) => n + 1);
      return;
    }
    handshakeReadyRef.current = false;
    pendingViewRef.current = null;
    reloadSeqRef.current += 1;
    setSlowNetwork(false);
    setAutoRetryCount(0);
    setIframeReady(false);
    lastSyncedViewRef.current = 'home';
    setIframeSrc(buildRetryUrl('home', reloadSeqRef.current));
    if (activeViewRef.current !== 'home') {
      skipNextForwardSyncRef.current = true;
      onSelectViewRef.current('home');
    }
  }, [status, cancelProgrammaticScroll]);

  const handleCopyCommand = useCallback((cmd: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(cmd).catch(() => undefined);
    }
    setCopiedCmd(cmd);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopiedCmd(null);
    }, 1600);
  }, []);

  /* ---------- Scaling Geometry (Zero Overflow Down to 320px + Exact Hero & Tablet Sizing) ---------- */
  const metrics = useMemo(() => {
    const preset = LOGICAL_VIEWPORT[viewportMode];
    const maxInnerWidth =
      viewportMode === 'phone'
        ? heroMode
          ? viewportWidth < 768
            ? 264
            : 296
          : 332
        : heroMode
          ? 684
          : 768;

    // On Hero lg+: in phone mode respect 3-column constellation spacing;
    // in wide (平板) mode rails tuck away cleanly so the tablet has full center room.
    const safeOuterBudget =
      heroMode && viewportWidth >= 1024
        ? viewportMode === 'wide'
          ? Math.max(320, Math.min(viewportWidth - 112, 728))
          : Math.max(260, viewportWidth - (viewportWidth >= 1280 ? 592 : 536))
        : Math.max(180, Math.min(hostWidth, viewportWidth - 24));

    const availableInner = Math.max(156, safeOuterBudget - preset.bezelPad * 2 - 2);
    let targetInner = Math.min(availableInner, maxInnerWidth);

    // Keep desktop Hero & sticky stage comfortably within 100svh even on 720p laptops,
    // and ensure mobile Hero fits Director Bar + Phone + 2x4 module grid cleanly above bottom HUD.
    if (heroMode && viewportWidth >= 1024) {
      const verticalReserve = compactControls ? 152 : viewportMode === 'wide' ? 220 : 210;
      const maxInnerHeight = Math.max(420, viewportHeight - verticalReserve);
      const widthByHeight = (maxInnerHeight / preset.height) * preset.width;
      targetInner = Math.min(targetInner, widthByHeight);
    } else if (heroMode && viewportWidth < 768) {
      const maxMobileInnerHeight = Math.max(350, viewportHeight - 382);
      const widthByHeight = (maxMobileInnerHeight / preset.height) * preset.width;
      targetInner = Math.min(targetInner, widthByHeight);
    }

    const scale = Math.min(1, targetInner / preset.width);
    const renderedWidth = Math.floor(preset.width * scale);
    const renderedHeight = Math.floor(preset.height * scale);

    return {
      logicalWidth: preset.width,
      logicalHeight: preset.height,
      bezelPad: preset.bezelPad,
      scale,
      renderedWidth,
      renderedHeight,
      // +2 accounts for the 1px border on each side with box-sizing: border-box
      outerWidth: renderedWidth + preset.bezelPad * 2 + 2,
      outerHeight: renderedHeight + preset.bezelPad * 2 + 2,
    };
  }, [viewportMode, heroMode, compactControls, hostWidth, viewportWidth, viewportHeight]);

  const showLiveIframe = (status === 'static-vue' || status === 'hmr-vue') && Boolean(iframeSrc);
  const showLoadingVeil = status === 'probing' || (showLiveIframe && !iframeReady);
  const isPhone = viewportMode === 'phone';
  const statusInkClass = chromeTheme.isDark ? 'text-white/92' : 'text-slate-900/90';

  return (
    <div
      ref={hostRef}
      className="pointer-events-none relative flex w-full min-w-0 max-w-full flex-col items-center"
    >
      {/* Floating Docked Chapter Badge Above Phone (Zero Layout Shift via Absolute Anchor) */}
      <div
        aria-live="polite"
        aria-hidden={!activeBadgeLabel}
        className={clsx(
          'pointer-events-none absolute bottom-[calc(100%+12px)] left-1/2 z-30 -translate-x-1/2 whitespace-nowrap transition-all duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
          activeBadgeLabel ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0',
        )}
      >
        <div className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-[#14181f]/78 px-3.5 py-1.5 font-mono text-[11.5px] font-medium tracking-[0.06em] text-white shadow-[0_14px_32px_rgba(10,14,22,0.36)] backdrop-blur-md">
          <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
          <span className="text-white/60 uppercase">LIVE VIEW ·</span>
          <span className="text-white">{activeBadgeLabel}</span>
        </div>
      </div>

      {/* Titanium Hardware Device Shell — Silky 560ms Morph Between Phone & Tablet */}
      <div
        ref={shellRef}
        data-hero-phone-stage={heroMode ? 'true' : undefined}
        style={{
          width: `${metrics.outerWidth}px`,
          height: `${metrics.outerHeight}px`,
          padding: `${metrics.bezelPad}px`,
        }}
        className={clsx(
          'pointer-events-auto relative max-w-full border border-white/25 bg-gradient-to-b from-[#232936] via-[#151923] to-[#10131b] transition-[width,height,padding,border-radius,box-shadow] duration-[560ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform',
          heroMode
            ? 'shadow-[0_32px_76px_-18px_rgba(10,14,22,0.52),0_0_48px_-10px_rgba(255,255,255,0.28),inset_0_0_0_1px_rgba(255,255,255,0.14)]'
            : 'shadow-[0_28px_72px_rgba(0,0,0,0.55),inset_0_0_0_1px_rgba(255,255,255,0.1)]',
          isPhone ? 'rounded-[44px]' : 'rounded-[24px]',
        )}
      >
        {/* Subtle Titanium Side Hardware Keys (Smoothly Fade Out in Tablet Mode) */}
        <span
          aria-hidden="true"
          className={clsx(
            'pointer-events-none absolute top-28 -right-[2.5px] h-14 w-[3px] rounded-r bg-[#363e4f] transition-[opacity,transform] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
            isPhone ? 'scale-y-100 opacity-100' : 'scale-y-50 opacity-0',
          )}
        />
        <span
          aria-hidden="true"
          className={clsx(
            'pointer-events-none absolute top-24 -left-[2.5px] h-8 w-[3px] rounded-l bg-[#363e4f] transition-[opacity,transform] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
            isPhone ? 'scale-y-100 opacity-100' : 'scale-y-50 opacity-0',
          )}
        />
        <span
          aria-hidden="true"
          className={clsx(
            'pointer-events-none absolute top-36 -left-[2.5px] h-8 w-[3px] rounded-l bg-[#363e4f] transition-[opacity,transform] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
            isPhone ? 'scale-y-100 opacity-100' : 'scale-y-50 opacity-0',
          )}
        />

        {/* Inner Scaled Real Vue 3 Screen Viewport */}
        <div
          data-lenis-prevent=""
          style={{
            width: `${metrics.renderedWidth}px`,
            height: `${metrics.renderedHeight}px`,
            backgroundColor: chromeTheme.topBg,
          }}
          className={clsx(
            'relative overflow-hidden shadow-[inset_0_0_0_1px_rgba(15,23,42,0.08)] transition-[width,height,border-radius,background-color] duration-[560ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
            isPhone ? 'rounded-[34px]' : 'rounded-[14px]',
          )}
        >
          {/* Scaled Logical Hardware Flex Column: Top Safe Area + Unobstructed Real Iframe + Bottom Safe Area */}
          {showLiveIframe ? (
            <div
              style={{
                width: `${metrics.logicalWidth}px`,
                height: `${metrics.logicalHeight}px`,
                transform: `scale(${metrics.scale})`,
                transformOrigin: 'top left',
                backgroundColor: chromeTheme.topBg,
              }}
              className={clsx(
                'absolute top-0 left-0 z-20 flex flex-col overflow-hidden transition-[width,height,transform,opacity,background-color] duration-[560ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
                iframeReady ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
              )}
            >
              {/* Region 1: Top Physical Safe-Area Status Bar + Dynamic Island (Phone 46px / Tablet 30px) */}
              <div
                aria-hidden="true"
                style={{ backgroundColor: chromeTheme.topBg }}
                className={clsx(
                  'relative w-full shrink-0 select-none overflow-hidden transition-[height,opacity,background-color,color] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
                  statusInkClass,
                  isPhone ? 'h-[46px]' : 'h-[30px]',
                )}
              >
                {/* Phone Status Bar + Genuine Dynamic Island */}
                <div
                  className={clsx(
                    'absolute inset-0 grid grid-cols-[1fr_auto_1fr] items-center px-6 transition-opacity duration-[320ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
                    isPhone ? 'opacity-100' : 'pointer-events-none opacity-0',
                  )}
                >
                  {/* Left: Crisp iOS Time */}
                  <span className="justify-self-start pl-1 text-[13px] font-semibold leading-none tracking-tight tabular-nums">
                    09:41
                  </span>

                  {/* Center: Dedicated Dynamic Island Capsule Inside Top 46px Safe Area */}
                  <div className="relative flex h-[27px] w-[106px] items-center justify-end rounded-full border border-white/[0.08] bg-[#05070c] pr-2.5 shadow-[inset_0_1px_2px_rgba(255,255,255,0.06),0_1px_4px_rgba(0,0,0,0.45)]">
                    <span className="flex size-[11px] items-center justify-center rounded-full bg-[#0b1224] ring-1 ring-white/10">
                      <span className="size-[4.5px] rounded-full bg-[radial-gradient(circle_at_35%_35%,#6da0ff_0%,#1c2e59_55%,#070c18_100%)]" />
                    </span>
                  </div>

                  {/* Right: Inline SVG Cellular Bars, Wi-Fi & 100% Battery */}
                  <div className="flex items-center justify-self-end gap-[5px] pr-0.5">
                    {/* Cellular Signal Bars */}
                    <svg
                      width="16"
                      height="11"
                      viewBox="0 0 16 11"
                      fill="none"
                      className="shrink-0"
                    >
                      <rect x="0.5" y="7.5" width="2.6" height="3.5" rx="0.9" fill="currentColor" />
                      <rect x="4.5" y="5.5" width="2.6" height="5.5" rx="0.9" fill="currentColor" />
                      <rect x="8.5" y="3" width="2.6" height="8" rx="0.9" fill="currentColor" />
                      <rect x="12.5" y="0.5" width="2.6" height="10.5" rx="0.9" fill="currentColor" />
                    </svg>

                    {/* Wi-Fi Arcs */}
                    <svg
                      width="14"
                      height="11"
                      viewBox="0 0 15 11"
                      fill="none"
                      className="shrink-0"
                    >
                      <path
                        d="M1.1 3.7C4.7 0.7 10.3 0.7 13.9 3.7"
                        stroke="currentColor"
                        strokeWidth="1.45"
                        strokeLinecap="round"
                      />
                      <path
                        d="M3.5 6.3C5.8 4.4 9.2 4.4 11.5 6.3"
                        stroke="currentColor"
                        strokeWidth="1.45"
                        strokeLinecap="round"
                      />
                      <circle cx="7.5" cy="9.2" r="1.25" fill="currentColor" />
                    </svg>

                    {/* Battery 100% */}
                    <svg
                      width="24"
                      height="11.5"
                      viewBox="0 0 25 12"
                      fill="none"
                      className="shrink-0"
                    >
                      <rect
                        x="0.75"
                        y="1"
                        width="20.5"
                        height="10"
                        rx="2.8"
                        stroke="currentColor"
                        strokeOpacity="0.45"
                        strokeWidth="1.1"
                      />
                      <rect
                        x="2.4"
                        y="2.6"
                        width="17.2"
                        height="6.8"
                        rx="1.5"
                        fill="currentColor"
                      />
                      <path
                        d="M22.8 4.2C23.5 4.4 23.9 5.1 23.9 6C23.9 6.9 23.5 7.6 22.8 7.8V4.2Z"
                        fill="currentColor"
                        fillOpacity="0.55"
                      />
                    </svg>
                  </div>
                </div>

                {/* Tablet / iPadOS Minimal Top Bar (Wide Mode) */}
                <div
                  className={clsx(
                    'absolute inset-0 flex items-center justify-between px-4 transition-opacity duration-[320ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
                    !isPhone ? 'opacity-100' : 'pointer-events-none opacity-0',
                  )}
                >
                  <div className="flex items-center gap-1.5">
                    <span className="size-[8px] rounded-full bg-current opacity-35" />
                    <span className="size-[8px] rounded-full bg-current opacity-25" />
                    <span className="size-[8px] rounded-full bg-current opacity-18" />
                  </div>
                  <span className="font-mono text-[11px] font-medium tracking-[0.06em] opacity-75">
                    Mini-HBUT · 平板视图
                  </span>
                  <span className="text-[11.5px] font-semibold tracking-tight tabular-nums opacity-80">
                    09:41
                  </span>
                </div>
              </div>

              {/* Region 2: 100% Unobstructed Real apps/client Vue 3 Iframe (390×776 Phone / 768×600 Tablet) */}
              <div className="relative min-h-0 w-full flex-1 overflow-hidden">
                <iframe
                  ref={iframeRef}
                  src={iframeSrc}
                  title="Mini-HBUT 1:1 真实客户端演示"
                  sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups-to-escape-sandbox"
                  loading="eager"
                  referrerPolicy="no-referrer"
                  allow="clipboard-write"
                  onLoad={handleIframeLoad}
                  onError={() => markUnavailable('timeout')}
                  style={{ backgroundColor: chromeTheme.topBg }}
                  className="h-full w-full border-0"
                />
              </div>

              {/* Region 3: Bottom Home-Indicator Safe Area (Phone 22px / Tablet 10px Minimal Chin) */}
              <div
                aria-hidden="true"
                style={{ backgroundColor: chromeTheme.bottomBg }}
                className={clsx(
                  'relative flex w-full shrink-0 items-center justify-center transition-[height,opacity,background-color] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
                  isPhone ? 'h-[22px]' : 'h-[10px]',
                )}
              >
                <span
                  className={clsx(
                    'h-[4.5px] w-[128px] rounded-full transition-[opacity,transform,background-color] duration-[320ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
                    chromeTheme.isDark ? 'bg-white/35' : 'bg-slate-900/25',
                    isPhone ? 'scale-x-100 opacity-100' : 'scale-x-75 opacity-0',
                  )}
                />
              </div>
            </div>
          ) : null}

          {/* Whisper-Light Frosted Glass-Sheen Shimmer During Phone <-> Tablet Morph */}
          <div
            aria-hidden="true"
            className={clsx(
              'pointer-events-none absolute inset-0 z-[28] bg-[linear-gradient(125deg,rgba(255,255,255,0.44)_0%,rgba(218,233,255,0.22)_48%,rgba(255,255,255,0.36)_100%)] backdrop-blur-[2px] transition-opacity duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
              morphing ? 'opacity-25' : 'opacity-0',
            )}
          />

          {/* Minimal Igloo Frosted Loading Veil (Probing / Booting Real Vue 3 Client) */}
          {showLoadingVeil ? (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-gradient-to-b from-[#d8dfe9]/95 via-[#e5eaf1]/96 to-[#eef2f7]/98 px-6 text-center backdrop-blur-md">
              <div className="relative flex size-14 items-center justify-center rounded-2xl border border-white/80 bg-white/75 shadow-[0_12px_32px_-8px_rgba(20,24,31,0.18)] backdrop-blur-md">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={withBase('/icon.svg')}
                  alt=""
                  width={34}
                  height={34}
                  className="size-[34px] rounded-[7px]"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-1.5 animate-spin rounded-[20px] border border-transparent border-t-[#14181f]/35 border-r-[#14181f]/15 [animation-duration:2.2s]"
                />
              </div>
              <p className="mt-4 text-[13.5px] font-medium text-[#1c222d] sm:text-[12.5px]">
                {slowNetwork
                  ? '网络较慢，正在加载真实客户端预览…'
                  : '正在加载 1:1 真实 Mini-HBUT 客户端…'}
              </p>
              <p className="mt-1.5 font-mono text-[11px] tracking-[0.14em] text-[#5c6574] uppercase sm:text-[10px]">
                {slowNetwork && autoRetryCount > 0
                  ? `RETRYING ${autoRetryCount}/${MAX_AUTO_RETRIES} // PLEASE WAIT`
                  : status === 'hmr-vue'
                    ? 'VITE HMR // APPS/CLIENT'
                    : 'VUE 3 // LIVE PREVIEW'}
              </p>
              {slowNetwork ? (
                <button
                  type="button"
                  onClick={handleManualReload}
                  className="mt-4 inline-flex min-h-[34px] cursor-pointer items-center justify-center gap-1.5 rounded-full border border-[#14181f]/18 bg-white/85 px-4 py-1.5 text-[12px] font-medium text-[#14181f] shadow-[0_6px_18px_rgba(20,24,31,0.1)] transition hover:border-[#14181f]/35 hover:bg-white"
                >
                  <RefreshCw size={12} />
                  <span>重新加载</span>
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Unavailable Fallback: Dev Sync Card ONLY on localhost / HMR; Clean Visitor Retry Card Online */}
          {status === 'unavailable' ? (
            isDevGuideEligible ? (
              <div className="absolute inset-0 z-30 flex flex-col justify-center overflow-y-auto bg-gradient-to-b from-[#232936] via-[#181d27] to-[#12161f] px-4 pt-9 pb-5 text-white">
                <div className="rounded-2xl border border-white/15 bg-white/[0.06] p-4 shadow-[0_18px_40px_rgba(0,0,0,0.35)] backdrop-blur-xl">
                  <div className="flex items-center gap-2.5">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-white/10">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={withBase('/icon.svg')}
                        alt=""
                        width={22}
                        height={22}
                        className="size-[22px] rounded-[5px]"
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="font-mono text-[10.5px] tracking-[0.14em] text-white/55 uppercase sm:text-[9.5px]">
                        {'/// APP-DEMO SYNC'}
                      </p>
                      <h2 className="truncate text-[14.5px] font-semibold text-white sm:text-[13.5px]">
                        待同步真实客户端演示包
                      </h2>
                    </div>
                  </div>

                  <p className="mt-3 text-[13px] leading-[1.65] text-white/80 sm:text-[11.5px] sm:leading-[1.6]">
                    官网直接嵌入{' '}
                    <code className="rounded bg-white/10 px-1 py-0.5 font-mono text-[12px] text-white sm:text-[10.5px]">
                      apps/client
                    </code>{' '}
                    真实 Vue 3 软件页面（不绘制假界面），重启 dev 或运行同步命令后即可 1:1 呈现并与
                    PR/更新实时同步：
                  </p>

                  <div className="mt-3 space-y-2">
                    {SYNC_COMMANDS.map((item) => {
                      const copied = copiedCmd === item.cmd;
                      return (
                        <button
                          key={item.cmd}
                          type="button"
                          onClick={() => handleCopyCommand(item.cmd)}
                          className="group block w-full cursor-pointer rounded-xl border border-white/12 bg-black/35 px-3 py-2 text-left transition hover:border-white/30 hover:bg-black/50"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <code className="font-mono text-[12.5px] font-medium text-emerald-300 sm:text-[11.5px]">
                              {item.cmd}
                            </code>
                            <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-white/55 group-hover:text-white/90 sm:text-[10px]">
                              {copied ? (
                                <>
                                  <Check size={12} className="text-emerald-300" />
                                  <span className="text-emerald-300">已复制</span>
                                </>
                              ) : (
                                <Copy size={12} />
                              )}
                            </span>
                          </div>
                          <span className="mt-1 block text-[12px] leading-snug text-white/60 sm:text-[10.5px]">
                            {item.hint}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => setProbeNonce((n) => n + 1)}
                    className="mt-3.5 inline-flex min-h-[38px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/25 bg-white/12 px-3 py-2 font-mono text-[12.5px] font-medium text-white transition hover:border-white/40 hover:bg-white/20 sm:text-[11.5px]"
                  >
                    <RefreshCw size={13} />
                    <span>重新检测真实客户端</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-gradient-to-b from-[#232936] via-[#181d27] to-[#12161f] px-5 text-center text-white">
                <div className="w-full max-w-[260px] rounded-2xl border border-white/15 bg-white/[0.06] p-5 shadow-[0_18px_40px_rgba(0,0,0,0.35)] backdrop-blur-xl">
                  <div className="mx-auto flex size-12 items-center justify-center rounded-2xl border border-white/20 bg-white/10">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={withBase('/icon.svg')}
                      alt=""
                      width={26}
                      height={26}
                      className="size-[26px] rounded-[6px]"
                    />
                  </div>
                  <h2 className="mt-3.5 text-[14.5px] font-semibold text-white">
                    {unavailableReason === 'missing' ? '预览暂时不可用' : '预览加载超时'}
                  </h2>
                  <p className="mt-2 text-[12.5px] leading-[1.65] text-white/75">
                    {unavailableReason === 'missing'
                      ? '真实客户端预览暂不可用，请稍后重新加载'
                      : '真实客户端预览加载超时，请检查网络后重试'}
                  </p>
                  <button
                    type="button"
                    onClick={handleManualReload}
                    className="mt-4 inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/30 bg-white/16 px-4 py-2.5 text-[13px] font-medium text-white shadow-[0_8px_24px_rgba(0,0,0,0.28)] transition hover:border-white/45 hover:bg-white/24"
                  >
                    <RefreshCw size={14} />
                    <span>重新加载</span>
                  </button>
                </div>
              </div>
            )
          ) : null}
        </div>
      </div>

      {/* Slim Frosted Control Bar Underneath the Phone */}
      <div className="pointer-events-auto mt-3 flex w-full max-w-[460px] flex-wrap items-center justify-center gap-2 px-1">
        {/* Live Sync Status Badge */}
        <div className="inline-flex min-h-[34px] max-w-full items-center gap-1.5 rounded-full border border-white/25 bg-[#14181f]/74 px-3.5 py-1.5 font-mono text-[12.5px] font-medium text-white/95 shadow-[0_10px_28px_rgba(10,14,22,0.28)] backdrop-blur-md sm:text-[11.5px]">
          {status === 'hmr-vue' ? (
            <>
              <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
              <span>{compactControls ? 'Vite HMR 实时同步' : 'Vite HMR 实时同步中'}</span>
            </>
          ) : status === 'static-vue' ? (
            <>
              <span className="size-1.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.65)]" />
              <span>{compactControls ? 'Vue 3 真实客户端' : 'Vue 3 真实客户端 · 同源运行'}</span>
            </>
          ) : status === 'probing' ? (
            <>
              <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-sky-300 shadow-[0_0_6px_rgba(125,211,252,0.7)]" />
              <span>正在连接真实客户端…</span>
            </>
          ) : (
            <>
              <span className="size-1.5 shrink-0 rounded-full bg-amber-300 shadow-[0_0_6px_rgba(252,211,77,0.6)]" />
              <span>{isDevGuideEligible ? '等待同步 app-demo' : '预览加载超时'}</span>
            </>
          )}
        </div>

        {/* Phone / Tablet Morph Switch (Hidden on < md and hidden when docked in compactControls) */}
        {!compactControls ? (
          <div
            role="group"
            aria-label="预览设备切换"
            className="hidden min-h-[34px] items-center rounded-full border border-white/25 bg-[#14181f]/74 p-0.5 font-mono text-[11.5px] text-white/80 shadow-[0_10px_28px_rgba(10,14,22,0.28)] backdrop-blur-md md:inline-flex"
          >
            <button
              type="button"
              onClick={() => setViewportMode('phone')}
              aria-pressed={isPhone}
              className={clsx(
                'inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors duration-200',
                isPhone ? 'bg-white/22 text-white' : 'hover:text-white',
              )}
            >
              <Smartphone size={12} />
              <span>手机</span>
            </button>
            <button
              type="button"
              onClick={() => setViewportMode('wide')}
              aria-pressed={!isPhone}
              className={clsx(
                'hidden cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors duration-200 md:inline-flex',
                !isPhone ? 'bg-white/22 text-white' : 'hover:text-white',
              )}
            >
              <Tablet size={12} />
              <span>平板</span>
            </button>
          </div>
        ) : null}

        {/* Reset / Re-detect Button */}
        <button
          type="button"
          onClick={handleReset}
          aria-label={status === 'unavailable' ? '重新加载真实客户端' : '重置演示页面'}
          className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-full border border-white/25 bg-[#14181f]/74 px-3 py-1.5 font-mono text-[12.5px] font-medium text-white/90 shadow-[0_10px_28px_rgba(10,14,22,0.28)] backdrop-blur-md transition hover:border-white/40 hover:bg-[#14181f]/88 hover:text-white sm:text-[11.5px]"
        >
          <RotateCcw size={12} className={clsx(status === 'probing' && 'animate-spin')} />
          <span>重置</span>
        </button>
      </div>
    </div>
  );
}
