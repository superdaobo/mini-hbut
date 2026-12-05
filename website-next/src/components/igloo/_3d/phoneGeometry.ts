import * as THREE from 'three';
import {
  createCrossGeometries,
  type CrossGeometries,
} from '@/components/lusion/_3d/crossGeometry';

export type IglooRenderTier = 'high' | 'medium';

export type SculptureMaterialKind = 'cobalt' | 'white' | 'obsidian';
export type SculptureShapeKind =
  | 'cross'
  | 'crystalBipyramid'
  | 'crystalOcta'
  | 'crystalObelisk';

export interface SculptureBodySpec {
  readonly id: string;
  readonly shape: SculptureShapeKind;
  readonly material: SculptureMaterialKind;
  readonly scale: number;
  readonly collisionRadius: number;
  readonly home: readonly [number, number, number];
  readonly rot: readonly [number, number, number];
  readonly spin: readonly [number, number, number];
  readonly phase: number;
  readonly driftAmp: readonly [number, number, number];
  readonly shaftOrbitSign: 1 | -1;
}

/**
 * Igloo × Lusion 3D Sculpture Ensemble (Dense 30-Body Architectural Packing):
 * - First 18 entries = `'medium'` tier: 14 hollow cylindrical crosses + 4 faceted glacial crystal shards
 *   (6 electric cobalt / 6 satin glacier-white / 6 piano-lacquer obsidian).
 * - All 30 entries   = `'high'` tier:   24 hollow cylindrical crosses + 6 faceted glacial crystal shards
 *   (10 electric cobalt / 10 satin glacier-white / 10 piano-lacquer obsidian).
 *
 * Arranged as a bold, densely interlocking architectural wreath around the centered Hero phone:
 * - Rich multi-layered flanks on left (`x: -1.75..-4.55`) and right (`x: 1.75..4.55`) across
 *   foreground (`z: +0.25..+0.88`), midground (`z: -0.50..+0.20`), and deep halo (`z: -1.80..-0.65`)
 * - Lush upper crown (`y: +1.55..+2.55`), lower cradle (`y: -2.45..-1.50`), and deep backlit core
 *   silhouettes strictly behind the phone (`z <= -0.72`)
 * - Preserves a clean front-center sanctuary (`|x| < 1.35 && z > 0.22`) so the real Vue phone
 *   is never obscured at rest while crosses crowd dramatically right up to its titanium flanks.
 */
