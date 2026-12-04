'use client';

import { useEffect, useState } from 'react';

/** 设备性能档位：high 完整效果 / medium 降级 / low 静态兜底 */
export type HeroTier = 'high' | 'medium' | 'low';

type NavigatorExtras = Navigator & {
  deviceMemory?: number;
  connection?: { saveData?: boolean };
  userAgentData?: { mobile?: boolean };
};

const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|microsoft basic render/i;

type GLProbe = { ok: boolean; software: boolean };
let cachedProbe: GLProbe | null = null;

/**
 * 探测 WebGL2（three r182 只支持 WebGL2）。
 * failIfMajorPerformanceCaveat：软件渲染 / 黑名单 GPU 会直接拿不到 context。
 * 探测完立即释放 context。
 */
function probeWebGL(): GLProbe {
  if (cachedProbe) return cachedProbe;
  let result: GLProbe = { ok: false, software: false };
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const gl = canvas.getContext('webgl2', {
      failIfMajorPerformanceCaveat: true,
      antialias: false,
      depth: false,
      stencil: false,
      alpha: false,
    });
    if (gl) {
      // Firefox / Safari 的 RENDERER 已是（脱敏后的）真实值；Chrome 返回 "WebKit WebGL"，再查扩展
      let renderer = String(gl.getParameter(gl.RENDERER) ?? '');
      if (!renderer || /webkit webgl/i.test(renderer)) {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        if (dbg) renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? '');
      }
      result = { ok: true, software: SOFTWARE_RENDERER.test(renderer) };
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    result = { ok: false, software: false };
  }
  cachedProbe = result;
  return result;
}

function readOverride(): HeroTier | null {
  try {
    const v = new URLSearchParams(window.location.search).get('hero');
    return v === 'high' || v === 'medium' || v === 'low' ? v : null;
  } catch {
    return null;
  }
}

/** 仅在客户端调用 */
export function detectTier(): HeroTier {
  if (typeof window === 'undefined') return 'low';

  // 调试用：?hero=low|medium|high（减少动态效果始终优先）
  const mq = (q: string) => window.matchMedia(q).matches;
  if (mq('(prefers-reduced-motion: reduce)')) return 'low';
  const override = readOverride();
  if (override) return override;

  const nav = navigator as NavigatorExtras;
  if (nav.connection?.saveData) return 'low';

  const mem = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined;
  if (mem !== undefined && mem <= 2) return 'low';

  const cores = nav.hardwareConcurrency;
  if (typeof cores === 'number' && cores > 0 && cores <= 2) return 'low';

  const gl = probeWebGL();
  if (!gl.ok || gl.software) return 'low';

  const ua = nav.userAgent || '';
  const mobileUA =
    nav.userAgentData?.mobile === true ||
    /Android|iPhone|iPad|iPod|Mobile|HarmonyOS|OpenHarmony/i.test(ua) ||
    (/Macintosh/i.test(ua) && nav.maxTouchPoints > 1);

  if (mq('(pointer: fine)') && window.innerWidth >= 1024 && !mobileUA && (mem === undefined || mem >= 4)) {
    return 'high';
  }
  return 'medium';
}

/** null = 尚未在客户端判定（服务端与首帧一律按 high/medium 的完整布局渲染） */
export function useDeviceTier(): HeroTier | null {
  const [tier, setTier] = useState<HeroTier | null>(null);

  useEffect(() => {
    setTier(detectTier());
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setTier(detectTier());
    reduce.addEventListener('change', onChange);
    return () => reduce.removeEventListener('change', onChange);
  }, []);

  return tier;
}
