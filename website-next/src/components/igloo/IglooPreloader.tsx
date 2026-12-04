'use client';

import { useEffect, useState } from 'react';

type PreloaderPhase = 'hidden' | 'enter' | 'sweep' | 'fade';

const STORAGE_KEY = 'mh_igloo_preloaded';

export default function IglooPreloader() {
  const [phase, setPhase] = useState<PreloaderPhase>('hidden');

  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    try {
      if (window.sessionStorage.getItem(STORAGE_KEY) === '1') {
        return;
      }
    } catch {
      // Storage unavailable (private mode / sandbox): proceed without persistence
    }

    setPhase('enter');

    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setPhase('sweep');
      });
    });

    const fadeTimer = window.setTimeout(() => {
      try {
        window.sessionStorage.setItem(STORAGE_KEY, '1');
      } catch {
        // Ignore storage write errors
      }
      setPhase('fade');
    }, 520);

    const unmountTimer = window.setTimeout(() => {
      setPhase('hidden');
    }, 880);

    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      window.clearTimeout(fadeTimer);
      window.clearTimeout(unmountTimer);
    };
  }, []);

  if (phase === 'hidden') {
    return null;
  }

  const isSweeping = phase === 'sweep' || phase === 'fade';
  const isFading = phase === 'fade';

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#A0A5B1] transition-opacity duration-[350ms] ease-out select-none"
      style={{
        opacity: isFading ? 0 : 1,
        pointerEvents: isFading ? 'none' : 'auto',
      }}
    >
      {/* Subtle glacial mist vignette & architectural dot matrix */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 62% 52% at 50% 46%, rgba(232, 238, 248, 0.28) 0%, rgba(160, 165, 177, 0) 72%)',
        }}
      />
      <div className="igloo-dot-grid pointer-events-none absolute inset-0 opacity-25" />

      {/* Center geometric "M" + reticle emblem */}
      <div
        className="relative flex flex-col items-center gap-6 transition-transform duration-500 ease-out"
        style={{
          transform: isFading ? 'scale(0.96)' : 'scale(1)',
        }}
      >
        <div className="relative h-24 w-24">
          <svg
            viewBox="0 0 120 120"
            className="h-full w-full"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            {/* Outer architectural reticle ring */}
            <circle
              cx="60"
              cy="60"
              r="52"
              stroke="rgba(255, 255, 255, 0.34)"
              strokeWidth="0.9"
              strokeDasharray="24 6"
            />
            {/* Inner subtle crystal octagon */}
            <polygon
              points="44,18 76,18 102,44 102,76 76,102 44,102 18,76 18,44"
              stroke="rgba(255, 255, 255, 0.2)"
              strokeWidth="0.8"
            />
            {/* Cardinal reticle crosshairs */}
            <line x1="60" y1="2" x2="60" y2="12" stroke="rgba(255,255,255,0.62)" strokeWidth="1" />
            <line x1="60" y1="108" x2="60" y2="118" stroke="rgba(255,255,255,0.62)" strokeWidth="1" />
            <line x1="2" y1="60" x2="12" y2="60" stroke="rgba(255,255,255,0.62)" strokeWidth="1" />
            <line x1="108" y1="60" x2="118" y2="60" stroke="rgba(255,255,255,0.62)" strokeWidth="1" />

            {/* Crisp stylized geometric "M" monogram */}
            <path
              d="M36 78 V42 L60 64 L84 42 V78"
              stroke="#FFFFFF"
              strokeWidth="2.4"
              strokeLinecap="square"
              strokeLinejoin="miter"
            />
            {/* Subtle glacial twin-peak inner echo */}
            <path
              d="M46 78 L60 66 L74 78"
              stroke="rgba(222, 238, 255, 0.72)"
              strokeWidth="1.2"
              strokeLinecap="square"
              strokeLinejoin="miter"
            />
          </svg>
        </div>

        {/* Hairline progress sweep (~520ms) */}
        <div className="flex flex-col items-center gap-2.5">
          <div className="h-[1px] w-36 overflow-hidden bg-white/25">
            <div
              className="h-full w-full origin-left bg-white transition-transform duration-500"
              style={{
                transform: isSweeping ? 'scaleX(1)' : 'scaleX(0)',
                transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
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
