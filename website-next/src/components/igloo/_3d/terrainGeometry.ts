import * as THREE from 'three';
import type { IglooRenderTier } from './phoneGeometry';

export interface TerrainGeometries {
  ridge: THREE.BufferGeometry;
  distantRidgeNear: THREE.BufferGeometry;
  distantRidgeFar: THREE.BufferGeometry;
  mistPlane: THREE.PlaneGeometry;
  snowParticles: THREE.BufferGeometry;
}

export interface TerrainMaterials {
  ridge: THREE.MeshStandardMaterial;
  ridgeWireframe: THREE.MeshBasicMaterial;
  distantNear: THREE.MeshStandardMaterial;
  distantFar: THREE.MeshStandardMaterial;
  mistVeil: THREE.MeshBasicMaterial;
  snow: THREE.PointsMaterial;
}

export interface TerrainTextures {
  mistVeil: THREE.CanvasTexture;
  snowParticle: THREE.CanvasTexture;
}

export interface TerrainResources {
  geometries: TerrainGeometries;
  materials: TerrainMaterials;
  textures: TerrainTextures;
  snowParams: Float32Array;
  dispose: () => void;
}

// Deterministic 2D hash & quintic value noise (zero allocations)
function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);

  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2D(x: number, z: number, octaves: number): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    value += amp * smoothNoise2D(x * freq, z * freq);
    freq *= 2.03;
    amp *= 0.5;
  }
  return value;
}

function ridgedFbm2D(x: number, z: number, octaves: number): number {
  let sum = 0;
  let amp = 0.54;
  let freq = 1.0;
  let weight = 1.0;
  for (let i = 0; i < octaves; i++) {
    const n = smoothNoise2D(x * freq, z * freq);
    let signal = 1.0 - Math.abs(n * 2.0 - 1.0);
    signal *= signal * weight;
    weight = Math.max(0.15, Math.min(1.0, signal * 1.8));
    sum += signal * amp;
    freq *= 2.12;
    amp *= 0.48;
  }
  return sum;
}

function sampleRidgeHeight(x: number, z: number): { height: number; crest: number } {
  const macroRidges = ridgedFbm2D(x * 0.11 + 3.4, z * 0.11 - 2.1, 4);
  const fineCrags = ridgedFbm2D(x * 0.34 - 1.7, z * 0.34 + 4.8, 3);
  const snowDrift = fbm2D(x * 0.08 + 9.1, z * 0.08 + 1.3, 3);

  // Amphitheater valley framing: subtle pass directly beneath the phone, rising peaks on flanks & rear
  const absX = Math.abs(x);
  const flankRise = Math.pow(Math.max(0, (absX - 2.2) / 14.5), 1.45) * 4.4;
  const rearRise = Math.pow(Math.max(0, (-z - 1.4) / 16.5), 1.35) * 6.2;
  const foregroundSlope = Math.max(0, (z - 4.2) / 11.0) * 1.4;

  // Center cradle directly under (0, 0) so the phone hovers cleanly above a sculpted snow ridge
  const distFromCenter = Math.hypot(x * 0.85, (z - 0.5) * 1.05);
  const centerPass = Math.exp(-(distFromCenter * distFromCenter) / 16.5);

  const ridgeMask = 0.38 + Math.min(1.35, flankRise * 0.24 + rearRise * 0.18);
  let height =
    (macroRidges * 2.65 + fineCrags * 0.58 + (snowDrift - 0.45) * 0.9) * ridgeMask +
    flankRise +
    rearRise -
    foregroundSlope -
    centerPass * 1.25 -
    1.1;

  // Soft outer rim taper so horizon edges sit smoothly in fog
  const radialFade = Math.max(0, Math.min(1, (Math.hypot(x / 27, z / 20) - 0.85) / 0.28));
  height -= radialFade * 1.8;

  const crest = Math.max(0, Math.min(1, macroRidges * 0.72 + fineCrags * 0.42));
  return { height, crest };
}

