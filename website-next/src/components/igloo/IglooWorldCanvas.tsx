'use client';

import {
  Component,
  memo,
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { Canvas, type ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import { useDeviceTier } from '@/components/hero/stage/useDeviceTier';
import IglooFallbackBackdrop from './IglooFallbackBackdrop';
import {
  SCULPTURE_BODY_SPECS,
  type IglooRenderTier,
  type SculptureBodySpec,
  type SculptureMaterialKind,
  type SculptureResources,
  type SculptureShapeKind,
  createSculptureResources,
} from './_3d/phoneGeometry';
import {
  type TerrainResources,
  createTerrainResources,
  stepSnowParticles,
} from './_3d/terrainGeometry';

export type IglooLoadStage =
  | 'bundle-loaded'
  | 'canvas-ready'
  | 'sculpture-built'
  | 'terrain-built'
  | 'scene-mounted'
  | 'first-frame'
  | 'fallback';

export type IglooReadyReason = 'webgl' | 'fallback';

export type IglooWorldCanvasProps = {
  scrollProgressRef: RefObject<number>;
  exploded: boolean;
  inspectorOpen: boolean;
  onToggleExplode?: () => void;
  /** Optional monotonically increasing burst counter to fire an extra radial physics shockwave */
  burstNonce?: number;
  /** 外层预判定的渲染档位（high / medium）；缺省时回退内部 useDeviceTier */
  tier?: IglooRenderTier;
  /** 上报真实加载阶段与进度（0–100） */
  onLoadProgress?: (stage: IglooLoadStage, progress: number) => void;
  /** WebGL 首帧真实提交或即时降级就绪时幂等通知一次 */
  onSceneReady?: (reason: IglooReadyReason) => void;
};

// Pre-allocated atmosphere color constants (zero per-frame allocations)
const COLOR_HERO_MIST = new THREE.Color('#A0A5B1');
const COLOR_SHAFT_MIST = new THREE.Color('#A8AEB8');
const COLOR_VOID_DARK = new THREE.Color('#14181F');
const COLOR_KEY_DAY = new THREE.Color('#ffffff');
const COLOR_KEY_VOID = new THREE.Color('#8ea9cf');
const COLOR_RIM_DAY = new THREE.Color('#ffffff');
const COLOR_RIM_VOID = new THREE.Color('#9ec4f6');

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Smooth bell curve over [start, end], peaking at 1 in the center */
function beatFocus(x: number, start: number, end: number): number {
  if (x <= start || x >= end) return 0;
  const mid = (start + end) * 0.5;
  const half = (end - start) * 0.5;
  const norm = 1 - Math.abs(x - mid) / half;
  return norm * norm * (3 - 2 * norm);
}

function getCrossMaterial(
  materials: SculptureResources['materials'],
  kind: SculptureMaterialKind,
): THREE.MeshPhysicalMaterial {
  if (kind === 'cobalt') return materials.cobalt;
  if (kind === 'white') return materials.white;
  return materials.obsidian;
}

function getCrystalMaterial(
  materials: SculptureResources['materials'],
  kind: SculptureMaterialKind,
): THREE.MeshPhysicalMaterial {
  if (kind === 'cobalt') return materials.crystalCobalt;
  if (kind === 'white') return materials.crystalWhite;
  return materials.crystalObsidian;
}

function getCrystalGeometry(
  geometries: SculptureResources['geometries'],
  shape: Exclude<SculptureShapeKind, 'cross'>,
): THREE.BufferGeometry {
  if (shape === 'crystalBipyramid') return geometries.crystalBipyramid;
  if (shape === 'crystalOcta') return geometries.crystalOcta;
  return geometries.crystalObelisk;
}

function getCrystalEdgesGeometry(
  geometries: SculptureResources['geometries'],
  shape: Exclude<SculptureShapeKind, 'cross'>,
): THREE.EdgesGeometry {
  if (shape === 'crystalBipyramid') return geometries.crystalBipyramidEdges;
  if (shape === 'crystalOcta') return geometries.crystalOctaEdges;
  return geometries.crystalObeliskEdges;
}

type PhysicsBody = {
  spec: SculptureBodySpec;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  angVel: THREE.Vector3;
  baseAngVel: THREE.Vector3;
};

type SimulationState = {
  bodies: PhysicsBody[];
  pointerSmooth: THREE.Vector3;
  pointerPrev: THREE.Vector3;
  pointerVel: THREE.Vector3;
  pointerTarget: THREE.Vector3;
  pointerSpeed: number;
  pointerWeight: number;
  pointerInitialized: boolean;
  wakeScale: number;
  wakeOpacity: number;
  wakeRot: number;
  elapsed: number;
  // Pre-allocated math scratchpad (zero per-frame GC)
  ndcVec: THREE.Vector3;
  rayDir: THREE.Vector3;
  diff: THREE.Vector3;
  torque: THREE.Vector3;
  axis: THREE.Vector3;
  deltaQuat: THREE.Quaternion;
};

function createSimulation(count: number): SimulationState {
  const bodies: PhysicsBody[] = [];
  const euler = new THREE.Euler();

  for (let i = 0; i < count; i++) {
    const spec = SCULPTURE_BODY_SPECS[i];
    euler.set(spec.rot[0], spec.rot[1], spec.rot[2]);
    const quat = new THREE.Quaternion().setFromEuler(euler);
    bodies.push({
      spec,
      pos: new THREE.Vector3(spec.home[0], spec.home[1], spec.home[2]),
      vel: new THREE.Vector3(0, 0, 0),
      quat,
      angVel: new THREE.Vector3(spec.spin[0], spec.spin[1], spec.spin[2]),
      baseAngVel: new THREE.Vector3(spec.spin[0], spec.spin[1], spec.spin[2]),
    });
  }

  return {
    bodies,
    pointerSmooth: new THREE.Vector3(0, 0, 0.6),
    pointerPrev: new THREE.Vector3(0, 0, 0.6),
    pointerVel: new THREE.Vector3(0, 0, 0),
    pointerTarget: new THREE.Vector3(0, 0, 0.6),
    pointerSpeed: 0,
    pointerWeight: 0,
    pointerInitialized: false,
    wakeScale: 0.5,
    wakeOpacity: 0,
    wakeRot: 0,
    elapsed: 0,
    ndcVec: new THREE.Vector3(),
    rayDir: new THREE.Vector3(),
    diff: new THREE.Vector3(),
    torque: new THREE.Vector3(),
    axis: new THREE.Vector3(),
    deltaQuat: new THREE.Quaternion(),
  };
}

/**
 * Applies a zero-allocation radial shockwave + angular spin burst across all physics bodies.
 * Supports both full-cluster radial bursts (exploded / burstNonce) and localized click impacts.
 */
function applyShockwave(
  bodies: PhysicsBody[],
  originX: number,
  originY: number,
  originZ: number,
  power: number,
  localized: boolean,
): void {
  const n = bodies.length;
  for (let i = 0; i < n; i++) {
    const b = bodies[i];
    const phase = b.spec.phase;

    let dx = b.pos.x - originX;
    let dy = b.pos.y - originY;
    let dz = b.pos.z - originZ;
    let dist = Math.hypot(dx, dy, dz);

    if (dist < 0.14) {
      dx = Math.cos(phase * 1.7 + i);
      dy = Math.sin(phase * 1.7 + i);
      dz = localized ? -0.65 : 0.28;
      dist = Math.hypot(dx, dy, dz) || 1;
    }

    const nx = dx / dist;
    const ny = dy / dist;
    const nz = dz / dist;

    if (localized) {
      const falloff = 1 / (1 + dist * 0.34);
      const kick = power * falloff;
      b.vel.x += nx * kick + -ny * kick * 0.18;
      b.vel.y += ny * kick + nx * kick * 0.18;
      b.vel.z += (nz - 0.38) * kick * 0.68;

      const spinKick = falloff * 7.2;
      b.angVel.x += ny * spinKick + Math.sin(phase) * spinKick * 0.45;
      b.angVel.y += -nx * spinKick + Math.cos(phase) * spinKick * 0.45;
      b.angVel.z += (i % 2 === 0 ? 1 : -1) * spinKick * 0.58;
    } else {
      const variance = 0.84 + 0.34 * Math.abs(Math.sin(phase * 1.9 + i));
      const kick = power * variance;
      b.vel.x += nx * kick + -ny * Math.abs(kick) * 0.2;
      b.vel.y += ny * kick + nx * Math.abs(kick) * 0.2;
      b.vel.z += nz * kick * 0.56;

      const spinScale = Math.min(7.5, Math.abs(power) * 0.62) * variance;
      b.angVel.x += ny * spinScale + Math.sin(phase * 1.3) * spinScale * 0.6;
      b.angVel.y += -nx * spinScale + Math.cos(phase * 1.1) * spinScale * 0.6;
      b.angVel.z += (i % 2 === 0 ? 1 : -1) * spinScale * 0.55;
    }

    // Clamp peak speed so stacked click + explode bursts stay exhilarating yet physically controlled
    const speedSq = b.vel.lengthSq();
    if (speedSq > 676) {
      b.vel.setLength(26);
    }
    const angSq = b.angVel.lengthSq();
    if (angSq > 84.64) {
      b.angVel.setLength(9.2);
    }
  }
}

type ErrorBoundaryProps = {
  children: ReactNode;
  onError: () => void;
};

type ErrorBoundaryState = {
  hasError: boolean;
};

class CanvasErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(): void {
    this.props.onError();
  }

  render(): ReactNode {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

type RuntimeGuardsProps = {
  contextLost: boolean;
  onContextLost: () => void;
  onContextRestored: () => void;
};

function RuntimeGuards({ contextLost, onContextLost, onContextRestored }: RuntimeGuardsProps) {
  const gl = useThree((s) => s.gl);
  const setFrameloop = useThree((s) => s.setFrameloop);
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    const dom = gl.domElement;
    const handleLost = (event: Event) => {
      event.preventDefault();
      onContextLost();
    };
    const handleRestored = () => {
      onContextRestored();
      invalidate();
    };
    dom.addEventListener('webglcontextlost', handleLost, false);
    dom.addEventListener('webglcontextrestored', handleRestored, false);
    return () => {
      dom.removeEventListener('webglcontextlost', handleLost, false);
      dom.removeEventListener('webglcontextrestored', handleRestored, false);
    };
  }, [gl, invalidate, onContextLost, onContextRestored]);

  useEffect(() => {
    const syncFrameloop = () => {
      const visible = document.visibilityState === 'visible';
      const active = visible && !contextLost;
      setFrameloop(active ? 'always' : 'never');
      if (active) invalidate();
    };
    syncFrameloop();
    document.addEventListener('visibilitychange', syncFrameloop);
    return () => {
      document.removeEventListener('visibilitychange', syncFrameloop);
    };
  }, [contextLost, invalidate, setFrameloop]);

  return null;
}

type IglooSceneProps = {
  tier: IglooRenderTier;
  contextEpoch: number;
  scrollProgressRef: RefObject<number>;
  exploded: boolean;
  inspectorOpen: boolean;
  onToggleExplode?: () => void;
  burstNonce?: number;
  onLoadProgress?: (stage: IglooLoadStage, progress: number) => void;
  onSceneReady?: (reason: IglooReadyReason) => void;
};

const CANVAS_STYLE: CSSProperties = { width: '100%', height: '100%', display: 'block' };
const CANVAS_CAMERA = { position: [0, 0.36, 7.6] as [number, number, number], fov: 36, near: 0.1, far: 95 };
const DPR_HIGH: [number, number] = [1, 1.75];
const DPR_MEDIUM: [number, number] = [1, 1.25];
const GL_HIGH = { antialias: true, alpha: false, stencil: false, powerPreference: 'high-performance' as const };
const GL_MEDIUM = { antialias: false, alpha: false, stencil: false, powerPreference: 'default' as const };

function handleCanvasCreated({ gl }: { gl: THREE.WebGLRenderer }) {
  gl.toneMapping = THREE.ACESFilmicToneMapping;
  gl.toneMappingExposure = 1.08;
}

type SoftboxSpec = {
  form: 'rect' | 'ring';
  intensity: number;
  color: string;
  position: readonly [number, number, number];
  rotation?: readonly [number, number, number];
  scale: readonly [number, number, number];
};

/** 与原 drei <Lightformer> 1:1 等价的棚拍柔光箱规格 */
const STUDIO_SOFTBOXES: readonly SoftboxSpec[] = [
  // Intense white overhead key strip — carves razor-sharp specular highlights across crosses
  { form: 'rect', intensity: 4.2, color: '#ffffff', position: [0, 5.4, 2.6], rotation: [Math.PI * 0.42, 0, 0], scale: [11, 3.8, 1] },
  // Crisp white left studio softbox
  { form: 'rect', intensity: 3.6, color: '#f5f9ff', position: [-6.0, 1.0, 1.8], rotation: [0, Math.PI * 0.44, 0], scale: [3.2, 10, 1] },
  // Crisp white right studio softbox
  { form: 'rect', intensity: 3.8, color: '#ffffff', position: [6.0, 0.8, 1.8], rotation: [0, -Math.PI * 0.44, 0], scale: [3.2, 10, 1] },
  // Cool front fill for silky clearcoat reflections on obsidian & cobalt
  { form: 'rect', intensity: 1.9, color: '#ebf1ff', position: [0, 0.5, 6.2], rotation: [0, Math.PI, 0], scale: [7.6, 4.4, 1] },
  // Luminous mist backlight halo ring
  { form: 'ring', intensity: 2.4, color: '#e8f2ff', position: [0, 0.2, -5.8], scale: [6.4, 6.4, 1] },
  // Electric royal-blue bottom bounce — paints signature cobalt reflections on glacier-white & obsidian
  { form: 'rect', intensity: 2.6, color: '#1a2ffb', position: [0, -5.0, 1.5], rotation: [-Math.PI * 0.44, 0, 0], scale: [10, 4.4, 1] },
];

/** 纯 Three.js 棚拍 IBL 柔光箱烘培（完全替代 @react-three/drei Environment/Lightformer） */
const StudioEnvironment = memo(function StudioEnvironment({
  tier,
  contextEpoch,
}: {
  tier: IglooRenderTier;
  contextEpoch: number;
}) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);

  useEffect(() => {
    const resolution = tier === 'high' ? 256 : 128;
    const virtualScene = new THREE.Scene();
    const rectGeo = new THREE.PlaneGeometry(1, 1);
    const ringGeo = new THREE.RingGeometry(0.25, 0.5, 64);
    const materials: THREE.MeshBasicMaterial[] = [];

    for (const spec of STUDIO_SOFTBOXES) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(spec.color).multiplyScalar(spec.intensity),
        toneMapped: false,
        side: THREE.DoubleSide,
      });
      materials.push(mat);

      const mesh = new THREE.Mesh(spec.form === 'ring' ? ringGeo : rectGeo, mat);
      mesh.position.set(spec.position[0], spec.position[1], spec.position[2]);
      mesh.scale.set(spec.scale[0], spec.scale[1], spec.scale[2]);
      if (spec.rotation) {
        mesh.rotation.set(spec.rotation[0], spec.rotation[1], spec.rotation[2]);
      } else {
        mesh.lookAt(0, 0, 0);
      }
      virtualScene.add(mesh);
    }

    const cubeRT = new THREE.WebGLCubeRenderTarget(resolution, {
      type: THREE.HalfFloatType,
    });
    const cubeCamera = new THREE.CubeCamera(0.1, 1000, cubeRT);
    const prevAutoClear = gl.autoClear;
    gl.autoClear = true;
    cubeCamera.update(gl, virtualScene);
    gl.autoClear = prevAutoClear;

    const pmrem = new THREE.PMREMGenerator(gl);
    const envRT = pmrem.fromCubemap(cubeRT.texture);

    // 预滤波完成后立即释放临时几何、材质、6 面立方体 RT 与 PMREM 管线，仅持有最终环境贴图
    rectGeo.dispose();
    ringGeo.dispose();
    for (const mat of materials) mat.dispose();
    cubeRT.dispose();
    pmrem.dispose();

    scene.environment = envRT.texture;

    return () => {
      if (scene.environment === envRT.texture) {
        scene.environment = null;
      }
      envRT.dispose();
    };
  }, [gl, scene, tier, contextEpoch]);

  return null;
});

