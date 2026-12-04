'use client';

import { type CSSProperties, type RefObject, useEffect, useRef } from 'react';

export type IglooFallbackBackdropProps = {
  scrollProgressRef: RefObject<number>;
  exploded: boolean;
  inspectorOpen: boolean;
  /** 可选就绪回调（供首屏开场加载层在零 WebGL 降级模式下即时收尾） */
  onReady?: () => void;
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * 零 Three.js / 零 WebGL 依赖的 Igloo × Lusion 冰川降级背景层：
 * 用于低配设备、省流量模式、prefers-reduced-motion 减动效、无 WebGL2 或 WebGL 上下文丢失场景。
 */
export default function IglooFallbackBackdrop({
  scrollProgressRef,
  exploded,
  inspectorOpen,
  onReady,
}: IglooFallbackBackdropProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      onReadyRef.current?.();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  useEffect(() => {
    let rafId = 0;
    const syncStyle = () => {
      const el = rootRef.current;
      if (!el) return;
      const s = clamp01(scrollProgressRef.current ?? 0);
      const voidT = inspectorOpen ? 1 : smoothstep(0.65, 0.84, s);
      const shaftT = smoothstep(0.15, 0.28, s) * (1 - smoothstep(0.62, 0.74, s));
      const ridgeFade = inspectorOpen ? 0 : 1 - smoothstep(0.16, 0.37, s);
      const sep = exploded ? 1 : Math.max(shaftT * 0.58, voidT * 0.22);

      el.style.setProperty('--void-t', voidT.toFixed(3));
      el.style.setProperty('--ridge-o', ridgeFade.toFixed(3));
      el.style.setProperty('--sep', sep.toFixed(3));
    };

    const scheduleSync = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        syncStyle();
      });
    };

    syncStyle();
    window.addEventListener('scroll', scheduleSync, { passive: true });
    return () => {
      window.removeEventListener('scroll', scheduleSync);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [scrollProgressRef, exploded, inspectorOpen]);

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
      style={
        {
          '--void-t': inspectorOpen ? '1' : '0',
          '--ridge-o': inspectorOpen ? '0' : '1',
          '--sep': exploded ? '1' : '0',
          backgroundColor: '#A0A5B1',
        } as CSSProperties
      }
    >
      {/* Glacial overcast daylight base */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 85% 60% at 50% 24%, #bcc3cf 0%, #a0a5b1 56%, #88909e 100%)',
        }}
      />

      {/* Dark slate-charcoal volumetric void crossfade */}
      <div
        className="absolute inset-0 transition-opacity duration-500"
        style={{
          opacity: 'var(--void-t)',
          background:
            'radial-gradient(ellipse 68% 55% at 50% 38%, #252c38 0%, #14181f 66%, #0f1319 100%)',
        }}
      />

      {/* Subtle architectural dot grid */}
      <div className="igloo-dot-grid absolute inset-0 opacity-25" />

      {/* Misty crystalline glacial mountain ridge SVG silhouette */}
      <svg
        viewBox="0 0 1440 520"
        preserveAspectRatio="none"
        className="absolute inset-x-0 bottom-0 h-[44vh] w-full transition-opacity duration-500"
        style={{ opacity: 'var(--ridge-o)' }}
      >
        <defs>
          <linearGradient id="igloo-fb-far-ridge" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#d0d8e4" stopOpacity="0.6" />
            <stop offset="100%" stopColor="#868e9c" stopOpacity="0.92" />
          </linearGradient>
          <linearGradient id="igloo-fb-near-ridge" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#dce3ec" stopOpacity="0.96" />
            <stop offset="42%" stopColor="#7c838e" stopOpacity="0.98" />
            <stop offset="100%" stopColor="#5e6571" stopOpacity="1" />
          </linearGradient>
        </defs>
        <path
          d="M0 320 L140 210 L290 265 L460 170 L640 250 L820 185 L1020 240 L1220 155 L1440 245 L1440 520 L0 520 Z"
          fill="url(#igloo-fb-far-ridge)"
        />
        <path
          d="M0 340 L190 245 L370 315 L540 290 L720 335 L910 278 L1110 232 L1310 286 L1440 250 L1440 520 L0 520 Z"
          fill="url(#igloo-fb-near-ridge)"
        />
      </svg>

      {/* Lusion × Igloo Cobalt / Glacier-White / Obsidian Crosses & Crystal Shards Wreath */}
      <div
        className="absolute inset-0 flex items-center justify-center transition-opacity duration-500"
        style={{
          opacity: 'calc(1 - var(--void-t) * 0.68)',
        }}
      >
        {/* Soft luminous white backlit core halo behind centered Hero phone */}
        <div
          className="absolute h-[540px] w-[540px] rounded-full transition-transform duration-500 sm:h-[680px] sm:w-[680px]"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(255,255,255,0.68) 0%, rgba(220,236,255,0.28) 34%, rgba(186,210,242,0.08) 62%, rgba(255,255,255,0) 76%)',
            transform: 'scale(calc(0.96 + var(--sep) * 0.2))',
            opacity: 'calc(0.68 + var(--sep) * 0.22)',
          }}
        />

        <svg
          viewBox="0 0 1280 820"
          className="h-[min(94vh,840px)] w-[min(98vw,1280px)] transition-transform duration-500"
          style={{
            transform: 'scale(calc(1 + var(--sep) * 0.14))',
          }}
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient id="igloo-fb-cobalt" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#5870ff" />
              <stop offset="44%" stopColor="#1126f5" />
              <stop offset="100%" stopColor="#051199" />
            </linearGradient>
            <linearGradient id="igloo-fb-white" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="56%" stopColor="#e5e9f3" />
              <stop offset="100%" stopColor="#9aa5bc" />
            </linearGradient>
            <linearGradient id="igloo-fb-obsidian" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#41485e" />
              <stop offset="38%" stopColor="#171c28" />
              <stop offset="100%" stopColor="#080a10" />
            </linearGradient>
            <linearGradient id="igloo-fb-shard-white" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#f6faff" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#b5c6e0" stopOpacity="0.72" />
            </linearGradient>
            <linearGradient id="igloo-fb-shard-cobalt" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#6a80ff" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#0c1fd8" stopOpacity="0.88" />
            </linearGradient>
          </defs>

          {/* Left Flank Sculptural Cluster */}
          {/* Outer Left Obsidian Cross */}
          <g transform="translate(152 420) rotate(-22) scale(0.84)">
            <rect x="-112" y="-36" width="224" height="72" rx="36" fill="url(#igloo-fb-obsidian)" />
            <rect x="-36" y="-112" width="72" height="224" rx="36" fill="url(#igloo-fb-obsidian)" />
            <circle cx="0" cy="0" r="32" fill="#171c28" stroke="rgba(255,255,255,0.28)" strokeWidth="2" />
            <circle cx="0" cy="0" r="16" fill="#040509" />
          </g>

          {/* Hero Left Cobalt Cross */}
          <g transform="translate(298 282) rotate(18) scale(0.92)">
            <rect x="-118" y="-38" width="236" height="76" rx="38" fill="url(#igloo-fb-cobalt)" />
            <rect x="-38" y="-118" width="76" height="236" rx="38" fill="url(#igloo-fb-cobalt)" />
            <circle cx="0" cy="0" r="34" fill="url(#igloo-fb-cobalt)" stroke="rgba(255,255,255,0.55)" strokeWidth="2.2" />
            <circle cx="0" cy="0" r="17" fill="#040509" />
          </g>

          {/* Lower Left Glacier-White Cross */}
          <g transform="translate(332 544) rotate(-14) scale(0.86)">
            <rect x="-112" y="-36" width="224" height="72" rx="36" fill="url(#igloo-fb-white)" />
            <rect x="-36" y="-112" width="72" height="224" rx="36" fill="url(#igloo-fb-white)" />
            <circle cx="0" cy="0" r="32" fill="url(#igloo-fb-white)" stroke="rgba(255,255,255,0.72)" strokeWidth="2" />
            <circle cx="0" cy="0" r="16" fill="#040509" />
          </g>

          {/* Top-Left Faceted Glacier-White Crystal Shard */}
          <g transform="translate(226 144) rotate(-18)">
            <polygon
              points="0,-54 28,-12 22,26 0,56 -26,18 -20,-18"
              fill="url(#igloo-fb-shard-white)"
              stroke="#ffffff"
              strokeOpacity="0.82"
              strokeWidth="1.2"
            />
            <path
              d="M-20,-18 L0,-6 L28,-12 M0,-54 L0,-6 L0,56"
              stroke="#ffffff"
              strokeOpacity="0.52"
              strokeWidth="0.9"
            />
          </g>

          {/* Right Flank Sculptural Cluster */}
          {/* Outer Right Obsidian Cross */}
          <g transform="translate(1126 368) rotate(24) scale(0.84)">
            <rect x="-112" y="-36" width="224" height="72" rx="36" fill="url(#igloo-fb-obsidian)" />
            <rect x="-36" y="-112" width="72" height="224" rx="36" fill="url(#igloo-fb-obsidian)" />
            <circle cx="0" cy="0" r="32" fill="#171c28" stroke="rgba(255,255,255,0.28)" strokeWidth="2" />
            <circle cx="0" cy="0" r="16" fill="#040509" />
          </g>

          {/* Hero Right Cobalt Cross */}
          <g transform="translate(978 486) rotate(-20) scale(0.92)">
            <rect x="-118" y="-38" width="236" height="76" rx="38" fill="url(#igloo-fb-cobalt)" />
            <rect x="-38" y="-118" width="76" height="236" rx="38" fill="url(#igloo-fb-cobalt)" />
            <circle cx="0" cy="0" r="34" fill="url(#igloo-fb-cobalt)" stroke="rgba(255,255,255,0.55)" strokeWidth="2.2" />
            <circle cx="0" cy="0" r="17" fill="#040509" />
          </g>

          {/* Upper Right Glacier-White Cross */}
          <g transform="translate(952 246) rotate(16) scale(0.86)">
            <rect x="-112" y="-36" width="224" height="72" rx="36" fill="url(#igloo-fb-white)" />
            <rect x="-36" y="-112" width="72" height="224" rx="36" fill="url(#igloo-fb-white)" />
            <circle cx="0" cy="0" r="32" fill="url(#igloo-fb-white)" stroke="rgba(255,255,255,0.72)" strokeWidth="2" />
            <circle cx="0" cy="0" r="16" fill="#040509" />
          </g>

          {/* Lower-Right Faceted Cobalt Crystal Shard */}
          <g transform="translate(1062 652) rotate(18)">
            <polygon
              points="0,-52 32,-4 0,52 -30,4"
              fill="url(#igloo-fb-shard-cobalt)"
              stroke="#eef5ff"
              strokeOpacity="0.72"
              strokeWidth="1.1"
            />
            <line x1="-30" y1="4" x2="32" y2="-4" stroke="#ffffff" strokeOpacity="0.46" strokeWidth="0.9" />
          </g>

          {/* Deep Upper Crown & Lower Cradle Silhouettes (Softly Recessed) */}
          <g transform="translate(508 112) rotate(26) scale(0.68)" opacity="0.78">
            <rect x="-104" y="-34" width="208" height="68" rx="34" fill="url(#igloo-fb-white)" />
            <rect x="-34" y="-104" width="68" height="208" rx="34" fill="url(#igloo-fb-white)" />
            <circle cx="0" cy="0" r="28" fill="url(#igloo-fb-white)" stroke="rgba(255,255,255,0.6)" strokeWidth="2" />
            <circle cx="0" cy="0" r="14" fill="#040509" />
          </g>

          <g transform="translate(792 694) rotate(-18) scale(0.7)" opacity="0.82">
            <rect x="-104" y="-34" width="208" height="68" rx="34" fill="url(#igloo-fb-cobalt)" />
            <rect x="-34" y="-104" width="68" height="208" rx="34" fill="url(#igloo-fb-cobalt)" />
            <circle cx="0" cy="0" r="28" fill="url(#igloo-fb-cobalt)" stroke="rgba(255,255,255,0.48)" strokeWidth="2" />
            <circle cx="0" cy="0" r="14" fill="#040509" />
          </g>

          <g transform="translate(474 686) rotate(14)" opacity="0.78">
            <polygon
              points="0,-46 22,-18 24,18 0,48 -24,18 -22,-18"
              fill="url(#igloo-fb-obsidian)"
              stroke="#dbe7ff"
              strokeOpacity="0.58"
              strokeWidth="1"
            />
            <line x1="0" y1="-46" x2="0" y2="48" stroke="#ffffff" strokeOpacity="0.35" strokeWidth="0.8" />
          </g>
        </svg>
      </div>
    </div>
  );
}