export const SCULPTURE_BODY_SPECS: readonly SculptureBodySpec[] = [
  // ==================== Medium + High Core 18 (14 Crosses + 4 Crystal Shards; 6C / 6W / 6O) ====================
  // --- Left Flank Core (5 Crosses + 1 Shard: 2C / 2W / 2O) ---
  {
    id: 'cross-left-cobalt-hero',
    shape: 'cross',
    material: 'cobalt',
    scale: 1.32,
    collisionRadius: 0.78,
    home: [-1.92, 0.86, 0.76],
    rot: [0.46, 0.62, -0.34],
    spin: [-0.14, 0.18, 0.1],
    phase: 0.15,
    driftAmp: [0.12, 0.13, 0.08],
    shaftOrbitSign: 1,
  },
  {
    id: 'cross-left-white-low',
    shape: 'cross',
    material: 'white',
    scale: 1.26,
    collisionRadius: 0.78,
    home: [-1.86, -0.9, 0.5],
    rot: [0.3, 0.36, 0.24],
    spin: [0.12, -0.15, 0.11],
    phase: 0.78,
    driftAmp: [0.13, 0.12, 0.08],
    shaftOrbitSign: -1,
  },
  {
    id: 'cross-left-obsidian-mid',
    shape: 'cross',
    material: 'obsidian',
    scale: 1.24,
    collisionRadius: 0.78,
    home: [-3.28, -0.04, 0.22],
    rot: [-0.38, 0.54, 0.42],
    spin: [0.15, 0.13, -0.12],
    phase: 1.42,
    driftAmp: [0.12, 0.13, 0.08],
    shaftOrbitSign: 1,
  },
  {
    id: 'cross-left-white-upper',
    shape: 'cross',
    material: 'white',
    scale: 1.18,
    collisionRadius: 0.78,
    home: [-3.52, 1.44, -0.34],
    rot: [-0.56, 0.38, 0.3],
    spin: [-0.14, -0.15, 0.13],
    phase: 2.05,
    driftAmp: [0.13, 0.13, 0.09],
    shaftOrbitSign: -1,
  },
  {
    id: 'cross-left-cobalt-low',
    shape: 'cross',
    material: 'cobalt',
    scale: 1.16,
    collisionRadius: 0.78,
    home: [-3.22, -1.62, -0.24],
    rot: [0.54, -0.5, -0.38],
    spin: [0.16, 0.14, -0.11],
    phase: 2.68,
    driftAmp: [0.13, 0.12, 0.08],
    shaftOrbitSign: 1,
  },
  {
    id: 'shard-left-obsidian-crown',
    shape: 'crystalBipyramid',
    material: 'obsidian',
    scale: 0.88,
    collisionRadius: 0.6,
    home: [-2.36, 2.08, -0.24],
    rot: [0.34, 0.26, -0.3],
    spin: [0.11, 0.24, 0.08],
    phase: 3.18,
    driftAmp: [0.12, 0.14, 0.09],
    shaftOrbitSign: -1,
  },

  // --- Right Flank Core (5 Crosses + 1 Shard: 2C / 2W / 2O) ---
  {
    id: 'cross-right-cobalt-hero',
    shape: 'cross',
    material: 'cobalt',
    scale: 1.34,
    collisionRadius: 0.78,
    home: [1.94, -0.68, 0.8],
    rot: [0.42, -0.74, 0.28],
    spin: [-0.15, -0.17, 0.12],
    phase: 3.65,
    driftAmp: [0.13, 0.12, 0.08],
    shaftOrbitSign: -1,
  },
  {
    id: 'cross-right-white-upper',
    shape: 'cross',
    material: 'white',
    scale: 1.28,
    collisionRadius: 0.78,
    home: [1.86, 1.06, 0.52],
    rot: [-0.44, 0.58, -0.48],
    spin: [0.16, 0.12, 0.13],
    phase: 4.18,
    driftAmp: [0.12, 0.13, 0.09],
    shaftOrbitSign: 1,
  },
  {
    id: 'cross-right-obsidian-mid',
    shape: 'cross',
    material: 'obsidian',
    scale: 1.24,
    collisionRadius: 0.78,
    home: [3.3, 0.14, 0.26],
    rot: [0.58, -0.46, 0.36],
    spin: [-0.13, 0.17, -0.14],
    phase: 4.72,
    driftAmp: [0.12, 0.12, 0.08],
    shaftOrbitSign: -1,
  },
  {
    id: 'cross-right-white-low',
    shape: 'cross',
    material: 'white',
    scale: 1.18,
    collisionRadius: 0.78,
    home: [3.46, -1.42, -0.32],
    rot: [-0.34, 0.56, 0.72],
    spin: [-0.13, -0.16, 0.14],
    phase: 5.24,
    driftAmp: [0.13, 0.13, 0.09],
    shaftOrbitSign: 1,
  },
  {
    id: 'cross-right-obsidian-upper',
    shape: 'cross',
    material: 'obsidian',
    scale: 1.16,
    collisionRadius: 0.78,
    home: [3.28, 1.62, -0.36],
    rot: [0.64, 0.44, -0.26],
    spin: [0.14, -0.15, -0.13],
    phase: 5.76,
    driftAmp: [0.12, 0.13, 0.09],
    shaftOrbitSign: -1,
  },
  {
    id: 'shard-right-cobalt-low',
    shape: 'crystalOcta',
    material: 'cobalt',
    scale: 0.88,
    collisionRadius: 0.6,
    home: [2.32, -2.04, -0.2],
    rot: [-0.26, -0.48, 0.32],
    spin: [-0.1, 0.22, -0.09],
    phase: 0.42,
    driftAmp: [0.12, 0.14, 0.09],
    shaftOrbitSign: 1,
  },

  // --- Upper Crown, Lower Cradle & Deep Backlit Core (4 Crosses + 2 Shards: 2C / 2W / 2O; strictly z <= -0.72) ---
  {
    id: 'cross-crown-white-deep',
    shape: 'cross',
    material: 'white',
    scale: 1.14,
    collisionRadius: 0.78,
    home: [-1.12, 1.96, -0.82],
    rot: [0.68, -0.34, -0.46],
    spin: [-0.14, 0.15, -0.12],
    phase: 1.04,
    driftAmp: [0.14, 0.11, 0.09],
    shaftOrbitSign: 1,
  },
  {
    id: 'cross-crown-cobalt-deep',
    shape: 'cross',
    material: 'cobalt',
    scale: 1.12,
    collisionRadius: 0.78,
    home: [1.12, 1.88, -0.96],
    rot: [-0.46, -0.62, 0.48],
    spin: [-0.16, 0.13, 0.14],
    phase: 1.66,
    driftAmp: [0.14, 0.12, 0.09],
    shaftOrbitSign: -1,
  },
  {
    id: 'cross-cradle-cobalt-deep',
    shape: 'cross',
    material: 'cobalt',
    scale: 1.14,
    collisionRadius: 0.78,
    home: [1.06, -1.86, -0.82],
    rot: [-0.52, 0.42, 0.6],
    spin: [0.13, -0.18, -0.11],
    phase: 2.28,
    driftAmp: [0.14, 0.12, 0.09],
    shaftOrbitSign: -1,
  },
  {
    id: 'cross-core-obsidian-back',
    shape: 'cross',
    material: 'obsidian',
    scale: 1.2,
    collisionRadius: 0.78,
    home: [-0.68, 0.38, -1.68],
    rot: [0.8, -0.28, 0.46],
    spin: [0.12, 0.17, -0.11],
    phase: 2.92,
    driftAmp: [0.15, 0.13, 0.1],
    shaftOrbitSign: 1,
  },
  {
    id: 'shard-cradle-obsidian-deep',
    shape: 'crystalObelisk',
    material: 'obsidian',
    scale: 0.86,
    collisionRadius: 0.6,
    home: [-1.1, -1.88, -0.78],
    rot: [0.38, -0.36, 0.22],
    spin: [0.12, -0.21, 0.09],
    phase: 3.54,
    driftAmp: [0.12, 0.13, 0.09],
    shaftOrbitSign: 1,
  },
  {
    id: 'shard-core-white-back',
    shape: 'crystalBipyramid',
    material: 'white',
    scale: 0.9,
    collisionRadius: 0.6,
    home: [0.74, -0.36, -1.56],
    rot: [-0.36, 0.52, -0.28],
    spin: [0.1, 0.2, -0.09],
    phase: 4.12,
    driftAmp: [0.14, 0.14, 0.1],
    shaftOrbitSign: -1,
  },

  // ==================== High-Tier Dense Expansion +12 (+10 Crosses, +2 Shards; 4C / 4W / 4O) ====================
  // --- Left Outer Flank & Deep Halo (+4 Crosses, +1 Shard) ---
  {
    id: 'cross-left-white-fg-edge',
    shape: 'cross',
    material: 'white',
    scale: 1.16,
    collisionRadius: 0.78,
    home: [-4.48, 0.68, 0.82],
    rot: [0.48, -0.52, 0.36],
    spin: [-0.13, 0.16, -0.12],
    phase: 4.62,
    driftAmp: [0.13, 0.13, 0.08],
    shaftOrbitSign: 1,
  },
  {
    id: 'cross-left-cobalt-mid-deep',
    shape: 'cross',
    material: 'cobalt',
    scale: 1.18,
    collisionRadius: 0.78,
    home: [-2.44, -0.1, -1.16],
    rot: [-0.62, 0.44, -0.32],
    spin: [0.15, -0.14, 0.13],
    phase: 5.08,
    driftAmp: [0.14, 0.12, 0.1],
    shaftOrbitSign: -1,
  },
  {
    id: 'cross-left-obsidian-low-edge',
    shape: 'cross',
    material: 'obsidian',
    scale: 1.14,
    collisionRadius: 0.78,
    home: [-4.5, -1.16, 0.48],
    rot: [0.36, 0.68, -0.44],
    spin: [0.14, 0.15, -0.11],
    phase: 5.52,
    driftAmp: [0.13, 0.13, 0.08],
    shaftOrbitSign: 1,
  },
  {
    id: 'cross-left-cobalt-upper-halo',
    shape: 'cross',
    material: 'cobalt',
    scale: 1.08,
    collisionRadius: 0.78,
    home: [-4.12, 2.34, -1.62],
    rot: [-0.42, -0.58, 0.54],
    spin: [-0.15, 0.12, 0.14],
    phase: 5.96,
    driftAmp: [0.14, 0.13, 0.1],
    shaftOrbitSign: -1,
  },
  {
    id: 'shard-left-white-low-halo',
    shape: 'crystalOcta',
    material: 'white',
    scale: 0.86,
    collisionRadius: 0.6,
    home: [-2.32, -2.38, -1.06],
    rot: [0.28, 0.54, -0.24],
    spin: [0.11, -0.22, 0.1],
    phase: 0.28,
    driftAmp: [0.13, 0.14, 0.1],
    shaftOrbitSign: 1,
  },

  // --- Right Outer Flank & Deep Halo (+4 Crosses, +1 Shard) ---
  {
    id: 'cross-right-obsidian-fg-edge',
    shape: 'cross',
    material: 'obsidian',
    scale: 1.2,
    collisionRadius: 0.78,
    home: [4.52, -0.7, 0.82],
    rot: [-0.46, 0.62, -0.34],
    spin: [0.14, -0.16, 0.12],
    phase: 0.88,
    driftAmp: [0.13, 0.12, 0.08],
    shaftOrbitSign: -1,
  },
  {
    id: 'cross-right-white-mid-deep',
    shape: 'cross',
    material: 'white',
    scale: 1.18,
    collisionRadius: 0.78,
    home: [2.46, 0.12, -1.16],
    rot: [0.58, -0.38, 0.44],
    spin: [-0.15, 0.14, -0.12],
    phase: 1.48,
    driftAmp: [0.14, 0.13, 0.1],
    shaftOrbitSign: 1,
  },
  {
    id: 'cross-right-cobalt-upper-edge',
    shape: 'cross',
    material: 'cobalt',
    scale: 1.14,
    collisionRadius: 0.78,
    home: [4.5, 1.18, 0.44],
    rot: [-0.36, -0.66, 0.38],
    spin: [-0.13, -0.15, 0.13],
    phase: 2.12,
    driftAmp: [0.13, 0.13, 0.08],
    shaftOrbitSign: -1,
  },
  {
    id: 'cross-right-obsidian-low-halo',
    shape: 'cross',
    material: 'obsidian',
    scale: 1.08,
    collisionRadius: 0.78,
    home: [4.14, -2.28, -1.58],
    rot: [0.5, 0.46, -0.52],
    spin: [0.13, 0.15, -0.14],
    phase: 2.74,
    driftAmp: [0.14, 0.13, 0.1],
    shaftOrbitSign: 1,
  },
  {
    id: 'shard-right-cobalt-crown-halo',
    shape: 'crystalObelisk',
    material: 'cobalt',
    scale: 0.88,
    collisionRadius: 0.6,
    home: [2.38, 2.34, -1.06],
    rot: [-0.32, 0.42, 0.28],
    spin: [-0.12, 0.21, -0.09],
    phase: 3.36,
    driftAmp: [0.13, 0.14, 0.1],
    shaftOrbitSign: -1,
  },

  // --- Crown Apex & Cradle Base Reinforcement (+2 Crosses; strictly z <= -0.72) ---
  {
    id: 'cross-crown-obsidian-apex',
    shape: 'cross',
    material: 'obsidian',
    scale: 1.08,
    collisionRadius: 0.78,
    home: [-0.02, 2.48, -1.74],
    rot: [0.72, 0.32, -0.4],
    spin: [-0.14, -0.16, 0.11],
    phase: 3.98,
    driftAmp: [0.15, 0.11, 0.1],
    shaftOrbitSign: 1,
  },
  {
    id: 'cross-cradle-white-base',
    shape: 'cross',
    material: 'white',
    scale: 1.1,
    collisionRadius: 0.78,
    home: [0.02, -2.42, -1.72],
    rot: [-0.66, -0.36, 0.44],
    spin: [0.13, 0.17, -0.12],
    phase: 4.58,
    driftAmp: [0.15, 0.12, 0.1],
    shaftOrbitSign: -1,
  },
] as const;