const IglooSceneContent = memo(function IglooSceneContent({
  tier,
  contextEpoch,
  scrollProgressRef,
  exploded,
  inspectorOpen,
  onToggleExplode,
  burstNonce,
  onLoadProgress,
  onSceneReady,
}: IglooSceneProps) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);

  const bodyCount = tier === 'high' ? 30 : 18;
  const sim = useMemo(() => createSimulation(bodyCount), [bodyCount]);

  // React 19 Strict Mode safe lifecycle: build GPU resources in useEffect, store in state, dispose on cleanup
  const [sculptureRes, setSculptureRes] = useState<SculptureResources | null>(null);
  const [terrainRes, setTerrainRes] = useState<TerrainResources | null>(null);

  // 首屏真实加载进度与首帧提交就绪门控 refs（严格幂等且零每帧分配）
  const onLoadProgressRef = useRef(onLoadProgress);
  onLoadProgressRef.current = onLoadProgress;
  const onSceneReadyRef = useRef(onSceneReady);
  onSceneReadyRef.current = onSceneReady;
  const allBodiesMountedRef = useRef(false);
  const envWaitFramesRef = useRef(0);
  const renderedFramesRef = useRef(0);
  const sceneReadyNotifiedRef = useRef(false);

  // Scene imperative refs (zero allocations in useFrame)
  const bodyGroupRefs = useRef<Array<THREE.Group | null>>([]);
  const initializedObjectsRef = useRef<WeakSet<THREE.Object3D>>(new WeakSet());
  const bodyRefCallbacks = useMemo(
    () =>
      Array.from({ length: bodyCount }, (_, idx) => (node: THREE.Group | null) => {
        bodyGroupRefs.current[idx] = node;
      }),
    [bodyCount],
  );
  const wakeRingRef = useRef<THREE.Mesh | null>(null);
  const coreHaloGroupRef = useRef<THREE.Group | null>(null);
  const coreHaloOuterRef = useRef<THREE.Mesh | null>(null);
  const coreHaloInnerRef = useRef<THREE.Mesh | null>(null);
  const coreLightRef = useRef<THREE.PointLight | null>(null);

  // Glacial alpine terrain refs
  const ridgeGroupRef = useRef<THREE.Group | null>(null);
  const distantGroupRef = useRef<THREE.Group | null>(null);
  const mistGroupRef = useRef<THREE.Group | null>(null);

  // Lighting refs
  const keyLightRef = useRef<THREE.DirectionalLight | null>(null);
  const rimLightRef = useRef<THREE.DirectionalLight | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const bounceLightRef = useRef<THREE.DirectionalLight | null>(null);

  // Live prop & interaction refs
  const explodedRef = useRef(exploded);
  const inspectorOpenRef = useRef(inspectorOpen);
  const onToggleRef = useRef(onToggleExplode);
  const prevExplodedRef = useRef(exploded);
  const prevBurstNonceRef = useRef<number | undefined>(burstNonce);
  const lastClickBlastMsRef = useRef(0);
  const lastExplodeToggleMsRef = useRef(0);

  // Global pointer state (works cleanly even when cursor sweeps across the Hero phone or HUD)
  const pointerMetaRef = useRef({
    ndcX: 0,
    ndcY: 0,
    inside: false,
    hasMoved: false,
    lastMoveMs: 0,
  });
  const pointerParallaxSmoothRef = useRef({ x: 0, y: 0 });

  // Animated state scalars
  const animStateRef = useRef({
    scrollSmooth: 0,
    prevScroll: 0,
    explodeSmooth: exploded ? 1 : 0,
    inspectorSmooth: inspectorOpen ? 1 : 0,
  });

  // Pre-allocated atmosphere scratch objects
  const [scratch] = useState(() => ({
    bgColor: COLOR_HERO_MIST.clone(),
    fogObj: new THREE.FogExp2(COLOR_HERO_MIST.getHex(), 0.036),
    lookTarget: new THREE.Vector3(0, 0.1, -0.6),
    keyCol: COLOR_KEY_DAY.clone(),
    rimCol: COLOR_RIM_DAY.clone(),
  }));

  useEffect(() => {
    explodedRef.current = exploded;
    const prev = prevExplodedRef.current;
    prevExplodedRef.current = exploded;
    if (exploded !== prev) {
      const now = performance.now();
      lastExplodeToggleMsRef.current = now;
      const recentlyClicked = now - lastClickBlastMsRef.current < 140;
      if (exploded) {
        applyShockwave(sim.bodies, 0, 0.1, 0, recentlyClicked ? 6.2 : 13.5, false);
      } else {
        applyShockwave(sim.bodies, 0, 0.1, 0, recentlyClicked ? -2.6 : -5.4, false);
      }
    }
  }, [exploded, sim]);

  useEffect(() => {
    if (burstNonce === undefined) {
      prevBurstNonceRef.current = undefined;
      return;
    }
    if (prevBurstNonceRef.current !== undefined && burstNonce !== prevBurstNonceRef.current) {
      // Avoid double-firing against simultaneous exploded toggle bursts
      if (performance.now() - lastExplodeToggleMsRef.current > 60) {
        applyShockwave(sim.bodies, 0, 0.1, 0, 11.8, false);
      }
    }
    prevBurstNonceRef.current = burstNonce;
  }, [burstNonce, sim]);

  useEffect(() => {
    inspectorOpenRef.current = inspectorOpen;
  }, [inspectorOpen]);

  useEffect(() => {
    onToggleRef.current = onToggleExplode;
  }, [onToggleExplode]);

  // Attach procedural scene background & exponential fog safely
  useEffect(() => {
    scene.background = scratch.bgColor;
    scene.fog = scratch.fogObj;
    return () => {
      if (scene.background === scratch.bgColor) scene.background = null;
      if (scene.fog === scratch.fogObj) scene.fog = null;
    };
  }, [scene, scratch]);

  // Create & dispose all procedural Three.js resources safely under React 19 Strict Mode
  useEffect(() => {
    allBodiesMountedRef.current = false;
    envWaitFramesRef.current = 0;
    renderedFramesRef.current = 0;

    const maxAnisotropy = gl.capabilities.getMaxAnisotropy();
    const nextSculpture = createSculptureResources(tier, maxAnisotropy);
    onLoadProgressRef.current?.('sculpture-built', 72);
    const nextTerrain = createTerrainResources(tier);
    onLoadProgressRef.current?.('terrain-built', 84);
    setSculptureRes(nextSculpture);
    setTerrainRes(nextTerrain);
    return () => {
      allBodiesMountedRef.current = false;
      envWaitFramesRef.current = 0;
      renderedFramesRef.current = 0;
      setSculptureRes(null);
      setTerrainRes(null);
      nextSculpture.dispose();
      nextTerrain.dispose();
    };
  }, [gl, tier, contextEpoch]);

  // One-time initialization per mounted Three.js object (guarded by WeakSet so React re-renders
  // NEVER reset light intensities, halo position, snow ridge height, or cross transforms)
  useLayoutEffect(() => {
    const seen = initializedObjectsRef.current;

    if (hemiLightRef.current && !seen.has(hemiLightRef.current)) {
      hemiLightRef.current.color.set('#eef4ff');
      hemiLightRef.current.groundColor.set('#626b7a');
      hemiLightRef.current.intensity = 1.15;
      seen.add(hemiLightRef.current);
    }
    if (keyLightRef.current && !seen.has(keyLightRef.current)) {
      keyLightRef.current.position.set(4.0, 5.8, 5.2);
      keyLightRef.current.intensity = 1.85;
      keyLightRef.current.color.set('#ffffff');
      seen.add(keyLightRef.current);
    }
    if (rimLightRef.current && !seen.has(rimLightRef.current)) {
      rimLightRef.current.position.set(-4.8, 3.4, -4.8);
      rimLightRef.current.intensity = 1.55;
      rimLightRef.current.color.set('#ffffff');
      seen.add(rimLightRef.current);
    }
    if (bounceLightRef.current && !seen.has(bounceLightRef.current)) {
      bounceLightRef.current.position.set(-3.2, -3.5, 3.0);
      bounceLightRef.current.intensity = 0.64;
      bounceLightRef.current.color.set('#6b84ff');
      seen.add(bounceLightRef.current);
    }
    if (ridgeGroupRef.current && !seen.has(ridgeGroupRef.current)) {
      ridgeGroupRef.current.position.set(0, -2.35, -1.6);
      seen.add(ridgeGroupRef.current);
    }
    if (distantGroupRef.current && !seen.has(distantGroupRef.current)) {
      distantGroupRef.current.position.set(0, -1.2, 0);
      seen.add(distantGroupRef.current);
    }
    if (mistGroupRef.current && !seen.has(mistGroupRef.current)) {
      mistGroupRef.current.position.set(0, -1.5, 0);
      seen.add(mistGroupRef.current);
    }
    if (coreHaloGroupRef.current && !seen.has(coreHaloGroupRef.current)) {
      coreHaloGroupRef.current.position.set(0, 0.12, -2.85);
      seen.add(coreHaloGroupRef.current);
    }
    if (coreLightRef.current && !seen.has(coreLightRef.current)) {
      coreLightRef.current.color.set('#eef6ff');
      coreLightRef.current.intensity = 0.85;
      coreLightRef.current.distance = 11.0;
      coreLightRef.current.decay = 2;
      coreLightRef.current.position.set(0, 0, 1.2);
      seen.add(coreLightRef.current);
    }
    for (let i = 0; i < sim.bodies.length; i++) {
      const node = bodyGroupRefs.current[i];
      if (node && !seen.has(node)) {
        const body = sim.bodies[i];
        node.position.copy(body.pos);
        node.quaternion.copy(body.quat);
        node.scale.setScalar(body.spec.scale);
        seen.add(node);
      }
    }

    if (sculptureRes && terrainRes && sim.bodies.length > 0) {
      let allMounted = true;
      for (let i = 0; i < sim.bodies.length; i += 1) {
        if (!bodyGroupRefs.current[i]) {
          allMounted = false;
          break;
        }
      }
      allBodiesMountedRef.current = allMounted;
      if (allMounted) {
        onLoadProgressRef.current?.('scene-mounted', 90);
      }
    } else {
      allBodiesMountedRef.current = false;
    }
  }, [terrainRes, sculptureRes, sim]);

  // Global passive pointer listener + cross-iframe virtual pointer bridge (zero dead zones over Vue phone)
  useEffect(() => {
    const updatePointerFromClient = (clientX: number, clientY: number) => {
      if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      const meta = pointerMetaRef.current;
      meta.ndcX = (clientX / w) * 2 - 1;
      meta.ndcY = -((clientY / h) * 2 - 1);
      meta.inside = true;
      meta.hasMoved = true;
      meta.lastMoveMs = performance.now();
    };

    const handlePointerMove = (e: PointerEvent) => {
      updatePointerFromClient(e.clientX, e.clientY);
    };

    const handleVirtualPointer = (e: Event) => {
      const detail = (e as CustomEvent<{ clientX?: number; clientY?: number } | null>).detail;
      if (!detail || typeof detail.clientX !== 'number' || typeof detail.clientY !== 'number') {
        return;
      }
      updatePointerFromClient(detail.clientX, detail.clientY);
    };

    const handlePointerLeave = () => {
      pointerMetaRef.current.inside = false;
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('igloo-virtual-pointer', handleVirtualPointer);
    document.documentElement.addEventListener('pointerleave', handlePointerLeave, {
      passive: true,
    });
    window.addEventListener('blur', handlePointerLeave);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('igloo-virtual-pointer', handleVirtualPointer);
      document.documentElement.removeEventListener('pointerleave', handlePointerLeave);
      window.removeEventListener('blur', handlePointerLeave);
      document.body.style.cursor = '';
    };
  }, []);

  const handleBodyPointerOver = useCallback((e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    document.body.style.cursor = 'pointer';
  }, []);

  const handleBodyPointerOut = useCallback(() => {
    document.body.style.cursor = '';
  }, []);

  const handleBodyClick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      lastClickBlastMsRef.current = performance.now();
      applyShockwave(sim.bodies, e.point.x, e.point.y, e.point.z, 13.8, true);
      onToggleRef.current?.();
    },
    [sim],
  );

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.033);
    if (dt <= 0) return;

    sim.elapsed += dt;
    const t = sim.elapsed;

    const anim = animStateRef.current;
    const rawScroll = clamp01(scrollProgressRef.current ?? 0);
    anim.scrollSmooth = THREE.MathUtils.damp(anim.scrollSmooth, rawScroll, 7.2, dt);
    const s = anim.scrollSmooth;
    const scrollVel = (s - anim.prevScroll) / Math.max(dt, 0.001);
    anim.prevScroll = s;

    // Smooth inspector & exploded blends
    anim.inspectorSmooth = THREE.MathUtils.damp(
      anim.inspectorSmooth,
      inspectorOpenRef.current ? 1 : 0,
      5.5,
      dt,
    );
    const insp = anim.inspectorSmooth;

    anim.explodeSmooth = THREE.MathUtils.damp(
      anim.explodeSmooth,
      explodedRef.current ? 1 : 0,
      5.0,
      dt,
    );
    const ex = anim.explodeSmooth;

    // Smooth subtle parallax vector for camera & terrain
    const meta = pointerMetaRef.current;
    const parallaxTargetX = meta.inside ? meta.ndcX : 0;
    const parallaxTargetY = meta.inside ? meta.ndcY : 0;
    pointerParallaxSmoothRef.current.x = THREE.MathUtils.damp(
      pointerParallaxSmoothRef.current.x,
      parallaxTargetX,
      4.2,
      dt,
    );
    pointerParallaxSmoothRef.current.y = THREE.MathUtils.damp(
      pointerParallaxSmoothRef.current.y,
      parallaxTargetY,
      4.2,
      dt,
    );
    const px = pointerParallaxSmoothRef.current.x;
    const py = pointerParallaxSmoothRef.current.y;

    // Spatial zone progress curves:
    // Hero (0.00–0.18) -> Vertical Mist Shaft (0.18–0.65) -> Dark Volumetric Void (0.65–1.00)
    const shaftIn = smoothstep(0.14, 0.25, s);
    const shaftOut = smoothstep(0.62, 0.74, s);
    const shaftPresence = shaftIn * (1 - shaftOut);
    const voidT = smoothstep(0.65, 0.84, s);
    const darkFactor = Math.max(voidT, insp);

    // 1. Atmosphere & Exponential Fog Transitions (#A0A5B1 -> #A8AEB8 -> #14181F)
    scratch.bgColor.copy(COLOR_HERO_MIST);
    scratch.bgColor.lerp(COLOR_SHAFT_MIST, smoothstep(0.15, 0.28, s));
    scratch.bgColor.lerp(COLOR_VOID_DARK, voidT);
    if (insp > 0.001) {
      scratch.bgColor.lerp(COLOR_VOID_DARK, insp);
    }

    scratch.fogObj.color.copy(scratch.bgColor);
    scratch.fogObj.density =
      0.036 + shaftPresence * 0.011 + voidT * 0.018 + insp * 0.014;

    // 2. Adaptive Glacial Studio Lighting
    if (hemiLightRef.current) {
      hemiLightRef.current.intensity = THREE.MathUtils.lerp(1.15, 0.28, darkFactor);
    }
    if (keyLightRef.current) {
      scratch.keyCol.copy(COLOR_KEY_DAY).lerp(COLOR_KEY_VOID, darkFactor);
      keyLightRef.current.color.copy(scratch.keyCol);
      keyLightRef.current.intensity = THREE.MathUtils.lerp(1.85, 0.56, darkFactor);
    }
    if (rimLightRef.current) {
      scratch.rimCol.copy(COLOR_RIM_DAY).lerp(COLOR_RIM_VOID, darkFactor);
      rimLightRef.current.color.copy(scratch.rimCol);
      rimLightRef.current.intensity = THREE.MathUtils.lerp(1.55, 2.15, darkFactor);
    }
    if (bounceLightRef.current) {
      bounceLightRef.current.intensity = THREE.MathUtils.lerp(0.64, 0.42, darkFactor);
    }

    // 3. Glacial Alpine Snow Ridge & Mountain Descent Illusion
    const ridgeLiftT = smoothstep(0.15, 0.37, s);
    if (ridgeGroupRef.current) {
      ridgeGroupRef.current.position.y = THREE.MathUtils.lerp(-2.35, 13.8, ridgeLiftT);
      ridgeGroupRef.current.position.x = -px * 0.26 * (1 - ridgeLiftT);
      ridgeGroupRef.current.visible = ridgeLiftT < 0.99 && insp < 0.96;
    }
    if (distantGroupRef.current) {
      distantGroupRef.current.position.y = THREE.MathUtils.lerp(-1.2, 10.8, ridgeLiftT);
      distantGroupRef.current.position.x = -px * 0.46 * (1 - ridgeLiftT);
      distantGroupRef.current.visible = ridgeLiftT < 0.99 && insp < 0.96;
    }
    if (mistGroupRef.current) {
      mistGroupRef.current.position.y = THREE.MathUtils.lerp(-1.5, 9.2, ridgeLiftT);
      mistGroupRef.current.visible = ridgeLiftT < 0.98 && insp < 0.95;
    }
    if (terrainRes) {
      const ridgeOpacity = (1 - smoothstep(0.24, 0.38, s)) * (1 - insp * 0.88);
      terrainRes.materials.mistVeil.opacity = 0.22 * ridgeOpacity;
      terrainRes.materials.distantNear.opacity = 0.92 * ridgeOpacity;
      terrainRes.materials.distantFar.opacity = 0.78 * ridgeOpacity;
      terrainRes.materials.snow.opacity = THREE.MathUtils.lerp(0.66, 0.22, darkFactor);
      const scrollLiftBoost = Math.max(-2.2, Math.min(3.6, scrollVel * 14.0));
      stepSnowParticles(
        terrainRes.geometries.snowParticles,
        terrainRes.snowParams,
        dt,
        t,
        scrollLiftBoost,
      );
    }

    // 4. Camera Choreography (responsive framing + gentle parallax)
    const aspect = state.size.width / Math.max(1, state.size.height);
    const portrait = smoothstep(1.08, 0.72, aspect);

    const camBaseZ = THREE.MathUtils.lerp(7.6, 9.2, portrait);
    const camZ = camBaseZ - shaftPresence * 0.25 + voidT * 1.05 + insp * 0.9;
    const camY =
      THREE.MathUtils.lerp(0.36, 0.08, shaftIn) +
      Math.sin(t * 0.34) * 0.04 +
      py * 0.16;
    const camX = px * 0.34;

    state.camera.position.x = THREE.MathUtils.damp(state.camera.position.x, camX, 4.4, dt);
    state.camera.position.y = THREE.MathUtils.damp(state.camera.position.y, camY, 4.4, dt);
    state.camera.position.z = THREE.MathUtils.damp(state.camera.position.z, camZ, 4.4, dt);
    scratch.lookTarget.set(0, THREE.MathUtils.lerp(0.1, 0.02, shaftIn), -0.6);
    state.camera.lookAt(scratch.lookTarget);

    // 5. Global Pointer Projection onto Interaction Plane (z = 0.6) + Snappy Lusion Stillness Decay
    const idleSec = meta.hasMoved ? (performance.now() - meta.lastMoveMs) * 0.001 : 99;
    let targetPointerWeight = 0;
    if (meta.hasMoved && meta.inside && !inspectorOpenRef.current) {
      if (idleSec < 0.45) {
        targetPointerWeight = 1;
      } else {
        targetPointerWeight = Math.max(0, 1 - (idleSec - 0.45) / 0.65);
      }
    }
    sim.pointerWeight = THREE.MathUtils.damp(
      sim.pointerWeight,
      targetPointerWeight,
      targetPointerWeight > sim.pointerWeight ? 18.0 : 4.2,
      dt,
    );

    if (meta.hasMoved) {
      sim.ndcVec.set(meta.ndcX, meta.ndcY, 0.5).unproject(state.camera);
      sim.rayDir.subVectors(sim.ndcVec, state.camera.position);
      const tPlane =
        Math.abs(sim.rayDir.z) > 1e-4 ? (0.6 - state.camera.position.z) / sim.rayDir.z : 1;
      const clampedT = THREE.MathUtils.clamp(tPlane, 0.5, 24);
      sim.pointerTarget.copy(state.camera.position).addScaledVector(sim.rayDir, clampedT);

      if (!sim.pointerInitialized) {
        sim.pointerSmooth.copy(sim.pointerTarget);
        sim.pointerPrev.copy(sim.pointerTarget);
        sim.pointerVel.set(0, 0, 0);
        sim.pointerSpeed = 0;
        sim.pointerInitialized = true;
      } else {
        sim.pointerPrev.copy(sim.pointerSmooth);
        sim.pointerSmooth.lerp(sim.pointerTarget, 1 - Math.exp(-22 * dt));
        sim.pointerVel
          .subVectors(sim.pointerSmooth, sim.pointerPrev)
          .divideScalar(Math.max(dt, 0.004));
        const rawSpeedSq = sim.pointerVel.lengthSq();
        if (rawSpeedSq > 784) {
          sim.pointerVel.setLength(28);
        }
        const instSpeed = Math.min(28, Math.sqrt(Math.min(rawSpeedSq, 784)));
        sim.pointerSpeed = THREE.MathUtils.damp(
          sim.pointerSpeed,
          instSpeed,
          instSpeed > sim.pointerSpeed ? 24.0 : 8.5,
          dt,
        );
      }
    } else {
      sim.pointerSpeed = THREE.MathUtils.damp(sim.pointerSpeed, 0, 8.5, dt);
    }

    // 6. Scroll Beats (LAYER_01 phone left / LAYER_02 phone right / LAYER_03 phone left)
    const focus1 = beatFocus(s, 0.16, 0.38);
    const focus2 = beatFocus(s, 0.33, 0.55);
    const focus3 = beatFocus(s, 0.5, 0.72);

    // 7. Full 3D Lusion Physics Step: Magnetic Spring + Velocity-Amplified Repulsor + Billiard Chains
    const { viewport } = state;
    const clusterScale = THREE.MathUtils.clamp(viewport.width / 8.8, 0.68, 1.08);
    const xSpread = THREE.MathUtils.clamp(aspect / 1.65, 0.62, 1.12);
    const explodeRadiusMult = THREE.MathUtils.lerp(1.0, 1.45, ex);
    const zoneRadialMult = 1.0 + shaftPresence * 0.24 + darkFactor * 0.24;
    const radialMult = explodeRadiusMult * zoneRadialMult;
    const zoneZShift = -shaftPresence * 1.05 - voidT * 1.55 - insp * 1.3;
    const shaftShiftX = (focus1 * 0.28 - focus2 * 0.28 + focus3 * 0.26) * (1 - portrait);
    const scrollLiftY = THREE.MathUtils.clamp(-scrollVel * 0.62, -0.52, 0.52);

    const bodies = sim.bodies;
    const n = bodies.length;
    const springK = THREE.MathUtils.lerp(3.8, 2.3, ex);
    const linDamp = Math.pow(0.962, dt * 60);
    const angRelax = 1 - Math.pow(0.955, dt * 60);
    const baseRadius = 4.35 * clusterScale;
    const pointerRadius = baseRadius + Math.min(1.1, sim.pointerSpeed * 0.085) * clusterScale;
    const pointerRadiusSq = pointerRadius * pointerRadius;
    const coreRadius = pointerRadius * 0.42;
    const speedBoost = 1 + Math.min(2.6, sim.pointerSpeed * 0.19);
    const frameScale = dt * 60;

    for (let i = 0; i < n; i++) {
      const b = bodies[i];
      const spec = b.spec;

      // Dynamic architectural home anchor (wreath in Hero -> widened drifting depth in Mist Shaft)
      let hx = spec.home[0] * xSpread * radialMult;
      let hy = spec.home[1] * radialMult;
      const hz = spec.home[2] * explodeRadiusMult + zoneZShift;

      if (shaftPresence > 0.002) {
        const orbitAngle =
          shaftPresence * (s * 0.72 * spec.shaftOrbitSign + Math.sin(t * 0.25 + spec.phase) * 0.1);
        const ca = Math.cos(orbitAngle);
        const sa = Math.sin(orbitAngle);
        const rx = hx * ca - hy * sa;
        const ry = hx * sa + hy * ca;
        hx = rx + shaftShiftX;
        hy = ry;
      }

      const targetX = hx + Math.sin(t * 0.48 + spec.phase) * spec.driftAmp[0];
      const targetY =
        hy + 0.1 + Math.cos(t * 0.42 + spec.phase * 1.25) * spec.driftAmp[1] + scrollLiftY;
      const targetZ = hz + Math.sin(t * 0.36 + spec.phase * 0.8) * spec.driftAmp[2];

      // Snappy magnetic spring restoration force (~50–60% surge within 0.5s, full re-close ~1.5s)
      b.vel.x += (targetX - b.pos.x) * springK * dt;
      b.vel.y += (targetY - b.pos.y) * (springK + 0.15) * dt;
      b.vel.z += (targetZ - b.pos.z) * (springK + 0.8) * dt;

      // 3D Velocity-Amplified Repulsor Sphere + Hard-Core Exclusion + Swipe Carry + Tumbling Torque
      if (sim.pointerWeight > 0.005) {
        sim.diff.subVectors(b.pos, sim.pointerSmooth);
        const dzWeighted = sim.diff.z * 0.36;
        const distSq = sim.diff.x * sim.diff.x + sim.diff.y * sim.diff.y + dzWeighted * dzWeighted;

        if (distSq < pointerRadiusSq) {
          const dist = Math.sqrt(distSq);
          const falloff = 1 - dist / pointerRadius;
          const strength = Math.pow(falloff, 1.25) * sim.pointerWeight;

          // Normalize push vector (bias subtly into -z so foreground crosses scatter in dramatic 3D)
          if (dist > 0.0001) {
            const invDist = 1 / dist;
            sim.diff.set(sim.diff.x * invDist, sim.diff.y * invDist, dzWeighted * invDist - 0.16);
          } else {
            sim.diff.set(Math.cos(spec.phase), Math.sin(spec.phase), -0.35);
          }
          sim.diff.normalize();

          // Velocity-amplified radial blast
          b.vel.addScaledVector(sim.diff, strength * 68.0 * speedBoost * dt);

          // Hard inner-core exclusion blast + gentle outward position nudge
          if (dist < coreRadius) {
            const coreFactor = (1 - dist / coreRadius) * sim.pointerWeight;
            b.vel.addScaledVector(sim.diff, coreFactor * 95.0 * dt);
            b.pos.addScaledVector(sim.diff, coreFactor * 0.11 * frameScale);
          }

          // Strong swipe momentum carry along cursor slash vector
          b.vel.addScaledVector(sim.pointerVel, strength * 3.1 * dt);

          // Dramatic 3D tumbling torque (cross-product swipe spin + radial tumble burst)
          sim.torque.crossVectors(sim.diff, sim.pointerVel);
          b.angVel.addScaledVector(sim.torque, strength * 1.45 * dt);
          const radialSpin = strength * 8.5 * speedBoost * dt;
          b.angVel.x += sim.diff.y * radialSpin;
          b.angVel.y -= sim.diff.x * radialSpin;
          b.angVel.z += spec.shaftOrbitSign * radialSpin * 0.32;
        }
      }
    }

    // Pairwise Chain-Reaction Billiard Collisions (elastic momentum transfer + knock-on tumbling)
    for (let i = 0; i < n; i++) {
      const a = bodies[i];
      for (let j = i + 1; j < n; j++) {
        const b = bodies[j];
        sim.diff.subVectors(a.pos, b.pos);
        const minDist =
          (a.spec.collisionRadius * a.spec.scale + b.spec.collisionRadius * b.spec.scale) *
          0.85 *
          clusterScale;
        const distSq = sim.diff.lengthSq();

        if (distSq < minDist * minDist) {
          let dist = Math.sqrt(distSq);
          if (dist < 0.0001) {
            sim.diff.set(1, 0.3, 0.2).normalize();
            dist = 0.0001;
          } else {
            sim.diff.divideScalar(dist);
          }

          const overlap = minDist - dist;
          const force = overlap * 32.0 * dt;
          a.vel.addScaledVector(sim.diff, force);
          b.vel.addScaledVector(sim.diff, -force);

          const sep = overlap * 0.36;
          a.pos.addScaledVector(sim.diff, sep);
          b.pos.addScaledVector(sim.diff, -sep);

          // Elastic normal velocity transfer (restitution e = 0.42) so blasted crosses smash neighbors
          const impactDot =
            (a.vel.x - b.vel.x) * sim.diff.x +
            (a.vel.y - b.vel.y) * sim.diff.y +
            (a.vel.z - b.vel.z) * sim.diff.z;
          if (impactDot < 0) {
            const bounce = -0.5 * (1 + 0.42) * impactDot;
            a.vel.addScaledVector(sim.diff, bounce);
            b.vel.addScaledVector(sim.diff, -bounce);

            const spinTransfer = Math.min(2.4, bounce * 0.24);
            a.angVel.x += sim.diff.y * spinTransfer;
            a.angVel.y -= sim.diff.x * spinTransfer;
            b.angVel.x -= sim.diff.y * spinTransfer;
            b.angVel.y += sim.diff.x * spinTransfer;
          }

          a.angVel.x += sim.diff.y * overlap * 1.15 * dt;
          a.angVel.y -= sim.diff.x * overlap * 1.15 * dt;
          b.angVel.x -= sim.diff.y * overlap * 1.15 * dt;
          b.angVel.y += sim.diff.x * overlap * 1.15 * dt;
        }
      }
    }

    // Integrate linear velocity, soft viewport bounds, quaternion spin, and sync Three.js transforms
    const boundBoost = 1 + ex * 0.34 + shaftPresence * 0.16;
    const maxBoundX = Math.max(4.6, viewport.width * 0.66) * boundBoost;
    const maxBoundY = Math.max(3.0, viewport.height * 0.66) * boundBoost;
    const maxZ = 1.65;
    const minZ = -4.6;
    const scaleDim = THREE.MathUtils.lerp(1.0, 0.92, darkFactor);

    for (let i = 0; i < n; i++) {
      const b = bodies[i];
      b.vel.multiplyScalar(linDamp);
      const velSq = b.vel.lengthSq();
      if (velSq > 676) {
        b.vel.setLength(26);
      }
      b.pos.addScaledVector(b.vel, dt);

      if (b.pos.x > maxBoundX) {
        b.pos.x = maxBoundX;
        b.vel.x *= -0.55;
      } else if (b.pos.x < -maxBoundX) {
        b.pos.x = -maxBoundX;
        b.vel.x *= -0.55;
      }
      if (b.pos.y > maxBoundY) {
        b.pos.y = maxBoundY;
        b.vel.y *= -0.55;
      } else if (b.pos.y < -maxBoundY) {
        b.pos.y = -maxBoundY;
        b.vel.y *= -0.55;
      }
      if (b.pos.z > maxZ) {
        b.pos.z = maxZ;
        b.vel.z *= -0.55;
      } else if (b.pos.z < minZ) {
        b.pos.z = minZ;
        b.vel.z *= -0.55;
      }

      b.angVel.lerp(b.baseAngVel, angRelax);
      const angSpeed = b.angVel.length();
      if (angSpeed > 9.2) {
        b.angVel.multiplyScalar(9.2 / angSpeed);
      }

      const speedAfterClamp = b.angVel.length();
      if (speedAfterClamp > 0.0001) {
        sim.axis.copy(b.angVel).divideScalar(speedAfterClamp);
        sim.deltaQuat.setFromAxisAngle(sim.axis, speedAfterClamp * dt);
        b.quat.premultiply(sim.deltaQuat).normalize();
      }

      const group = bodyGroupRefs.current[i];
      if (group) {
        group.position.copy(b.pos);
        group.quaternion.copy(b.quat);
        const bodyScale = b.spec.scale * clusterScale * scaleDim;
        group.scale.set(bodyScale, bodyScale, bodyScale);
      }
    }

    // 7b. Subtle Glacial/Cobalt Cursor Wake Ring (purely velocity-driven; completely invisible at rest)
    if (wakeRingRef.current && sculptureRes) {
      const speedNorm = clamp01((sim.pointerSpeed - 1.4) / 14.0);
      const wakeEnergy = speedNorm * sim.pointerWeight * (1 - insp);
      const targetWakeOpacity = wakeEnergy * THREE.MathUtils.lerp(0.38, 0.24, darkFactor);
      const targetWakeScale = (0.62 + speedNorm * 1.45) * clusterScale;

      sim.wakeOpacity = THREE.MathUtils.damp(
        sim.wakeOpacity,
        targetWakeOpacity,
        targetWakeOpacity > sim.wakeOpacity ? 16.0 : 6.5,
        dt,
      );
      sim.wakeScale = THREE.MathUtils.damp(
        sim.wakeScale,
        targetWakeScale,
        targetWakeScale > sim.wakeScale ? 14.0 : 5.5,
        dt,
      );
      sim.wakeRot += dt * (0.45 + speedNorm * 2.2);

      const wakeVisible = sim.wakeOpacity > 0.004;
      wakeRingRef.current.visible = wakeVisible;
      if (wakeVisible) {
        wakeRingRef.current.position.set(
          sim.pointerSmooth.x,
          sim.pointerSmooth.y,
          sim.pointerSmooth.z + 0.04,
        );
        wakeRingRef.current.scale.set(sim.wakeScale, sim.wakeScale, 1);
        wakeRingRef.current.rotation.z = sim.wakeRot;
        sculptureRes.materials.wakeRing.opacity = sim.wakeOpacity;
      } else {
        sculptureRes.materials.wakeRing.opacity = 0;
      }
    }

    // 8. Soft Luminous Glacial Backlit Core Halo strictly behind all 3D crosses (calm, zero scroll jumping)
    if (coreHaloGroupRef.current) {
      const haloTargetX = px * 0.12;
      const haloTargetY = 0.12;
      const haloTargetZ = -2.85 - voidT * 1.1 - insp * 0.9;

      coreHaloGroupRef.current.position.x = THREE.MathUtils.damp(
        coreHaloGroupRef.current.position.x,
        haloTargetX,
        3.2,
        dt,
      );
      coreHaloGroupRef.current.position.y = THREE.MathUtils.damp(
        coreHaloGroupRef.current.position.y,
        haloTargetY,
        3.2,
        dt,
      );
      coreHaloGroupRef.current.position.z = THREE.MathUtils.damp(
        coreHaloGroupRef.current.position.z,
        haloTargetZ,
        3.2,
        dt,
      );
    }

    const haloPulse = 1 + Math.sin(t * 0.45) * 0.015;
    if (coreHaloOuterRef.current) {
      const sOuter = (1.0 + ex * 0.16) * haloPulse;
      coreHaloOuterRef.current.scale.set(sOuter, sOuter, 1);
    }
    if (coreHaloInnerRef.current) {
      const sInner = (0.94 + ex * 0.18) * haloPulse;
      coreHaloInnerRef.current.scale.set(sInner, sInner, 1);
    }
    if (coreLightRef.current) {
      coreLightRef.current.intensity =
        (0.85 + ex * 0.45) * THREE.MathUtils.lerp(1.0, 0.32, darkFactor);
    }

    // 9. Graceful Studio Material Adaptation in Dark Volumetric Void / Inspector
    if (sculptureRes) {
      const mat = sculptureRes.materials;
      const envDim = THREE.MathUtils.lerp(1.0, 0.44, darkFactor);
      const haloDim = THREE.MathUtils.lerp(1.0, 0.14, darkFactor);

      mat.cobalt.envMapIntensity = 1.65 * envDim;
      mat.white.envMapIntensity = 1.3 * envDim;
      mat.obsidian.envMapIntensity = 1.9 * envDim;
      mat.crystalCobalt.envMapIntensity = 1.7 * envDim;
      mat.crystalWhite.envMapIntensity = 1.45 * envDim;
      mat.crystalObsidian.envMapIntensity = 1.9 * envDim;
      mat.crystalEdge.opacity = (0.4 + ex * 0.16) * THREE.MathUtils.lerp(1.0, 0.24, darkFactor);

      mat.coreHaloOuter.opacity = (0.2 + ex * 0.1) * haloDim;
      mat.coreHaloInner.opacity = (0.22 + ex * 0.12) * haloDim;
    }

    // 10. WebGL 首帧真就绪门控：确认资源、全部物理体、IBL 环境光就绪并至少完成首个完整帧提交后再放行
    if (!sceneReadyNotifiedRef.current && sculptureRes && terrainRes) {
      let allBodiesMounted = allBodiesMountedRef.current;
      if (!allBodiesMounted) {
        allBodiesMounted = n > 0;
        for (let i = 0; i < n; i += 1) {
          if (!bodyGroupRefs.current[i]) {
            allBodiesMounted = false;
            break;
          }
        }
        allBodiesMountedRef.current = allBodiesMounted;
      }

      if (allBodiesMounted) {
        const envReady = state.scene.environment !== null || envWaitFramesRef.current >= 6;
        if (!envReady) {
          envWaitFramesRef.current += 1;
        } else {
          renderedFramesRef.current += 1;
          if (renderedFramesRef.current >= 2) {
            sceneReadyNotifiedRef.current = true;
            onSceneReadyRef.current?.('webgl');
          }
        }
      }
    }
  });

  return (
    <>
      {/* Procedural Lusion × Igloo Studio Softbox Environment (memoized; rebuilt only on WebGL context restore) */}
      <StudioEnvironment tier={tier} contextEpoch={contextEpoch} />

      {/* Adaptive Direct Glacial & Studio Lights (initialized once via useLayoutEffect, animated smoothly in useFrame) */}
      <hemisphereLight ref={hemiLightRef} />
      <directionalLight ref={keyLightRef} />
      <directionalLight ref={rimLightRef} />
      <directionalLight ref={bounceLightRef} />

      {/* Exterior Glacial Mist World: Alpine Snowy Ridge, Distant Peaks, Mist Veils & Drifting Snow */}
      {terrainRes && (
        <>
          <group ref={ridgeGroupRef}>
            <mesh
              geometry={terrainRes.geometries.ridge}
              material={terrainRes.materials.ridge}
              dispose={null}
            />
            <mesh
              geometry={terrainRes.geometries.ridge}
              material={terrainRes.materials.ridgeWireframe}
              position={[0, 0.018, 0]}
              dispose={null}
            />
          </group>

          <group ref={distantGroupRef}>
            <mesh
              geometry={terrainRes.geometries.distantRidgeNear}
              material={terrainRes.materials.distantNear}
              position={[0, -0.5, -16.5]}
              dispose={null}
            />
            <mesh
              geometry={terrainRes.geometries.distantRidgeFar}
              material={terrainRes.materials.distantFar}
              position={[0, 0.2, -26.0]}
              dispose={null}
            />
          </group>

          <group ref={mistGroupRef}>
            <mesh
              geometry={terrainRes.geometries.mistPlane}
              material={terrainRes.materials.mistVeil}
              position={[-5.5, 0.35, -4.5]}
              dispose={null}
            />
            <mesh
              geometry={terrainRes.geometries.mistPlane}
              material={terrainRes.materials.mistVeil}
              position={[5.8, 0.55, -6.2]}
              dispose={null}
            />
            <mesh
              geometry={terrainRes.geometries.mistPlane}
              material={terrainRes.materials.mistVeil}
              position={[0.0, -0.25, -8.8]}
              scale={[1.35, 1.15, 1]}
              dispose={null}
            />
          </group>

          <points
            geometry={terrainRes.geometries.snowParticles}
            material={terrainRes.materials.snow}
            dispose={null}
          />
        </>
      )}

      {/* Igloo × Lusion 3D Interactive Physics Crosses & Faceted Glacial Crystal Shards */}
      {sculptureRes && (
        <>
          {/* Soft atmospheric glacial core halo positioned strictly behind all 3D crosses */}
          <group ref={coreHaloGroupRef}>
            <mesh
              ref={coreHaloOuterRef}
              geometry={sculptureRes.geometries.coreHaloOuter}
              material={sculptureRes.materials.coreHaloOuter}
              position={[0, 0, -0.16]}
              renderOrder={-2}
              dispose={null}
            />
            <mesh
              ref={coreHaloInnerRef}
              geometry={sculptureRes.geometries.coreHaloInner}
              material={sculptureRes.materials.coreHaloInner}
              position={[0, 0, 0.02]}
              renderOrder={-1}
              dispose={null}
            />
            <pointLight ref={coreLightRef} />
          </group>

          {/* Subtle glacial/cobalt refractive cursor wake ring on the interaction plane */}
          <mesh
            ref={wakeRingRef}
            geometry={sculptureRes.geometries.wakeRing}
            material={sculptureRes.materials.wakeRing}
            visible={false}
            renderOrder={4}
            dispose={null}
          />

          {/* 30 (high) / 18 (medium) Interactive 3D Physics Sculpture Bodies */}
          <group>
            {sim.bodies.map((body, idx) => {
              const { spec } = body;
              return (
                <group
                  key={spec.id}
                  ref={bodyRefCallbacks[idx]}
                  onPointerOver={handleBodyPointerOver}
                  onPointerOut={handleBodyPointerOut}
                  onClick={handleBodyClick}
                >
                  {spec.shape === 'cross' ? (
                    <>
                      <mesh
                        geometry={sculptureRes.geometries.cross.outer}
                        material={getCrossMaterial(sculptureRes.materials, spec.material)}
                        dispose={null}
                      />
                      <mesh
                        geometry={sculptureRes.geometries.cross.bore}
                        material={sculptureRes.materials.bore}
                        dispose={null}
                      />
                    </>
                  ) : (
                    <>
                      <mesh
                        geometry={getCrystalGeometry(sculptureRes.geometries, spec.shape)}
                        material={getCrystalMaterial(sculptureRes.materials, spec.material)}
                        dispose={null}
                      />
                      <lineSegments
                        geometry={getCrystalEdgesGeometry(sculptureRes.geometries, spec.shape)}
                        material={sculptureRes.materials.crystalEdge}
                        dispose={null}
                      />
                    </>
                  )}
                </group>
              );
            })}
          </group>
        </>
      )}
    </>
  );
});