function createGlacialRidgeGeometry(tier: IglooRenderTier): THREE.BufferGeometry {
  const segX = tier === 'high' ? 104 : 66;
  const segZ = tier === 'high' ? 78 : 48;
  const width = 54;
  const depth = 40;
  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geo.rotateX(-Math.PI * 0.5);

  const pos = geo.getAttribute('position');
  const count = pos.count;
  const cols = segX + 1;
  const rows = segZ + 1;
  const dx = width / segX;
  const dz = depth / segZ;

  // 两遍网格邻点差分：第 1 遍每顶点只评估 1 次噪声（替代每顶点 3 次采样，直降 66.7% CPU 耗时）
  const heights = new Float32Array(count);
  const crests = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const { height, crest } = sampleRidgeHeight(x, z);
    pos.setY(i, height);
    heights[i] = height;
    crests[i] = crest;
  }

  const colors = new Float32Array(count * 3);
  const colCrevice = new THREE.Color('#5E6571');
  const colMid = new THREE.Color('#7C838E');
  const colSnow = new THREE.Color('#B7C0CC');
  const colRim = new THREE.Color('#D9E0E8');
  const colFrostTip = new THREE.Color('#EDF2F8');
  const scratch = new THREE.Color();

  // 第 2 遍基于相邻网格高度差计算等效坡度并写入顶点色
  for (let row = 0; row < rows; row++) {
    const rowBase = row * cols;
    for (let col = 0; col < cols; col++) {
      const i = rowBase + col;
      const height = heights[i];
      const crest = crests[i];

      const dhdx = col < segX ? (heights[i + 1] - height) / dx : (height - heights[i - 1]) / dx;
      const dhdz = row < segZ ? (heights[i + cols] - height) / dz : (height - heights[i - cols]) / dz;
      const slope = Math.min(1, Math.hypot(dhdx * 0.35, dhdz * 0.35) * 1.65);

      const hNorm = Math.max(0, Math.min(1, (height + 2.4) / 7.2));
      const snowFactor = Math.max(0, Math.min(1, hNorm * 0.72 + crest * 0.46 - slope * 0.34));

      if (snowFactor < 0.36) {
        scratch.copy(colCrevice).lerp(colMid, snowFactor / 0.36);
      } else if (snowFactor < 0.68) {
        scratch.copy(colMid).lerp(colSnow, (snowFactor - 0.36) / 0.32);
      } else if (snowFactor < 0.88) {
        scratch.copy(colSnow).lerp(colRim, (snowFactor - 0.68) / 0.2);
      } else {
        scratch.copy(colRim).lerp(colFrostTip, (snowFactor - 0.88) / 0.12);
      }

      // Subtle frosty rim boost on sharp peaks
      const rimBoost = Math.max(0, (crest - 0.62) * 0.55);
      if (rimBoost > 0) {
        scratch.lerp(colFrostTip, Math.min(0.65, rimBoost));
      }

      colors[i * 3] = scratch.r;
      colors[i * 3 + 1] = scratch.g;
      colors[i * 3 + 2] = scratch.b;
    }
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function createDistantSilhouetteGeometry(
  width: number,
  maxPeak: number,
  baseY: number,
  seedOffset: number,
  segments: number,
): THREE.BufferGeometry {
  const cols = segments + 1;
  const positions = new Float32Array(cols * 2 * 3);
  const colors = new Float32Array(cols * 2 * 3);
  const indices: number[] = [];

  const bottomColor = new THREE.Color('#6D7482');
  const midColor = new THREE.Color('#979FAA');
  const peakColor = new THREE.Color('#D3DBE6');
  const scratch = new THREE.Color();

  for (let i = 0; i < cols; i++) {
    const u = i / segments;
    const x = (u - 0.5) * width;
    const edgeEnvelope = Math.sin(u * Math.PI);
    const n1 = ridgedFbm2D(u * 6.5 + seedOffset, seedOffset * 0.7, 4);
    const n2 = smoothNoise2D(u * 17.0 - seedOffset, seedOffset * 1.3);
    const peakY = baseY + (n1 * 0.82 + n2 * 0.26) * maxPeak * (0.28 + 0.72 * edgeEnvelope);

    const topIdx = i * 2;
    const botIdx = topIdx + 1;

    // Top skyline vertex (slight Z ripple for volumetric facets)
    const zRipple = (n2 - 0.5) * 1.8;
    positions[topIdx * 3] = x;
    positions[topIdx * 3 + 1] = peakY;
    positions[topIdx * 3 + 2] = zRipple;

    // Bottom anchor vertex
    positions[botIdx * 3] = x;
    positions[botIdx * 3 + 1] = baseY - 6.0;
    positions[botIdx * 3 + 2] = 0;

    // Peak frosted icy tint vs foggy slate base
    scratch.copy(midColor).lerp(peakColor, Math.min(1, n1 * 0.95));
    colors[topIdx * 3] = scratch.r;
    colors[topIdx * 3 + 1] = scratch.g;
    colors[topIdx * 3 + 2] = scratch.b;

    colors[botIdx * 3] = bottomColor.r;
    colors[botIdx * 3 + 1] = bottomColor.g;
    colors[botIdx * 3 + 2] = bottomColor.b;

    if (i < segments) {
      const a = topIdx;
      const b = botIdx;
      const c = topIdx + 2;
      const d = botIdx + 2;
      indices.push(a, b, c, c, b, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function createMistVeilTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 128, 64);
    ctx.save();
    ctx.translate(64, 32);
    ctx.scale(2.0, 1.0);
    const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, 31);
    grad.addColorStop(0.0, 'rgba(226, 232, 240, 0.72)');
    grad.addColorStop(0.45, 'rgba(196, 204, 216, 0.34)');
    grad.addColorStop(1.0, 'rgba(168, 174, 184, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, 31, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSnowParticleTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 32, 32);
    const grad = ctx.createRadialGradient(16, 16, 0.5, 16, 16, 15);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.38, 'rgba(240, 246, 255, 0.72)');
    grad.addColorStop(0.75, 'rgba(215, 228, 244, 0.18)');
    grad.addColorStop(1.0, 'rgba(215, 228, 244, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(16, 16, 15, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSnowParticles(count: number): {
  geometry: THREE.BufferGeometry;
  params: Float32Array;
} {
  const positions = new Float32Array(count * 3);
  const params = new Float32Array(count * 4); // [vx, vy, phase, swayAmp]

  let seed = 48271;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < count; i++) {
    positions[i * 3] = (rand() - 0.5) * 24.0;
    positions[i * 3 + 1] = (rand() - 0.5) * 16.0;
    positions[i * 3 + 2] = -9.5 + rand() * 15.5;

    params[i * 4] = 0.08 + rand() * 0.16; // gentle glacial crosswind vx
    params[i * 4 + 1] = -(0.16 + rand() * 0.28); // delicate snow fall vy
    params[i * 4 + 2] = rand() * Math.PI * 2; // sway phase
    params[i * 4 + 3] = 0.14 + rand() * 0.26; // sway amplitude
  }

  const geometry = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(positions, 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', attr);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -2), 18);

  return { geometry, params };
}

/**
 * Advances drifting snow/ice-dust particles in-place with zero allocations.
 */
export function stepSnowParticles(
  geometry: THREE.BufferGeometry,
  params: Float32Array,
  dt: number,
  elapsed: number,
  verticalDriftOffset: number,
): void {
  const attr = geometry.getAttribute('position');
  if (!(attr instanceof THREE.BufferAttribute)) return;
  const arr = attr.array as Float32Array;
  const count = attr.count;

  for (let i = 0; i < count; i++) {
    const p3 = i * 3;
    const p4 = i * 4;

    const vx = params[p4];
    const vy = params[p4 + 1];
    const phase = params[p4 + 2];
    const amp = params[p4 + 3];

    let x = arr[p3] + (vx + Math.sin(elapsed * 0.55 + phase) * amp) * dt;
    let y = arr[p3 + 1] + (vy + verticalDriftOffset) * dt;
    const z = arr[p3 + 2] + Math.cos(elapsed * 0.4 + phase) * 0.04 * dt;

    if (x > 12.0) x -= 24.0;
    else if (x < -12.0) x += 24.0;

    if (y < -8.0) y += 16.0;
    else if (y > 8.0) y -= 16.0;

    arr[p3] = x;
    arr[p3 + 1] = y;
    arr[p3 + 2] = z > 6.2 ? -9.5 : z < -9.8 ? 6.0 : z;
  }

  attr.needsUpdate = true;
}

export function createTerrainResources(tier: IglooRenderTier): TerrainResources {
  const ridge = createGlacialRidgeGeometry(tier);
  const distantRidgeNear = createDistantSilhouetteGeometry(76, 8.8, -1.2, 2.3, tier === 'high' ? 84 : 52);
  const distantRidgeFar = createDistantSilhouetteGeometry(108, 13.5, 0.2, 7.9, tier === 'high' ? 96 : 60);
  const mistPlane = new THREE.PlaneGeometry(24, 9);
  const snowCount = tier === 'high' ? 460 : 220;
  const { geometry: snowParticles, params: snowParams } = createSnowParticles(snowCount);

  const textures: TerrainTextures = {
    mistVeil: createMistVeilTexture(),
    snowParticle: createSnowParticleTexture(),
  };

  const materials: TerrainMaterials = {
    ridge: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.06,
      flatShading: true,
      fog: true,
    }),
    ridgeWireframe: new THREE.MeshBasicMaterial({
      color: '#edf3fa',
      wireframe: true,
      transparent: true,
      opacity: 0.055,
      depthWrite: false,
      fog: true,
    }),
    distantNear: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.02,
      flatShading: true,
      fog: true,
      transparent: true,
      opacity: 0.92,
    }),
    distantFar: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      metalness: 0.0,
      flatShading: true,
      fog: true,
      transparent: true,
      opacity: 0.78,
    }),
    mistVeil: new THREE.MeshBasicMaterial({
      map: textures.mistVeil,
      color: '#d4dbe5',
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      fog: true,
      side: THREE.DoubleSide,
    }),
    snow: new THREE.PointsMaterial({
      map: textures.snowParticle,
      color: '#ffffff',
      size: tier === 'high' ? 0.072 : 0.082,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.64,
      depthWrite: false,
      fog: true,
    }),
  };

  const geometries: TerrainGeometries = {
    ridge,
    distantRidgeNear,
    distantRidgeFar,
    mistPlane,
    snowParticles,
  };

  const dispose = () => {
    geometries.ridge.dispose();
    geometries.distantRidgeNear.dispose();
    geometries.distantRidgeFar.dispose();
    geometries.mistPlane.dispose();
    geometries.snowParticles.dispose();

    Object.values(materials).forEach((m) => m.dispose());
    Object.values(textures).forEach((t) => t.dispose());
  };

  return {
    geometries,
    materials,
    textures,
    snowParams,
    dispose,
  };
}