export interface SculptureGeometries {
  cross: CrossGeometries;
  crystalBipyramid: THREE.BufferGeometry;
  crystalBipyramidEdges: THREE.EdgesGeometry;
  crystalOcta: THREE.BufferGeometry;
  crystalOctaEdges: THREE.EdgesGeometry;
  crystalObelisk: THREE.BufferGeometry;
  crystalObeliskEdges: THREE.EdgesGeometry;
  coreHaloOuter: THREE.PlaneGeometry;
  coreHaloInner: THREE.PlaneGeometry;
  wakeRing: THREE.PlaneGeometry;
}

export interface SculptureMaterials {
  cobalt: THREE.MeshPhysicalMaterial;
  white: THREE.MeshPhysicalMaterial;
  obsidian: THREE.MeshPhysicalMaterial;
  bore: THREE.MeshStandardMaterial;
  crystalCobalt: THREE.MeshPhysicalMaterial;
  crystalWhite: THREE.MeshPhysicalMaterial;
  crystalObsidian: THREE.MeshPhysicalMaterial;
  crystalEdge: THREE.LineBasicMaterial;
  coreHaloOuter: THREE.MeshBasicMaterial;
  coreHaloInner: THREE.MeshBasicMaterial;
  wakeRing: THREE.MeshBasicMaterial;
}

