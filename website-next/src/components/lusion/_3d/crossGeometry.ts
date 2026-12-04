import * as THREE from 'three';

const ARM_HALF_LEN = 0.72;
const OUTER_R = 0.255;
const INNER_R = 0.145;
const OUTER_BEVEL = 0.044;
const INNER_BEVEL = 0.018;
const RIM_INSET = 0.068;
const BORE_DEPTH = 0.27;

/**
 * Pure TypeScript indexed BufferGeometry merger (position + normal + index).
 * Disposes all temporary input geometries after copying so nothing leaks.
 */
function mergeAndDispose(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVertices = 0;
  let totalIndices = 0;

  for (const geom of geometries) {
    const pos = geom.getAttribute('position');
    const idx = geom.getIndex();
    totalVertices += pos.count;
    totalIndices += idx ? idx.count : pos.count;
  }

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  const indices =
    totalVertices > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

  let vertexOffset = 0;
  let indexOffset = 0;

  for (const geom of geometries) {
    const pos = geom.getAttribute('position');
    const norm = geom.getAttribute('normal');
    const idx = geom.getIndex();

    for (let i = 0; i < pos.count; i++) {
      const o = (vertexOffset + i) * 3;
      positions[o] = pos.getX(i);
      positions[o + 1] = pos.getY(i);
      positions[o + 2] = pos.getZ(i);
      normals[o] = norm.getX(i);
      normals[o + 1] = norm.getY(i);
      normals[o + 2] = norm.getZ(i);
    }

    if (idx) {
      for (let i = 0; i < idx.count; i++) {
        indices[indexOffset + i] = idx.getX(i) + vertexOffset;
      }
      indexOffset += idx.count;
    } else {
      for (let i = 0; i < pos.count; i++) {
        indices[indexOffset + i] = i + vertexOffset;
      }
      indexOffset += pos.count;
    }

    vertexOffset += pos.count;
    geom.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

/**
 * Builds a single hollow chamfered cylindrical tube along the Y axis.
 * Winding is verified so outward walls, beveled rings, and inner bore rims
 * all have exact outward/inward surface normals.
 */
function createSingleArmLathe(radialSegments: number): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  const L = ARM_HALF_LEN;

  // 1. Bottom inner bore rim (facing inward into bore)
  pts.push(new THREE.Vector2(INNER_R, -L + RIM_INSET));
  pts.push(new THREE.Vector2(INNER_R, -L + INNER_BEVEL));

  // 2. Bottom inner bevel arc
  const innerSteps = 2;
  for (let i = 1; i <= innerSteps; i++) {
    const theta = Math.PI + (i / innerSteps) * (Math.PI * 0.5);
    pts.push(
      new THREE.Vector2(
        INNER_R + INNER_BEVEL + Math.cos(theta) * INNER_BEVEL,
        -L + INNER_BEVEL + Math.sin(theta) * INNER_BEVEL,
      ),
    );
  }

  // 3. Bottom flat ring face -> start of outer bevel
  pts.push(new THREE.Vector2(OUTER_R - OUTER_BEVEL, -L));

  // 4. Bottom outer chamfer arc (silky specular lip)
  const outerSteps = 4;
  for (let i = 1; i <= outerSteps; i++) {
    const theta = -Math.PI * 0.5 + (i / outerSteps) * (Math.PI * 0.5);
    pts.push(
      new THREE.Vector2(
        OUTER_R - OUTER_BEVEL + Math.cos(theta) * OUTER_BEVEL,
        -L + OUTER_BEVEL + Math.sin(theta) * OUTER_BEVEL,
      ),
    );
  }

  // 5. Outer cylinder shaft (subdivided lightly for smooth specular gradients)
  pts.push(new THREE.Vector2(OUTER_R, 0));
  pts.push(new THREE.Vector2(OUTER_R, L - OUTER_BEVEL));

  // 6. Top outer chamfer arc
  for (let i = 1; i <= outerSteps; i++) {
    const theta = (i / outerSteps) * (Math.PI * 0.5);
    pts.push(
      new THREE.Vector2(
        OUTER_R - OUTER_BEVEL + Math.cos(theta) * OUTER_BEVEL,
        L - OUTER_BEVEL + Math.sin(theta) * OUTER_BEVEL,
      ),
    );
  }

  // 7. Top flat ring face -> start of top inner bevel
  pts.push(new THREE.Vector2(INNER_R + INNER_BEVEL, L));

  // 8. Top inner bevel arc
  for (let i = 1; i <= innerSteps; i++) {
    const theta = Math.PI * 0.5 + (i / innerSteps) * (Math.PI * 0.5);
    pts.push(
      new THREE.Vector2(
        INNER_R + INNER_BEVEL + Math.cos(theta) * INNER_BEVEL,
        L - INNER_BEVEL + Math.sin(theta) * INNER_BEVEL,
      ),
    );
  }

  // 9. Top inner bore rim
  pts.push(new THREE.Vector2(INNER_R, L - RIM_INSET));

  return new THREE.LatheGeometry(pts, radialSegments);
}

/**
 * Builds one recessed circular dark bore interior cup at the +Y face.
 */
function createSingleBoreCup(radialSegments: number): THREE.LatheGeometry {
  const rIn = INNER_R - 0.002;
  const topY = ARM_HALF_LEN - RIM_INSET * 0.82;
  const floorY = ARM_HALF_LEN - BORE_DEPTH;

  const pts: THREE.Vector2[] = [
    new THREE.Vector2(rIn, topY),
    new THREE.Vector2(rIn, floorY),
    new THREE.Vector2(rIn - 0.003, floorY),
    new THREE.Vector2(0.001, floorY),
  ];

  return new THREE.LatheGeometry(pts, radialSegments);
}

export type CrossGeometries = {
  outer: THREE.BufferGeometry;
  bore: THREE.BufferGeometry;
  dispose: () => void;
};

/**
 * Creates the complete 6-armed hollow cylindrical cross geometry set:
 * - `outer`: 3 intersecting chamfered hollow tubes along X, Y, Z
 * - `bore`: 6 recessed matte dark circular bore interiors on ±X, ±Y, ±Z
 */
export function createCrossGeometries(tier: 'high' | 'medium'): CrossGeometries {
  const radialSegments = tier === 'high' ? 32 : 20;

  const armY = createSingleArmLathe(radialSegments);
  const armX = armY.clone().rotateZ(Math.PI * 0.5);
  const armZ = armY.clone().rotateX(Math.PI * 0.5);
  const outer = mergeAndDispose([armY, armX, armZ]);

  const borePosY = createSingleBoreCup(radialSegments);
  const boreNegY = borePosY.clone().rotateX(Math.PI);
  const borePosX = borePosY.clone().rotateZ(-Math.PI * 0.5);
  const boreNegX = borePosY.clone().rotateZ(Math.PI * 0.5);
  const borePosZ = borePosY.clone().rotateX(Math.PI * 0.5);
  const boreNegZ = borePosY.clone().rotateX(-Math.PI * 0.5);
  const bore = mergeAndDispose([borePosY, boreNegY, borePosX, boreNegX, borePosZ, boreNegZ]);

  return {
    outer,
    bore,
    dispose: () => {
      outer.dispose();
      bore.dispose();
    },
  };
}
