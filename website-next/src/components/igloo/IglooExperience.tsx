'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { ArrowUpRight } from 'lucide-react';
import { useDeviceTier } from '@/components/hero/stage/useDeviceTier';
import HeroAutoDirector from '@/components/igloo/HeroAutoDirector';
import IglooFallbackBackdrop from '@/components/igloo/IglooFallbackBackdrop';
import IglooHud from '@/components/igloo/IglooHud';
import IglooPreloader from '@/components/igloo/IglooPreloader';
import type {
  IglooLoadStage,
  IglooReadyReason,
  IglooWorldCanvasProps,
} from '@/components/igloo/IglooWorldCanvas';
import LivePhoneViewport, {
  type LivePhoneIframeControl,
  type ViewportPreset,
} from '@/components/igloo/LivePhoneViewport';
import { dispatchPrefetchRelease, markHeroMeasured, scrollToId } from '@/components/SmoothScroll';
import { IGLOO_STRUCTURES, type IglooStructureItem } from '@/content/home';
import { buildLiveAppHash, subscribeLiveAppView, type LiveAppViewId } from '@/lib/liveApp';

/** 首屏 3D 场景等待硬超时上限（6s–8s 区间，防止弱网/资源阻断永久死锁） */
const PRELOADER_HARD_TIMEOUT_MS = 7000;

const LOAD_STAGE_LABELS: Record<IglooLoadStage, string> = {
  'bundle-loaded': '初始化 3D 空间',
  'canvas-ready': '建立 WebGL 渲染管线',
  'sculpture-built': '构建 3D 物理模型',
  'terrain-built': '构建冰川地形与氛围',
  'scene-mounted': '准备首帧渲染',
  'first-frame': '场景就绪',
  fallback: '场景就绪',
};

const SCRAMBLE_GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/_';

// SSR 安全布局副作用：客户端在首帧 paint 前同步判定桌面/移动端断点，减少 iframe 延迟挂载
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

type StageIndex = 0 | 1 | 2 | 3;
type LayerStageIndex = 1 | 2 | 3;

type HeroConstellationNode = {
  id: LiveAppViewId;
  code: string;
  label: string;
  shortLabel: string;
};

type LayerSubView = {
  id: LiveAppViewId;
  label: string;
};

const HERO_LEFT_NODES: readonly HeroConstellationNode[] = [
  { id: 'home', code: '01', label: '首页仪表盘', shortLabel: '首页' },
  { id: 'schedule', code: '02', label: '周视图课表', shortLabel: '课表' },
  { id: 'grades', code: '03', label: '成绩与绩点', shortLabel: '成绩' },
  { id: 'exams', code: '04', label: '考试安排', shortLabel: '考试' },
];

const HERO_RIGHT_NODES: readonly HeroConstellationNode[] = [
  { id: 'electricity', code: '05', label: '宿舍电费', shortLabel: '电费' },
  { id: 'classroom', code: '06', label: '空教室速查', shortLabel: '空教室' },
  { id: 'campus_code', code: '07', label: '校园码', shortLabel: '校园码' },
  { id: 'ranking', code: '08', label: '学业与排名', shortLabel: '排名' },
];

const HERO_ALL_NODES: readonly HeroConstellationNode[] = [...HERO_LEFT_NODES, ...HERO_RIGHT_NODES];

const LAYER_SUB_VIEWS: Record<LayerStageIndex, readonly LayerSubView[]> = {
  1: [
    { id: 'schedule', label: '周视图课表' },
    { id: 'home', label: '首页仪表盘' },
    { id: 'classroom', label: '空教室速查' },
  ],
  2: [
    { id: 'grades', label: '成绩与绩点' },
    { id: 'exams', label: '考试安排' },
  ],
  3: [
    { id: 'electricity', label: '宿舍电费' },
    { id: 'campus_code', label: '校园码' },
    { id: 'notifications', label: '通知中心' },
  ],
};

const LAYER_DEFAULT_VIEW: Record<LayerStageIndex, LiveAppViewId> = {
  1: 'schedule',
  2: 'grades',
  3: 'electricity',
};

const VIEW_DISPLAY_LABELS: Record<LiveAppViewId, string> = {
  home: '首页仪表盘',
  schedule: '周视图课表',
  grades: '成绩与绩点',
  exams: '考试安排',
  electricity: '宿舍电费',
  classroom: '空教室速查',
  notifications: '通知中心',
  campus_code: '校园码',
  ranking: '学业与排名',
  settings: '设置中心',
};

function isElementLightBackground(el: HTMLElement | null): boolean {
  if (!el || typeof window === 'undefined') return false;
  const bg = window.getComputedStyle(el).backgroundColor;
  const match = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(bg);
  if (!match) return false;
  const alpha = match[4] !== undefined ? Number(match[4]) : 1;
  if (alpha < 0.5) return false;
  const lum = (Number(match[1]) * 299 + Number(match[2]) * 587 + Number(match[3]) * 114) / 1000;
  return lum > 195;
}