export interface SculptureTextures {
  frostNoise: THREE.DataTexture;
  coreHaloOuter: THREE.CanvasTexture;
  coreHaloInner: THREE.CanvasTexture;
  wakeRing: THREE.CanvasTexture;
}

export interface SculptureResources {
  geometries: SculptureGeometries;
  materials: SculptureMaterials;
  textures: SculptureTextures;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D | null] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return [canvas, canvas.getContext('2d')];
}

function pushTri(
  positions: number[],
  uvs: number[],
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): void {
  positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  uvs.push(
    ax * 0.5 + 0.5,
    ay * 0.5 + 0.5,
    bx * 0.5 + 0.5,
    by * 0.5 + 0.5,
    cx * 0.5 + 0.5,
    cy * 0.5 + 0.5,
  );
}

/**
 * Sculpted double-terminated asymmetric glacial crystal monolith (Igloo faceted shard).
 */
function createBipyramidCrystalGeometry(): THREE.BufferGeometry {
  const sides = 6;
  const upperY = 0.24;
  const lowerY = -0.26;
  const topY = 0.96;
  const botY = -0.86;
  const upperR = 0.44;
  const lowerR = 0.36;
  const twist = Math.PI / sides;

  const upperRing: [number, number, number][] = [];
  const lowerRing: [number, number, number][] = [];

  for (let i = 0; i < sides; i++) {
    const aU = (i / sides) * Math.PI * 2;
    const modU = 1 + (i % 2 === 0 ? 0.1 : -0.07);
    upperRing.push([
      Math.cos(aU) * upperR * modU,
      upperY + (i % 3 === 0 ? 0.04 : -0.02),
      Math.sin(aU) * upperR * modU,
    ]);

    const aL = aU + twist;
    const modL = 1 + (i % 2 === 1 ? 0.09 : -0.06);
    lowerRing.push([
      Math.cos(aL) * lowerR * modL,
      lowerY + (i % 2 === 0 ? -0.03 : 0.02),
      Math.sin(aL) * lowerR * modL,
    ]);
  }

  const positions: number[] = [];
  const uvs: number[] = [];

  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    const u0 = upperRing[i];
    const u1 = upperRing[next];
    const l0 = lowerRing[i];
    const l1 = lowerRing[next];

    pushTri(positions, uvs, u0[0], u0[1], u0[2], 0, topY, 0, u1[0], u1[1], u1[2]);
    pushTri(positions, uvs, u0[0], u0[1], u0[2], u1[0], u1[1], u1[2], l0[0], l0[1], l0[2]);
    pushTri(positions, uvs, u1[0], u1[1], u1[2], l1[0], l1[1], l1[2], l0[0], l0[1], l0[2]);
    pushTri(positions, uvs, l0[0], l0[1], l0[2], l1[0], l1[1], l1[2], 0, botY, 0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Faceted diamond-cut octahedral glacial prism.
 */
function createSculptedOctaCrystalGeometry(): THREE.BufferGeometry {
  const raw = new THREE.OctahedronGeometry(0.64, 0);
  const geo = raw.index ? raw.toNonIndexed() : raw;
  if (geo !== raw) raw.dispose();

  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = y > 0 ? y * 1.46 : y * 1.28;
    const nx = x * 0.88 + y * 0.08;
    const nz = z * 0.84 - y * 0.05;
    pos.setXYZ(i, nx, ny, nz);
  }
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Beveled hexagonal glacial obelisk with crisp crown facets & tapered spire.
 */
function createBeveledObeliskGeometry(): THREE.BufferGeometry {
  const sides = 6;
  const rTop = 0.24;
  const rMid = 0.38;
  const rBot = 0.3;

  const yApexTop = 0.94;
  const yCrown = 0.54;
  const yWaist = -0.14;
  const yBase = -0.56;
  const yApexBot = -0.94;

  const crown: [number, number, number][] = [];
  const waist: [number, number, number][] = [];
  const base: [number, number, number][] = [];

  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const stretch = i % 2 === 0 ? 1.06 : 0.94;
    crown.push([Math.cos(a) * rTop * stretch, yCrown, Math.sin(a) * rTop * stretch]);
    waist.push([Math.cos(a) * rMid * stretch, yWaist, Math.sin(a) * rMid * stretch]);
    base.push([Math.cos(a) * rBot * stretch, yBase, Math.sin(a) * rBot * stretch]);
  }

  const positions: number[] = [];
  const uvs: number[] = [];

  for (let i = 0; i < sides; i++) {
    const n = (i + 1) % sides;
    const c0 = crown[i];
    const c1 = crown[n];
    const w0 = waist[i];
    const w1 = waist[n];
    const b0 = base[i];
    const b1 = base[n];

    pushTri(positions, uvs, c0[0], c0[1], c0[2], 0, yApexTop, 0, c1[0], c1[1], c1[2]);
    pushTri(positions, uvs, c0[0], c0[1], c0[2], c1[0], c1[1], c1[2], w0[0], w0[1], w0[2]);
    pushTri(positions, uvs, c1[0], c1[1], c1[2], w1[0], w1[1], w1[2], w0[0], w0[1], w0[2]);
    pushTri(positions, uvs, w0[0], w0[1], w0[2], w1[0], w1[1], w1[2], b0[0], b0[1], b0[2]);
    pushTri(positions, uvs, w1[0], w1[1], w1[2], b1[0], b1[1], b1[2], b0[0], b0[1], b0[2]);
    pushTri(positions, uvs, b0[0], b0[1], b0[2], b1[0], b1[1], b1[2], 0, yApexBot, 0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function createFrostNoiseTexture(maxAnisotropy: number): THREE.DataTexture {
  // 直接生成 128×128 DataTexture，免除 DOM Canvas 创建与 putImageData 像素拷贝
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  let seed = 19477;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let y = 0; y < size; y++) {
    const strata = Math.sin(y * 0.32) * 10;
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const fine = (nextRand() - 0.5) * 34;
      const frost = Math.sin(x * 0.18 + y * 0.12) * 14;
      const v = Math.max(95, Math.min(242, Math.round(172 + fine + frost + strata)));
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2.5, 2.5);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = Math.min(Math.max(1, maxAnisotropy), 4);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createCoreHaloTexture(aspectY: number, coolTint: boolean): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  if (ctx) {
    ctx.clearRect(0, 0, 128, 128);
    ctx.save();
    ctx.translate(64, 64);
    ctx.scale(1.0, aspectY);
    const radius = 61 / Math.max(1, aspectY);
    const grad = ctx.createRadialGradient(0, 0, 1, 0, 0, radius);
    if (coolTint) {
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.9)');
      grad.addColorStop(0.28, 'rgba(232, 243, 255, 0.58)');
      grad.addColorStop(0.58, 'rgba(186, 210, 246, 0.2)');
      grad.addColorStop(0.84, 'rgba(160, 188, 232, 0.04)');
      grad.addColorStop(1.0, 'rgba(160, 185, 224, 0.0)');
    } else {
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      grad.addColorStop(0.28, 'rgba(244, 249, 255, 0.72)');
      grad.addColorStop(0.58, 'rgba(216, 232, 255, 0.22)');
      grad.addColorStop(1.0, 'rgba(200, 222, 250, 0.0)');
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural glacial/cobalt refractive cursor wake halo ring texture.
 * Transparent core transitioning into a crisp crystalline specular rim & soft cobalt outer bloom.
 */
function createWakeRingTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  if (ctx) {
    ctx.clearRect(0, 0, 128, 128);
    const grad = ctx.createRadialGradient(64, 64, 11, 64, 64, 62);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
    grad.addColorStop(0.42, 'rgba(130, 174, 255, 0.0)');
    grad.addColorStop(0.62, 'rgba(134, 172, 255, 0.16)');
    grad.addColorStop(0.74, 'rgba(226, 240, 255, 0.68)');
    grad.addColorStop(0.79, 'rgba(255, 255, 255, 0.9)');
    grad.addColorStop(0.84, 'rgba(84, 124, 255, 0.42)');
    grad.addColorStop(0.93, 'rgba(42, 82, 255, 0.1)');
    grad.addColorStop(1.0, 'rgba(42, 82, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(64, 64, 62, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds the complete Igloo × Lusion 3D sculpture asset bundle:
 * - Chamfered 6-armed hollow cylindrical crosses (reused from `@/components/lusion/_3d/crossGeometry`)
 * - 3 sculpted faceted glacial crystal shard shapes + hairline specular frost edges
 * - Studio PBR materials (Electric Cobalt, Satin Glacier-White, Piano-Lacquer Obsidian, Matte Bore)
 * - Soft luminous backlit core halo planes behind the centered Hero phone
 * - Translucent glacial/cobalt cursor wake ring on the interaction plane
 */
export function createSculptureResources(
  tier: IglooRenderTier,
  maxAnisotropy: number,
): SculptureResources {
  const cross = createCrossGeometries(tier);

  const crystalBipyramid = createBipyramidCrystalGeometry();
  const crystalBipyramidEdges = new THREE.EdgesGeometry(crystalBipyramid, 12);
  const crystalOcta = createSculptedOctaCrystalGeometry();
  const crystalOctaEdges = new THREE.EdgesGeometry(crystalOcta, 12);
  const crystalObelisk = createBeveledObeliskGeometry();
  const crystalObeliskEdges = new THREE.EdgesGeometry(crystalObelisk, 12);

  const coreHaloOuter = new THREE.PlaneGeometry(8.6, 8.6);
  const coreHaloInner = new THREE.PlaneGeometry(4.5, 6.4);
  const wakeRing = new THREE.PlaneGeometry(2.6, 2.6);

  const textures: SculptureTextures = {
    frostNoise: createFrostNoiseTexture(maxAnisotropy),
    coreHaloOuter: createCoreHaloTexture(1.0, true),
    coreHaloInner: createCoreHaloTexture(1.36, false),
    wakeRing: createWakeRingTexture(),
  };

  const highSpec = tier === 'high';

  const materials: SculptureMaterials = {
    // Electric Cobalt — vibrant royal-blue clearcoat lacquer echoing Mini-HBUT & Lusion
    cobalt: new THREE.MeshPhysicalMaterial({
      color: '#1126f5',
      roughness: 0.13,
      metalness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.65,
      fog: true,
    }),
    // Satin Glacier-White — tactile frosted studio white harmonizing with Igloo snow ridges
    white: new THREE.MeshPhysicalMaterial({
      color: '#e5e9f3',
      roughness: 0.28,
      metalness: 0.04,
      clearcoat: 0.45,
      clearcoatRoughness: 0.16,
      envMapIntensity: 1.3,
      fog: true,
    }),
    // Piano-Lacquer Obsidian — high-gloss dark titanium mirror echoing the Hero phone bezel
    obsidian: new THREE.MeshPhysicalMaterial({
      color: '#0c0f17',
      roughness: 0.13,
      metalness: 0.2,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.9,
      fog: true,
    }),
    // Matte recessed bore interior for hollow cross arms
    bore: new THREE.MeshStandardMaterial({
      color: '#040509',
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.18,
      fog: true,
    }),
    // Faceted Glacial Crystal Shard materials (flat-shaded with subtle Igloo frost iridescence)
    crystalCobalt: new THREE.MeshPhysicalMaterial({
      color: '#1630ff',
      emissive: '#0c1f9c',
      emissiveIntensity: 0.12,
      roughness: 0.13,
      roughnessMap: textures.frostNoise,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      iridescence: highSpec ? 0.42 : 0.2,
      iridescenceIOR: 1.35,
      iridescenceThicknessRange: [180, 420],
      flatShading: true,
      envMapIntensity: 1.7,
      fog: true,
    }),
    crystalWhite: new THREE.MeshPhysicalMaterial({
      color: '#e8eef8',
      emissive: '#c4d8f6',
      emissiveIntensity: 0.1,
      roughness: 0.22,
      roughnessMap: textures.frostNoise,
      metalness: 0.04,
      clearcoat: 0.8,
      clearcoatRoughness: 0.08,
      iridescence: highSpec ? 0.52 : 0.24,
      iridescenceIOR: 1.32,
      iridescenceThicknessRange: [160, 400],
      flatShading: true,
      envMapIntensity: 1.45,
      fog: true,
    }),
    crystalObsidian: new THREE.MeshPhysicalMaterial({
      color: '#0e121c',
      emissive: '#101829',
      emissiveIntensity: 0.08,
      roughness: 0.14,
      roughnessMap: textures.frostNoise,
      metalness: 0.22,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      iridescence: highSpec ? 0.34 : 0.16,
      iridescenceIOR: 1.38,
      iridescenceThicknessRange: [150, 340],
      flatShading: true,
      envMapIntensity: 1.9,
      fog: true,
    }),
    crystalEdge: new THREE.LineBasicMaterial({
      color: '#eef5ff',
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      fog: true,
    }),
    // Soft backlit glacial core halo strictly behind all 3D crosses
    coreHaloOuter: new THREE.MeshBasicMaterial({
      map: textures.coreHaloOuter,
      color: '#e8f2ff',
      transparent: true,
      opacity: 0.2,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
    coreHaloInner: new THREE.MeshBasicMaterial({
      map: textures.coreHaloInner,
      color: '#ffffff',
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
    // Subtle glacial/cobalt refractive cursor wake ring (modulated purely by swipe velocity)
    wakeRing: new THREE.MeshBasicMaterial({
      map: textures.wakeRing,
      color: '#dceaff',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
  };

  const geometries: SculptureGeometries = {
    cross,
    crystalBipyramid,
    crystalBipyramidEdges,
    crystalOcta,
    crystalOctaEdges,
    crystalObelisk,
    crystalObeliskEdges,
    coreHaloOuter,
    coreHaloInner,
    wakeRing,
  };

  const dispose = () => {
    geometries.cross.dispose();
    geometries.crystalBipyramid.dispose();
    geometries.crystalBipyramidEdges.dispose();
    geometries.crystalOcta.dispose();
    geometries.crystalOctaEdges.dispose();
    geometries.crystalObelisk.dispose();
    geometries.crystalObeliskEdges.dispose();
    geometries.coreHaloOuter.dispose();
    geometries.coreHaloInner.dispose();
    geometries.wakeRing.dispose();

    Object.values(materials).forEach((m) => m.dispose());
    Object.values(textures).forEach((t) => t.dispose());
  };

  return {
    geometries,
    materials,
    textures,
    dispose,
  };
}