const IglooWorldCanvas = memo(function IglooWorldCanvas({
  scrollProgressRef,
  exploded,
  inspectorOpen,
  onToggleExplode,
  burstNonce,
  tier: propTier,
  onLoadProgress,
  onSceneReady,
}: IglooWorldCanvasProps) {
  const detectedTier = useDeviceTier();
  const tier = propTier ?? detectedTier;
  const [webglFailed, setWebglFailed] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [contextEpoch, setContextEpoch] = useState(0);

  const onLoadProgressRef = useRef(onLoadProgress);
  onLoadProgressRef.current = onLoadProgress;
  const onSceneReadyRef = useRef(onSceneReady);
  onSceneReadyRef.current = onSceneReady;
  const sceneReadyFiredRef = useRef(false);
  const maxProgressRef = useRef(0);

  const reportProgress = useCallback((stage: IglooLoadStage, progress: number) => {
    if (sceneReadyFiredRef.current) return;
    if (progress >= maxProgressRef.current) {
      maxProgressRef.current = progress;
      onLoadProgressRef.current?.(stage, progress);
    }
  }, []);

  const reportReady = useCallback((reason: IglooReadyReason) => {
    if (sceneReadyFiredRef.current) return;
    sceneReadyFiredRef.current = true;
    maxProgressRef.current = 100;
    onLoadProgressRef.current?.(reason === 'webgl' ? 'first-frame' : 'fallback', 100);
    onSceneReadyRef.current?.(reason);
  }, []);

  // 3D 画布模块挂载即上报 bundle-loaded 里程碑
  useEffect(() => {
    reportProgress('bundle-loaded', 45);
  }, [reportProgress]);

  const handleCreated = useCallback(
    (state: { gl: THREE.WebGLRenderer }) => {
      handleCanvasCreated(state);
      reportProgress('canvas-ready', 58);
    },
    [reportProgress],
  );

  const handleFallbackReady = useCallback(() => {
    reportReady('fallback');
  }, [reportReady]);

  const handleWebglFail = useCallback(() => {
    setWebglFailed(true);
  }, []);

  const handleContextLost = useCallback(() => {
    setContextLost(true);
  }, []);

  const handleContextRestored = useCallback(() => {
    setContextLost(false);
    setContextEpoch((prev) => prev + 1);
  }, []);

  // Pre-hydration SSR shell: glacial slate mist matching initial clear color
  if (tier === null) {
    return <div className="fixed inset-0 z-0 bg-[#A0A5B1]" aria-hidden="true" />;
  }

  // Low-tier / reduced-motion / unrecoverable WebGL failure -> atmospheric CSS/SVG sculpture fallback
  if (tier === 'low' || webglFailed) {
    return (
      <IglooFallbackBackdrop
        scrollProgressRef={scrollProgressRef}
        exploded={exploded}
        inspectorOpen={inspectorOpen}
        onReady={handleFallbackReady}
      />
    );
  }

  const dpr = tier === 'high' ? DPR_HIGH : DPR_MEDIUM;
  const glConfig = tier === 'high' ? GL_HIGH : GL_MEDIUM;

  return (
    <>
      <div className="fixed inset-0 z-0">
        <CanvasErrorBoundary onError={handleWebglFail}>
          <Canvas
            style={CANVAS_STYLE}
            dpr={dpr}
            camera={CANVAS_CAMERA}
            gl={glConfig}
            onCreated={handleCreated}
          >
            <RuntimeGuards
              contextLost={contextLost}
              onContextLost={handleContextLost}
              onContextRestored={handleContextRestored}
            />
            <IglooSceneContent
              tier={tier}
              contextEpoch={contextEpoch}
              scrollProgressRef={scrollProgressRef}
              exploded={exploded}
              inspectorOpen={inspectorOpen}
              onToggleExplode={onToggleExplode}
              burstNonce={burstNonce}
              onLoadProgress={reportProgress}
              onSceneReady={reportReady}
            />
          </Canvas>
        </CanvasErrorBoundary>
      </div>

      {/* Temporarily cover with atmospheric fallback during WebGL context loss WITHOUT unmounting Canvas */}
      {contextLost && (
        <IglooFallbackBackdrop
          scrollProgressRef={scrollProgressRef}
          exploded={exploded}
          inspectorOpen={inspectorOpen}
          onReady={handleFallbackReady}
        />
      )}
    </>
  );
});

export default IglooWorldCanvas;