/** 首屏左右 Igloo 星座轨道节点（带指向中央真实手机的极细准星引线） */
function HeroConstellationButton({
  node,
  side,
  active,
  hidden,
  onSelect,
}: {
  node: HeroConstellationNode;
  side: 'left' | 'right';
  active: boolean;
  hidden: boolean;
  onSelect: (view: LiveAppViewId) => void;
}) {
  const isLeft = side === 'left';

  const tick = (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center transition-opacity duration-300 ${
        isLeft ? 'flex-row' : 'flex-row-reverse'
      } ${active ? 'opacity-100' : 'opacity-65 group-hover:opacity-95'}`}
    >
      <span
        className={`h-px w-5 transition-all duration-300 xl:w-7 ${
          active ? 'bg-white' : 'bg-white/55 group-hover:bg-white/85'
        }`}
      />
      <span
        className={`size-1.5 rotate-45 border transition-all duration-300 ${
          active
            ? 'border-white bg-white shadow-[0_0_10px_rgba(255,255,255,0.95)]'
            : 'border-white/75 bg-[#14181f]/40 group-hover:border-white'
        }`}
      />
    </span>
  );

  return (
    <button
      type="button"
      data-hero-node={node.id}
      onClick={() => onSelect(node.id)}
      aria-pressed={active}
      tabIndex={hidden ? -1 : undefined}
      className={`group flex w-full cursor-pointer items-center gap-2 focus-visible:outline-white ${
        hidden ? 'pointer-events-none' : 'pointer-events-auto'
      } ${isLeft ? 'justify-end text-right' : 'justify-start text-left'}`}
    >
      {!isLeft ? tick : null}

      <span
        data-hero-node-pill="true"
        className={`inline-flex items-center gap-2 rounded-[8px] border px-3 py-1.5 font-mono text-[11.5px] tracking-[0.06em] whitespace-nowrap transition-all duration-300 ease-[var(--ease-lusion)] ${
          active
            ? 'border-white/35 bg-[#14181f]/55 text-white shadow-[0_12px_28px_rgba(14,18,26,0.32),0_0_22px_rgba(255,255,255,0.14)] backdrop-blur-md'
            : 'border-white/15 bg-[#14181f]/18 text-white/90 backdrop-blur-sm hover:border-white/30 hover:bg-[#14181f]/38 hover:text-white'
        }`}
      >
        {isLeft ? (
          <>
            <span
              aria-hidden="true"
              className={`text-[12px] leading-none transition-transform duration-300 group-hover:scale-110 ${
                active ? 'text-white' : 'text-white/70'
              }`}
            >
              +
            </span>
            <span className={`tabular-nums ${active ? 'text-white/90' : 'text-white/65'}`}>
              {node.code}
            </span>
            <span className="font-sans text-[12.5px] font-medium tracking-normal">{node.label}</span>
          </>
        ) : (
          <>
            <span className="font-sans text-[12.5px] font-medium tracking-normal">{node.label}</span>
            <span className={`tabular-nums ${active ? 'text-white/90' : 'text-white/65'}`}>
              {node.code}
            </span>
            <span
              aria-hidden="true"
              className={`text-[12px] leading-none transition-transform duration-300 group-hover:scale-110 ${
                active ? 'text-white' : 'text-white/70'
              }`}
            >
              +
            </span>
          </>
        )}
      </span>

      {isLeft ? tick : null}
    </button>
  );
}

/** Igloo 几何折线引线 + 菱形准星节点（指向对侧实机视口与冰川竖井中轴） */
function LeaderLine({ side, active }: { side: 'left' | 'right'; active: boolean }) {
  const pointsLeft = side === 'right';
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none hidden w-24 shrink-0 items-center transition-opacity duration-500 lg:flex xl:w-32 ${
        pointsLeft ? 'justify-end' : 'justify-start'
      } ${active ? 'opacity-100' : 'opacity-45'}`}
    >
      <svg
        viewBox="0 0 128 36"
        fill="none"
        className={`h-9 w-full overflow-visible ${pointsLeft ? '' : '-scale-x-100'}`}
      >
        <polygon
          points="8,12 14,18 8,24 2,18"
          stroke="rgba(255,255,255,0.9)"
          strokeWidth="1"
          fill={active ? 'rgba(52,211,153,0.28)' : 'rgba(20,24,31,0.35)'}
        />
        <circle cx="8" cy="18" r="1.85" fill="#ffffff" />
        <polyline
          points="14,18 42,18 54,10 128,10"
          stroke={active ? 'rgba(255,255,255,0.72)' : 'rgba(255,255,255,0.45)'}
          strokeWidth="1"
          strokeDasharray="2 3"
        />
        <circle cx="126" cy="10" r="2" fill="rgba(255,255,255,0.8)" />
      </svg>
    </div>
  );
}

export default function IglooExperience({ tailSections }: { tailSections: ReactNode }) {
  const scrollProgressRef = useRef<number>(0);
  const spatialRef = useRef<HTMLDivElement>(null);
  const heroSectionRef = useRef<HTMLElement>(null);
  const layerArticleRefs = useRef<Array<HTMLElement | null>>([null, null, null]);
  const darkTailRef = useRef<HTMLDivElement>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);

  // 设备图形档位与首屏 3D 物理模型真就绪进场门控（低配/降级零 3D chunk 下载）
  const deviceTier = useDeviceTier();
  const [loadedCanvas, setLoadedCanvas] = useState<{
    Component: ComponentType<IglooWorldCanvasProps>;
  } | null>(null);
  const [canvasChunkFailed, setCanvasChunkFailed] = useState(false);
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadStageLabel, setLoadStageLabel] = useState('初始化冰川空间');
  const [sceneReady, setSceneReady] = useState(false);
  const [stageRevealed, setStageRevealed] = useState(false);
  const sceneReadyRef = useRef(false);
  const maxLoadProgressRef = useRef(0);

  const advanceLoadProgress = useCallback((progress: number, label?: string) => {
    if (sceneReadyRef.current) return;
    if (progress > maxLoadProgressRef.current) {
      maxLoadProgressRef.current = progress;
      setLoadProgress(progress);
    }
    if (label) {
      setLoadStageLabel(label);
    }
  }, []);

  const markSceneReady = useCallback((_reason: IglooReadyReason | 'timeout') => {
    if (sceneReadyRef.current) return;
    sceneReadyRef.current = true;
    maxLoadProgressRef.current = 100;
    setLoadProgress(100);
    setLoadStageLabel('场景就绪');
    setSceneReady(true);
  }, []);

  const handleCanvasLoadProgress = useCallback(
    (stage: IglooLoadStage, progress: number) => {
      advanceLoadProgress(progress, LOAD_STAGE_LABELS[stage]);
    },
    [advanceLoadProgress],
  );

  const handleCanvasSceneReady = useCallback(
    (reason: IglooReadyReason) => {
      markSceneReady(reason);
    },
    [markSceneReady],
  );

  const handleFallbackReady = useCallback(() => {
    markSceneReady('fallback');
  }, [markSceneReady]);

  const handleStageRevealed = useCallback(() => {
    setStageRevealed(true);
  }, []);

  // 7000ms 硬超时兜底：极端弱网或 3D chunk 被阻断时必然放行揭幕，绝不永久死锁
  useEffect(() => {
    if (sceneReady) return;
    const timeoutId = window.setTimeout(() => {
      markSceneReady('timeout');
    }, PRELOADER_HARD_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [sceneReady, markSceneReady]);

  // 按设备档位按需动态导入 3D 画布（tier === 'low' 零 3D chunk 下载；chunk 加载异常立即切换降级层）
  useEffect(() => {
    if (deviceTier === null) return;

    if (deviceTier === 'low') {
      advanceLoadProgress(60, '切换轻量静态空间');
      return;
    }

    if (loadedCanvas || canvasChunkFailed) return;

    let cancelled = false;
    advanceLoadProgress(22, '加载 3D 渲染引擎');

    import('./IglooWorldCanvas')
      .then((mod) => {
        if (cancelled) return;
        setLoadedCanvas({ Component: mod.default });
      })
      .catch(() => {
        if (cancelled) return;
        setCanvasChunkFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [deviceTier, loadedCanvas, canvasChunkFailed, advanceLoadProgress]);

  // 客户端媒体查询状态：保证桌面端仅在 Sticky 舞台挂载 1 台真机，移动端仅在 Hero 挂载 1 台真机（零双 iframe）
  const [isDesktop, setIsDesktop] = useState<boolean | null>(null);
  const isDesktopRef = useRef<boolean>(false);

  // 量化 HUD 状态：仅在跨越阈值时触发 React 更新，滚动主链路零卡顿
  const [heroVisible, setHeroVisible] = useState(true);
  const [scrollHintVisible, setScrollHintVisible] = useState(true);
  const [inDarkZone, setInDarkZone] = useState(false);
  const [onLightZone, setOnLightZone] = useState(false);
  const [depthMeters, setDepthMeters] = useState(0);

  // Sticky 手机跨章节承接阶段：0=Hero，1=LAYER_01(左落位)，2=LAYER_02(右落位)，3=LAYER_03(左落位)
  const [activeStage, setActiveStage] = useState<StageIndex>(0);
  const activeStageRef = useRef<StageIndex>(0);
  activeStageRef.current = activeStage;
  const prevStageRef = useRef<StageIndex>(0);
  const [stickyPhoneHovered, setStickyPhoneHovered] = useState(false);
  const stickyPhoneHoveredRef = useRef(false);
  stickyPhoneHoveredRef.current = stickyPhoneHovered;
  const [stageSettling, setStageSettling] = useState(false);
  const stageSettlingRef = useRef(false);
  stageSettlingRef.current = stageSettling;
  const stageSettleTimerRef = useRef<number | null>(null);

  // 3D 空间光环展开/收起 + 晶体脉冲事件计数
  const [exploded, setExploded] = useState(false);
  const [burstNonce, setBurstNonce] = useState(0);

  // 首屏 & Sticky 1:1 真实 Vue 3 客户端状态 + 手机/平板硬件变形模式 + 自动演示桥接
  const [activeView, setActiveView] = useState<LiveAppViewId>('home');
  const [navNonce, setNavNonce] = useState(0);
  const [viewportMode, setViewportMode] = useState<ViewportPreset>('phone');
  const heroIframeControlRef = useRef<LivePhoneIframeControl | null>(null);
  const [heroIframeReady, setHeroIframeReady] = useState(false);
  const [iframeActivityNonce, setIframeActivityNonce] = useState(0);

  // 记住 Hero 选中的视图以及各章节手动点击的子视图
  const heroViewRef = useRef<LiveAppViewId>('home');
  const layerViewOverrideRef = useRef<Partial<Record<LayerStageIndex, LiveAppViewId>>>({});
  const [layerSelectedViews, setLayerSelectedViews] = useState<
    Record<LayerStageIndex, LiveAppViewId>
  >({
    1: LAYER_DEFAULT_VIEW[1],
    2: LAYER_DEFAULT_VIEW[2],
    3: LAYER_DEFAULT_VIEW[3],
  });

  // 深色体积结构检视模态状态
  const [inspectorStructure, setInspectorStructure] = useState<IglooStructureItem | null>(null);
  const [inspectorView, setInspectorView] = useState<LiveAppViewId>('home');
  const [inspectorNonce, setInspectorNonce] = useState(0);
  const [inspectorVisible, setInspectorVisible] = useState(false);
  const [decodedCodeLine, setDecodedCodeLine] = useState('');

  // 客户端断点监听（lg: >= 1024px），hydration 安全且在首帧前尽早挂载唯一真机 iframe
  useIsomorphicLayoutEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => {
      isDesktopRef.current = mq.matches;
      setIsDesktop(mq.matches);
    };
    sync();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', sync);
      return () => mq.removeEventListener('change', sync);
    }
    mq.addListener(sync);
    return () => mq.removeListener(sync);
  }, []);

  // 通知 SmoothScroll 首屏高度已就绪，让带 #hash 的深链即时定位
  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      markHeroMeasured();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  // 清理 stageSettling 定时器
  useEffect(() => {
    return () => {
      if (stageSettleTimerRef.current !== null) {
        window.clearTimeout(stageSettleTimerRef.current);
      }
    };
  }, []);

  // 订阅跨区块实机跳转总线（触发时同步切换首屏真实客户端）
  useEffect(() => {
    return subscribeLiveAppView((view) => {
      setInspectorStructure(null);
      heroViewRef.current = view;
      setActiveView(view);
      setNavNonce((n) => n + 1);
      setBurstNonce((n) => n + 1);
    });
  }, []);

  // 被动 rAF 滚动驱动：60fps 更新 scrollProgressRef，并基于实际元素中点计算 activeStage (0|1|2|3)
  useEffect(() => {
    let rafId = 0;
    let lightSectionCache: Array<{ el: HTMLElement; light: boolean }> = [];

    const refreshSectionCache = () => {
      const candidates = Array.from(document.querySelectorAll<HTMLElement>('#about, footer'));
      lightSectionCache = candidates.map((el) => ({
        el,
        light: isElementLightBackground(el),
      }));
    };

    const measure = () => {
      rafId = 0;
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      const vh = Math.max(window.innerHeight || 1, 1);

      const spatialEl = spatialRef.current;
      const totalSpan = spatialEl ? Math.max(spatialEl.offsetHeight - vh * 0.25, vh) : vh * 3;
      const rawProgress = Math.min(Math.max(y / totalSpan, 0), 1);

      scrollProgressRef.current = rawProgress;

      const nextHero = rawProgress < 0.08;
      setHeroVisible((prev) => (prev === nextHero ? prev : nextHero));

      const nextScrollHint = rawProgress < 0.06;
      setScrollHintVisible((prev) => (prev === nextScrollHint ? prev : nextScrollHint));

      // 量化为 0.2m 步进，对应 0.0m ~ 60.0m 空间潜深
      const nextDepth = Math.round(rawProgress * 60 * 5) / 5;
      setDepthMeters((prev) => (prev === nextDepth ? prev : nextDepth));

      // 从真实 DOM 几何中点计算当前活跃章节，杜绝写死像素猜测
      const stageNodes: Array<HTMLElement | null> = [
        heroSectionRef.current,
        layerArticleRefs.current[0] ?? null,
        layerArticleRefs.current[1] ?? null,
        layerArticleRefs.current[2] ?? null,
      ];
      const viewportMid = vh * 0.5;
      let nextStage: StageIndex = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let i = 0; i < stageNodes.length; i += 1) {
        const el = stageNodes[i];
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const elMid = rect.top + rect.height * 0.5;
        const distance = Math.abs(elMid - viewportMid);
        if (distance < bestDistance) {
          bestDistance = distance;
          nextStage = i as StageIndex;
        }
      }
      setActiveStage((prev) => (prev === nextStage ? prev : nextStage));

      const darkTailEl = darkTailRef.current;
      const darkEntered = darkTailEl
        ? darkTailEl.getBoundingClientRect().top <= vh * 0.55
        : rawProgress >= 0.92;
      setInDarkZone((prev) => (prev === darkEntered ? prev : darkEntered));

      let overLight = false;
      for (let i = 0; i < lightSectionCache.length; i += 1) {
        const entry = lightSectionCache[i];
        if (!entry.light) continue;
        const rect = entry.el.getBoundingClientRect();
        if (rect.top <= 48 && rect.bottom > 48) {
          overLight = true;
          break;
        }
      }
      setOnLightZone((prev) => (prev === overLight ? prev : overLight));
    };

    const schedule = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(measure);
    };

    const handleResize = () => {
      refreshSectionCache();
      schedule();
    };

    refreshSectionCache();
    measure();
    const settleTimer = window.setTimeout(() => {
      refreshSectionCache();
      measure();
    }, 240);

    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', handleResize, { passive: true });

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  // 跨章节切换时：自动平滑切回手机形态、播放落位弹簧动效、触发 3D 晶体脉冲并自动同步真机界面
  useEffect(() => {
    if (prevStageRef.current === activeStage) return;
    prevStageRef.current = activeStage;

    setStickyPhoneHovered(false);
    setStageSettling(true);
    if (stageSettleTimerRef.current !== null) {
      window.clearTimeout(stageSettleTimerRef.current);
    }
    stageSettleTimerRef.current = window.setTimeout(() => {
      stageSettleTimerRef.current = null;
      setStageSettling(false);
    }, 780);

    if (activeStage > 0) {
      setViewportMode((prev) => (prev === 'wide' ? 'phone' : prev));
    }

    setBurstNonce((n) => n + 1);

    if (!isDesktopRef.current) return;

    const targetView: LiveAppViewId =
      activeStage === 0
        ? heroViewRef.current
        : (layerViewOverrideRef.current[activeStage] ?? LAYER_DEFAULT_VIEW[activeStage]);
    setActiveView((prev) => (prev === targetView ? prev : targetView));
  }, [activeStage]);

  const handleCloseInspector = useCallback(() => {
    setInspectorStructure(null);
    const trigger = lastFocusRef.current;
    lastFocusRef.current = null;
    if (trigger) {
      window.requestAnimationFrame(() => {
        trigger.focus({ preventScroll: true });
      });
    }
  }, []);

  // 检视器打开时：锁定背景滚轮、监听 Esc 关闭、播放入场微动画与等宽代号解码
  useEffect(() => {
    if (!inspectorStructure) {
      setInspectorVisible(false);
      return;
    }

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const enterRaf = window.requestAnimationFrame(() => {
      setInspectorVisible(true);
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleCloseInspector();
      }
    };
    document.addEventListener('keydown', onKeyDown);

    const targetText = `${inspectorStructure.code} // ${inspectorStructure.en}`;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let scrambleTimer = 0;

    if (reduced) {
      setDecodedCodeLine(targetText);
    } else {
      let frame = 0;
      const totalFrames = 14;
      setDecodedCodeLine(targetText);
      scrambleTimer = window.setInterval(() => {
        frame += 1;
        if (frame >= totalFrames) {
          setDecodedCodeLine(targetText);
          window.clearInterval(scrambleTimer);
          scrambleTimer = 0;
          return;
        }
        const revealCount = Math.floor((frame / totalFrames) * targetText.length);
        let out = '';
        for (let i = 0; i < targetText.length; i += 1) {
          const ch = targetText[i];
          if (i < revealCount || ch === ' ' || ch === '/' || ch === '&' || ch === ',') {
            out += ch;
          } else {
            out += SCRAMBLE_GLYPHS[(i * 7 + frame * 3) % SCRAMBLE_GLYPHS.length];
          }
        }
        setDecodedCodeLine(out);
      }, 28);
    }

    return () => {
      window.cancelAnimationFrame(enterRaf);
      if (scrambleTimer) window.clearInterval(scrambleTimer);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [inspectorStructure, handleCloseInspector]);

  const handleToggleExplode = useCallback(() => {
    setExploded((prev) => !prev);
    setBurstNonce((n) => n + 1);
  }, []);

  const handleViewportModeChange = useCallback((mode: ViewportPreset) => {
    setViewportMode(mode);
    setBurstNonce((n) => n + 1);
  }, []);

  // 点击首屏左右星座节点或移动端 2×4 模块网格 -> 立即切换真实 Vue 3 客户端页面
  const handleSelectView = useCallback((view: LiveAppViewId) => {
    heroViewRef.current = view;
    setActiveView(view);
    setNavNonce((n) => n + 1);
    setBurstNonce((n) => n + 1);
  }, []);

  // 首屏 Nous 自动演示导演切换（自动步进保持克制不爆破 3D 晶体；手动点击导演条点位同步触发晶体脉冲）
  const handleDirectorSelectView = useCallback((view: LiveAppViewId, source: 'auto' | 'user') => {
    heroViewRef.current = view;
    setActiveView(view);
    setNavNonce((n) => n + 1);
    if (source === 'user') {
      setBurstNonce((n) => n + 1);
    }
  }, []);

  const handleHeroIframeActivity = useCallback(() => {
    setIframeActivityNonce((n) => n + 1);
  }, []);

  const handleHeroIframeReadyChange = useCallback((ready: boolean) => {
    setHeroIframeReady(ready);
  }, []);

  // 来自真实 Vue 3 iframe 内部点击的被动反向同步（仅同步高亮与徽章，不重复派发导航）
  const handlePassivePhoneSync = useCallback((view: LiveAppViewId) => {
    if (activeStageRef.current === 0) {
      heroViewRef.current = view;
    }
    setActiveView(view);
  }, []);

  // 回到顶部首屏实机并切到指定模块
  const handleJumpTopLiveApp = useCallback((view: LiveAppViewId) => {
    lastFocusRef.current = null;
    setInspectorStructure(null);
    heroViewRef.current = view;
    setActiveView(view);
    setNavNonce((n) => n + 1);
    setBurstNonce((n) => n + 1);
    window.requestAnimationFrame(() => scrollToId('top'));
  }, []);

  const openInspector = useCallback((item: IglooStructureItem, overrideView?: LiveAppViewId) => {
    if (!lastFocusRef.current && document.activeElement instanceof HTMLElement) {
      lastFocusRef.current = document.activeElement;
    }
    setInspectorStructure(item);
    setInspectorView(overrideView ?? item.targetView);
    setInspectorNonce((n) => n + 1);
    setBurstNonce((n) => n + 1);
  }, []);

  // 点击详情卡内的实时界面子标签：桌面端直接秒切身旁 Sticky 真机；移动端直接打开 1:1 检视器至该页
  const handleSelectLayerSubView = useCallback(
    (item: IglooStructureItem, stage: LayerStageIndex, view: LiveAppViewId) => {
      layerViewOverrideRef.current[stage] = view;
      setLayerSelectedViews((prev) => (prev[stage] === view ? prev : { ...prev, [stage]: view }));
      if (isDesktopRef.current) {
        setActiveView(view);
        setNavNonce((n) => n + 1);
        setBurstNonce((n) => n + 1);
      } else {
        openInspector(item, view);
      }
    },
    [openInspector],
  );

  const handleSelectInspectorView = useCallback((view: LiveAppViewId) => {
    setInspectorView(view);
    setInspectorNonce((n) => n + 1);
  }, []);

  const handlePassiveInspectorSync = useCallback((view: LiveAppViewId) => {
    setInspectorView(view);
  }, []);

  const handleJumpDownloadFromModal = useCallback(() => {
    dispatchPrefetchRelease();
    lastFocusRef.current = null;
    setInspectorStructure(null);
    window.requestAnimationFrame(() => scrollToId('download'));
  }, []);

  // Sticky 手机在 0 / 1 / 2 / 3 四个章节的精确 3D 空间位姿与悬停展平
  const stickyPhoneTransform = useMemo(() => {
    if (activeStage === 0) {
      return 'translate3d(0, 16px, 0) rotateY(0deg) rotateZ(0deg) scale(1)';
    }
    const dockLeft = activeStage === 1 || activeStage === 3;
    const xExpr = dockLeft
      ? 'calc(-1 * clamp(190px, 21vw, 340px))'
      : 'clamp(190px, 21vw, 340px)';
    if (stickyPhoneHovered) {
      return `translate3d(${xExpr}, 0, 0) rotateY(0deg) rotateZ(0deg) scale(1)`;
    }
    return dockLeft
      ? `translate3d(${xExpr}, 0, 0) rotateY(7deg) rotateZ(-0.8deg) scale(0.95)`
      : `translate3d(${xExpr}, 0, 0) rotateY(-7deg) rotateZ(0.8deg) scale(0.95)`;
  }, [activeStage, stickyPhoneHovered]);

  const stickyPhoneTransition =
    stickyPhoneHovered && !stageSettling
      ? 'transform 340ms cubic-bezier(0.22, 1, 0.36, 1)'
      : 'transform 760ms cubic-bezier(0.22, 1.18, 0.36, 1)';

  const stickyBadgeLabel = useMemo(() => {
    if (activeStage === 0) return undefined;
    const layerCode = `LAYER_0${activeStage}`;
    const viewName = VIEW_DISPLAY_LABELS[activeView] ?? '实时预览';
    return `${layerCode} // ${viewName}`;
  }, [activeStage, activeView]);

  const hideHeroRails = activeStage > 0 || viewportMode === 'wide';
  const LoadedWorldCanvas = loadedCanvas?.Component ?? null;

  return (
    <div className="relative min-h-svh w-full overflow-x-clip bg-[#a0a5b1]">
      {/* 0. 首屏冰川真进度加载遮罩（SSR 首帧即见，严格等待 3D 物理模型或降级层首帧就绪后走完 100% 揭幕） */}
      <IglooPreloader
        targetProgress={loadProgress}
        ready={sceneReady}
        stageLabel={loadStageLabel}
        onRevealed={handleStageRevealed}
      />

      {/* 1. 固定全视口 3D 冰川雾气、雪山山脊与环绕晶体光环 WebGL 画布（低配/异常零 3D chunk 降级） */}
      {deviceTier === null ? (
        <div aria-hidden="true" className="fixed inset-0 z-0 bg-[#A0A5B1]" />
      ) : deviceTier === 'low' || canvasChunkFailed ? (
        <IglooFallbackBackdrop
          scrollProgressRef={scrollProgressRef}
          exploded={exploded}
          inspectorOpen={inspectorStructure !== null}
          onReady={handleFallbackReady}
        />
      ) : LoadedWorldCanvas ? (
        <LoadedWorldCanvas
          tier={deviceTier}
          scrollProgressRef={scrollProgressRef}
          exploded={exploded}
          inspectorOpen={inspectorStructure !== null}
          onToggleExplode={handleToggleExplode}
          burstNonce={burstNonce}
          onLoadProgress={handleCanvasLoadProgress}
          onSceneReady={handleCanvasSceneReady}
        />
      ) : sceneReady ? (
        <IglooFallbackBackdrop
          scrollProgressRef={scrollProgressRef}
          exploded={exploded}
          inspectorOpen={inspectorStructure !== null}
        />
      ) : (
        <div aria-hidden="true" className="fixed inset-0 z-0 bg-[#A0A5B1]" />
      )}

      {/* 2. 固定四角等宽空间 HUD */}
      <IglooHud
        heroVisible={heroVisible}
        scrollHintVisible={scrollHintVisible}
        inDarkZone={inDarkZone}
        onLightZone={onLightZone}
        depthMeters={depthMeters}
        exploded={exploded}
        inspectorOpen={inspectorStructure !== null}
        onToggleExplode={handleToggleExplode}
        onCloseInspector={handleCloseInspector}
      />

      {/* 3. 可滚动空间站台主链路（外层 pointer-events-none，保留周围冰川雾景点击透传） */}
      <main className="pointer-events-none relative z-10">
        {/* 空间展陈段（Station 0 + Stations 1–3）统一承接桌面端 Sticky 手机连贯动效，并于 #download 前自然释放 */}
        <div ref={spatialRef} className="relative">
          {/* Desktop (lg+) Sticky Phone Stage — 唯一一台 1:1 真实 Vue 3 客户端贯穿 Hero -> LAYER_01..03 */}
          <div
            style={{ perspective: '1400px' }}
            className="pointer-events-none sticky top-0 z-20 hidden h-[100svh] w-full items-center justify-center lg:flex"
          >
            <div
              onMouseEnter={() => {
                if (activeStageRef.current > 0) setStickyPhoneHovered(true);
              }}
              onPointerMove={() => {
                if (
                  activeStageRef.current > 0 &&
                  !stageSettlingRef.current &&
                  !stickyPhoneHoveredRef.current
                ) {
                  setStickyPhoneHovered(true);
                }
              }}
              onMouseLeave={() => setStickyPhoneHovered(false)}
              style={{
                transform: stickyPhoneTransform,
                transition: stickyPhoneTransition,
                transformStyle: 'preserve-3d',
              }}
              className="pointer-events-none relative flex flex-col items-center justify-center will-change-transform"
            >
              {/* 柔和冰川背光晕 */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-10 -z-10 rounded-full bg-[radial-gradient(circle,rgba(255,255,255,0.3)_0%,rgba(220,235,255,0.1)_44%,transparent_72%)] blur-2xl"
              />

              {isDesktop === true && !inspectorStructure ? (
                <LivePhoneViewport
                  activeView={activeView}
                  onSelectView={handlePassivePhoneSync}
                  navNonce={navNonce}
                  heroMode
                  viewportMode={viewportMode}
                  onViewportModeChange={handleViewportModeChange}
                  compactControls={activeStage > 0}
                  activeBadgeLabel={stickyBadgeLabel}
                  disableTilt={activeStage > 0}
                  onUserActivity={handleHeroIframeActivity}
                  iframeControlRef={heroIframeControlRef}
                  onIframeReadyChange={handleHeroIframeReadyChange}
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="h-[662px] w-[318px] rounded-[44px] border border-white/20 bg-gradient-to-b from-[#232936]/85 via-[#151923]/85 to-[#10131b]/85 shadow-[0_32px_76px_-18px_rgba(10,14,22,0.52)]"
                />
              )}
            </div>
          </div>

          {/* ==================== Station 0: #top & #live-app 首屏中央 1:1 真实客户端 ==================== */}
          <section
            id="top"
            ref={heroSectionRef}
            aria-label="Mini-HBUT 空间首屏与 1:1 真实客户端"
            className="relative z-30 flex min-h-[100svh] w-full flex-col items-center justify-center overflow-x-clip px-4 pt-[68px] pb-24 sm:px-6 lg:-mt-[100svh] lg:px-8 lg:py-8"
          >
            {/* 兼容全站 /#live-app 锚点，直接定位到首屏 1:1 真实客户端 */}
            <div id="live-app" className="absolute top-0 left-0" aria-hidden="true" />

            {/* 面向 SEO 与读屏器的无障碍主标题（视觉零大标题遮挡） */}
            <h1 className="sr-only">Mini-HBUT — 湖北工业大学开源校园客户端</h1>

            {/* Nous 风格首屏自动步进演示导演条 + 智能 12 秒无操作自动续播虚拟指针 */}
            <HeroAutoDirector
              activeView={activeView}
              activeStage={activeStage}
              inspectorOpen={inspectorStructure !== null}
              iframeReady={heroIframeReady}
              stageRevealed={stageRevealed}
              viewportMode={viewportMode}
              iframeActivityNonce={iframeActivityNonce}
              iframeControlRef={heroIframeControlRef}
              onSelectView={handleDirectorSelectView}
              className="order-1 mb-3 w-full max-w-[358px] sm:max-w-[520px] md:order-2 md:mt-3.5 md:mb-0 lg:order-none lg:absolute lg:top-6 lg:left-1/2 lg:mt-0 lg:mb-0 lg:w-auto lg:max-w-[520px] lg:-translate-x-1/2 xl:max-w-[760px]"
            />

            {/* 桌面端三列建筑构图（左 4 星座轨 220px + 中央 Sticky 真机留空 320px + 右 4 星座轨 220px）；移动端纯净居中 */}
            <div className="order-2 grid w-full max-w-[1280px] grid-cols-1 items-center justify-center gap-4 md:order-1 lg:order-none lg:grid-cols-[220px_320px_220px] lg:gap-6 lg:pt-8 xl:gap-10">
              {/* 左星座轨道（lg+）：01 首页仪表盘 / 02 周视图课表 / 03 成绩与绩点 / 04 考试安排 */}
              <div
                role="group"
                aria-label="左侧客户端核心模块"
                aria-hidden={hideHeroRails}
                className={`hidden flex-col items-end gap-3 transition-all duration-[460ms] ease-[cubic-bezier(0.22,1,0.36,1)] lg:flex ${
                  hideHeroRails
                    ? 'pointer-events-none -translate-x-5 opacity-0'
                    : 'translate-x-0 opacity-100'
                }`}
              >
                {HERO_LEFT_NODES.map((node) => (
                  <HeroConstellationButton
                    key={node.id}
                    node={node}
                    side="left"
                    active={activeView === node.id}
                    hidden={hideHeroRails}
                    onSelect={handleSelectView}
                  />
                ))}
              </div>

              {/* 桌面端中央透传占位（真实手机由上方 Sticky 舞台居中呈现，此处保持 pointer-events-none 不遮挡交互） */}
              <div
                aria-hidden="true"
                className="pointer-events-none hidden h-[640px] w-[320px] lg:block"
              />

              {/* 移动端（< lg）常规文档流真实手机 + 2×4 清晰大字模块切换网格（零横向溢出、零 Sticky 遮挡） */}
              <div className="pointer-events-auto relative flex min-w-0 flex-col items-center justify-center lg:hidden">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-8 -z-10 rounded-full bg-[radial-gradient(circle,rgba(255,255,255,0.3)_0%,rgba(220,235,255,0.1)_44%,transparent_72%)] blur-2xl"
                />

                {isDesktop === false && !inspectorStructure ? (
                  <LivePhoneViewport
                    activeView={activeView}
                    onSelectView={handlePassivePhoneSync}
                    navNonce={navNonce}
                    heroMode
                    onUserActivity={handleHeroIframeActivity}
                    iframeControlRef={heroIframeControlRef}
                    onIframeReadyChange={handleHeroIframeReadyChange}
                  />
                ) : (
                  <div
                    aria-hidden="true"
                    className="h-[593px] w-[286px] rounded-[44px] border border-white/20 bg-gradient-to-b from-[#232936]/85 via-[#151923]/85 to-[#10131b]/85 shadow-[0_32px_76px_-18px_rgba(10,14,22,0.52)]"
                  />
                )}

                {/* 移动端 2 行 × 4 列高对比度磨砂模块网格（01–08 全部完整可见，零横向溢出） */}
                <div
                  role="tablist"
                  aria-label="客户端模块快捷切换"
                  className="mt-3.5 grid w-full max-w-[366px] grid-cols-4 gap-1.5"
                >
                  {HERO_ALL_NODES.map((node) => {
                    const active = activeView === node.id;
                    return (
                      <button
                        key={node.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-hero-mobile-node={node.id}
                        onClick={() => handleSelectView(node.id)}
                        className={`inline-flex min-h-[44px] min-w-0 w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border px-1.5 py-1.5 text-white transition-all ${
                          active
                            ? 'border-white/55 bg-[#14181f]/82 shadow-[0_8px_20px_rgba(10,14,22,0.36),0_0_16px_rgba(255,255,255,0.14)] backdrop-blur-md'
                            : 'border-white/25 bg-[#14181f]/65 backdrop-blur-md hover:border-white/40 hover:bg-[#14181f]/78'
                        }`}
                      >
                        <span className="font-mono text-[10px] leading-none text-white/65 tabular-nums">
                          {node.code}
                        </span>
                        <span className="font-sans text-[12.5px] leading-tight font-medium whitespace-nowrap text-white">
                          {node.shortLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 右星座轨道（lg+）：05 宿舍电费 / 06 空教室速查 / 07 校园码 / 08 学业与排名 */}
              <div
                role="group"
                aria-label="右侧客户端生活模块"
                aria-hidden={hideHeroRails}
                className={`hidden flex-col items-start gap-3 transition-all duration-[460ms] ease-[cubic-bezier(0.22,1,0.36,1)] lg:flex ${
                  hideHeroRails
                    ? 'pointer-events-none translate-x-5 opacity-0'
                    : 'translate-x-0 opacity-100'
                }`}
              >
                {HERO_RIGHT_NODES.map((node) => (
                  <HeroConstellationButton
                    key={node.id}
                    node={node}
                    side="right"
                    active={activeView === node.id}
                    hidden={hideHeroRails}
                    onSelect={handleSelectView}
                  />
                ))}
              </div>
            </div>
          </section>

          {/* ==================== Stations 1–3: #features 三层冰川竖井结构舱（对侧联动 Sticky 真机） ==================== */}
          <section id="features" aria-label="客户端三层架构拆解" className="relative z-[25]">
            {/* 渐隐点阵雾网与中轴线 */}
            <div
              aria-hidden="true"
              className="igloo-dot-grid pointer-events-none absolute inset-0 opacity-65 [mask-image:linear-gradient(to_bottom,transparent_0%,black_10%,black_88%,transparent_100%)]"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-1/2 hidden w-px -translate-x-1/2 bg-gradient-to-b from-transparent via-white/18 to-transparent lg:block"
            />

            {IGLOO_STRUCTURES.map((item, idx) => {
              const stageIndex = (idx + 1) as LayerStageIndex;
              const isRight = item.side === 'right';
              const isActiveChapter = activeStage === stageIndex;
              const subViews = LAYER_SUB_VIEWS[stageIndex];
              const selectedSubView = layerSelectedViews[stageIndex] ?? item.targetView;

              return (
                <article
                  key={item.code}
                  ref={(el) => {
                    layerArticleRefs.current[idx] = el;
                  }}
                  className="relative flex min-h-[88svh] items-center overflow-x-clip py-20 sm:py-24 lg:min-h-[96svh]"
                >
                  {/* 景深模糊空间背景遥测文字（Igloo 经典空间纵深感） */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 overflow-hidden select-none"
                  >
                    <span
                      className={`absolute top-[13%] font-mono text-[clamp(1.7rem,4.8vw,3.8rem)] font-medium tracking-[0.18em] whitespace-nowrap text-white/25 uppercase blur-[5px] ${
                        isRight ? 'left-[6%] sm:left-[10%]' : 'right-[6%] sm:right-[10%]'
                      }`}
                    >
                      {item.blurredWords[0]}
                    </span>
                    <span
                      className={`absolute top-[46%] font-mono text-[clamp(1.3rem,3.6vw,2.9rem)] font-medium tracking-[0.2em] whitespace-nowrap text-white/22 uppercase blur-[5px] ${
                        isRight ? 'left-[10%] sm:left-[16%]' : 'right-[10%] sm:right-[16%]'
                      }`}
                    >
                      {item.blurredWords[1]}
                    </span>
                    <span
                      className={`absolute bottom-[13%] font-mono text-[clamp(1.5rem,4.2vw,3.3rem)] font-medium tracking-[0.18em] whitespace-nowrap text-white/25 uppercase blur-[5px] ${
                        isRight ? 'right-[8%] sm:right-[14%]' : 'left-[8%] sm:left-[14%]'
                      }`}
                    >
                      {item.blurredWords[2]}
                    </span>
                  </div>

                  {/* 建筑引线 + 半透明烟熏磨砂结构卡（左右交替，与对侧落位的 Sticky 真机形成视觉对话） */}
                  <div className="relative mx-auto w-full max-w-[1360px] px-4 sm:px-9 lg:px-14">
                    <div
                      className={`flex w-full justify-center ${
                        isRight ? 'lg:justify-end' : 'lg:justify-start'
                      }`}
                    >
                      <div className="flex w-full max-w-[440px] items-center lg:w-auto lg:max-w-none">
                        {isRight ? <LeaderLine side="right" active={isActiveChapter} /> : null}

                        <div
                          className={`igloo-frost-card pointer-events-auto relative w-full max-w-[440px] min-w-0 rounded-[16px] p-5 transition-[border-color,box-shadow] duration-500 sm:p-7 lg:max-w-[420px] ${
                            isActiveChapter
                              ? 'border-white/38 shadow-[0_28px_72px_-20px_rgba(10,14,22,0.52),0_0_32px_-12px_rgba(255,255,255,0.22)]'
                              : ''
                          }`}
                        >
                          {/* 顶部等宽遥测行（允许自然换行，移动端永不被截断出 ...） */}
                          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-white/15 pb-3 font-mono text-[12.5px] tracking-[0.08em] uppercase sm:text-[11.5px] sm:tracking-[0.1em]">
                            <span className="text-white/95">
                              {item.code} // {item.en}
                            </span>
                            <span className="shrink-0 text-white/75 tabular-nums">
                              {item.telemetry[1]}
                            </span>
                          </div>

                          {/* 次级状态标签 */}
                          <p className="mt-3 font-mono text-[12px] tracking-[0.12em] text-white/70 uppercase sm:text-[11px] sm:tracking-[0.14em]">
                            {item.telemetry[0]}
                          </p>

                          {/* 模块主标题 */}
                          <h2 className="mt-2 font-display text-[24px] font-medium leading-[1.22] tracking-[-0.02em] text-white [text-shadow:0_2px_16px_rgba(20,24,31,0.32)] sm:text-[26px] sm:leading-[1.2]">
                            {item.title}
                          </h2>

                          {/* 简洁说明 */}
                          <p className="mt-3 text-[15.5px] leading-[1.75] text-white/88 sm:text-[14.5px] sm:leading-[1.68]">
                            {item.summary}
                          </p>

                          {/* 实时界面快捷子视图切换（桌面端直接驱动对侧真机，移动端一键直达 1:1 检视） */}
                          <div className="mt-4">
                            <p className="font-mono text-[11.5px] tracking-[0.12em] text-white/55 uppercase sm:text-[10.5px]">
                              {'/// 实时界面切换'}
                            </p>
                            <div
                              role="group"
                              aria-label={`${item.title} 实时界面切换`}
                              className="mt-2 flex flex-wrap gap-2"
                            >
                              {subViews.map((sub) => {
                                const isLiveOnStage =
                                  isDesktop === true
                                    ? isActiveChapter && activeView === sub.id
                                    : selectedSubView === sub.id;
                                return (
                                  <button
                                    key={sub.id}
                                    type="button"
                                    onClick={() =>
                                      handleSelectLayerSubView(item, stageIndex, sub.id)
                                    }
                                    aria-pressed={isLiveOnStage}
                                    className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 font-sans text-[13px] font-medium transition-all duration-200 sm:text-[12px] ${
                                      isLiveOnStage
                                        ? 'border-white/55 bg-white/20 text-white shadow-[0_6px_18px_rgba(10,14,22,0.28)]'
                                        : 'border-white/22 bg-black/22 text-white/88 hover:border-white/42 hover:bg-white/12 hover:text-white'
                                    }`}
                                  >
                                    <span
                                      aria-hidden="true"
                                      className={`size-1.5 rounded-full transition-colors ${
                                        isLiveOnStage
                                          ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'
                                          : 'bg-white/35'
                                      }`}
                                    />
                                    <span>{sub.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* 4 枚极简等宽规格标签 */}
                          <ul className="mt-4 flex flex-wrap gap-2">
                            {item.specs.map((spec) => (
                              <li
                                key={spec}
                                className="rounded-[5px] border border-white/20 bg-black/18 px-3 py-1.5 font-mono text-[13px] leading-snug text-white/92 sm:text-[12px]"
                              >
                                {spec}
                              </li>
                            ))}
                          </ul>

                          {/* 操作行：打开深色体积检视器 + 回到顶部实机切换 */}
                          <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3 pt-1">
                            <button
                              type="button"
                              onClick={() => openInspector(item, selectedSubView)}
                              className="igloo-bracket-btn min-h-[42px] bg-white/[0.12] px-4 py-2.5 text-[13.5px] tracking-[0.04em] hover:bg-white/[0.22] sm:text-[12px] sm:tracking-[0.06em]"
                            >
                              <span>在 1:1 真实客户端中检视</span>
                              <ArrowUpRight size={14} strokeWidth={2} aria-hidden="true" />
                            </button>

                            <button
                              type="button"
                              onClick={() => handleJumpTopLiveApp(selectedSubView)}
                              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1 font-mono text-[13px] tracking-[0.03em] text-white/82 transition-colors hover:text-white sm:text-[12px] sm:tracking-[0.04em]"
                            >
                              <span>回到顶部实机</span>
                              <span aria-hidden="true">↑</span>
                            </button>
                          </div>
                        </div>

                        {!isRight ? <LeaderLine side="left" active={isActiveChapter} /> : null}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </section>
        </div>

        {/* ==================== 尾部衔接章节（#download -> #about -> Footer，零冗余重复区） ==================== */}
        <div
          ref={darkTailRef}
          data-nav-theme="dark"
          className="pointer-events-auto relative bg-[#14181f] text-white"
        >
          {tailSections}
        </div>
      </main>

      {/* ==================== 4. Igloo 深色体积结构检视模态（#14181f + 真实 Vue 3 实机） ==================== */}
      {inspectorStructure ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="igloo-inspector-title"
          data-lenis-prevent=""
          onClick={(e) => {
            if (e.target === e.currentTarget) handleCloseInspector();
          }}
          className={`igloo-void-bg fixed inset-0 z-50 overflow-y-auto overflow-x-hidden text-white transition-opacity duration-300 ease-[var(--ease-lusion)] ${
            inspectorVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {/* 微弱点阵暗景装饰 */}
          <div
            aria-hidden="true"
            className="igloo-dot-grid pointer-events-none fixed inset-0 opacity-25"
          />

          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) handleCloseInspector();
            }}
            className={`relative mx-auto grid min-h-svh max-w-[1160px] grid-cols-1 items-center gap-10 px-5 pt-24 pb-16 transition-transform duration-300 ease-[var(--ease-lusion)] sm:px-9 lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-12 ${
              inspectorVisible ? 'translate-y-0' : 'translate-y-3'
            }`}
          >
            {/* 左列：Igloo Summary 详情 + Specs + Quick Actions */}
            <div className="min-w-0">
              <p className="font-mono text-[12.5px] tracking-[0.14em] text-white/50 uppercase sm:text-[11.5px] sm:tracking-[0.16em]">
                {'////// Summary'}
              </p>

              {/* 解码代号 + 英文模块名 */}
              <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[13px] tracking-[0.1em] text-white/68 uppercase sm:text-[12px] sm:tracking-[0.12em]">
                <span>
                  {decodedCodeLine || `${inspectorStructure.code} // ${inspectorStructure.en}`}
                </span>
                <span aria-hidden="true" className="text-white/25">
                  ·
                </span>
                <span className="text-white/50">{inspectorStructure.telemetry[0]}</span>
              </div>

              <h2
                id="igloo-inspector-title"
                className="mt-2.5 font-display text-[clamp(1.75rem,3.6vw,2.75rem)] font-medium leading-[1.15] tracking-[-0.025em] text-white"
              >
                {inspectorStructure.title}
              </h2>

              {/* 两段克制中文阐述 */}
              <div className="mt-6 max-w-[54ch] space-y-4 text-[15.5px] leading-[1.82] text-white/82 sm:text-[15px]">
                <p>{inspectorStructure.detailParagraphs[0]}</p>
                <p>{inspectorStructure.detailParagraphs[1]}</p>
              </div>

              {/* /// Specs 细线等宽列表 */}
              <div className="mt-8 max-w-[520px]">
                <h3 className="font-mono text-[12.5px] tracking-[0.14em] text-white/50 uppercase sm:text-[11.5px] sm:tracking-[0.16em]">
                  {'/// Specs'}
                </h3>
                <ul className="mt-3 divide-y divide-white/10 border-y border-white/10">
                  {inspectorStructure.specs.map((spec, idx) => (
                    <li
                      key={spec}
                      className="flex items-center justify-between gap-4 py-3 font-mono text-[14px] text-white/90 sm:py-2.5 sm:text-[13.5px]"
                    >
                      <span className="font-sans text-[14px] sm:text-[13.5px]">{spec}</span>
                      <span className="shrink-0 text-[12px] text-white/45 tabular-nums sm:text-[11px]">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* 结构层快速切换条 */}
              <div className="mt-6 flex flex-wrap items-center gap-2">
                {IGLOO_STRUCTURES.map((layer) => {
                  const active = layer.code === inspectorStructure.code;
                  return (
                    <button
                      key={layer.code}
                      type="button"
                      onClick={() => openInspector(layer)}
                      className={`min-h-[36px] cursor-pointer rounded-[6px] border px-3 py-1.5 font-mono text-[12.5px] tracking-[0.1em] uppercase transition-colors sm:min-h-0 sm:px-2.5 sm:py-1 sm:text-[11px] ${
                        active
                          ? 'border-white/45 bg-white/16 text-white'
                          : 'border-white/15 bg-white/[0.04] text-white/65 hover:border-white/30 hover:text-white'
                      }`}
                    >
                      {layer.code}
                    </button>
                  );
                })}
              </div>

              {/* /// Quick Actions */}
              <div className="mt-8">
                <h3 className="font-mono text-[12.5px] tracking-[0.14em] text-white/50 uppercase sm:text-[11.5px] sm:tracking-[0.16em]">
                  {'/// Quick Actions'}
                </h3>
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleJumpTopLiveApp(inspectorView)}
                    className="igloo-bracket-btn min-h-[42px] bg-white/[0.1] px-4 py-2.5 text-[13.5px] tracking-[0.04em] hover:bg-white/[0.2] sm:text-[12px] sm:tracking-[0.06em]"
                  >
                    <span>回到顶部实机切换 ↑</span>
                  </button>
                  <button
                    type="button"
                    onPointerEnter={dispatchPrefetchRelease}
                    onClick={handleJumpDownloadFromModal}
                    className="igloo-bracket-btn min-h-[42px] bg-white/[0.05] px-4 py-2.5 text-[13.5px] tracking-[0.04em] hover:bg-white/[0.15] sm:text-[12px] sm:tracking-[0.06em]"
                  >
                    <span>立即下载客户端</span>
                  </button>
                </div>
              </div>
            </div>

            {/* 右列：预切到对应模块的 1:1 真实 Vue 3 手机视口 */}
            <div className="flex min-w-0 flex-col items-center justify-center">
              <p className="mb-3 font-mono text-[12px] tracking-[0.1em] text-white/58 sm:text-[11px] sm:tracking-[0.12em]">
                LIVE ROUTE // {buildLiveAppHash(inspectorView)}
              </p>

              <LivePhoneViewport
                activeView={inspectorView}
                onSelectView={handlePassiveInspectorSync}
                navNonce={inspectorNonce}
              />

              {/* 检视器内快捷模块微切换 */}
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {HERO_ALL_NODES.map((item) => {
                  const active = inspectorView === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectInspectorView(item.id)}
                      className={`min-h-[36px] cursor-pointer rounded-[8px] border px-3 py-1.5 font-sans text-[13px] font-medium transition-colors sm:min-h-0 sm:rounded-[6px] sm:px-2.5 sm:py-1 sm:font-mono sm:text-[11.5px] ${
                        active
                          ? 'border-white/50 bg-white/18 text-white'
                          : 'border-white/16 bg-white/[0.05] text-white/75 hover:border-white/30 hover:text-white'
                      }`}
                    >
                      {item.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
