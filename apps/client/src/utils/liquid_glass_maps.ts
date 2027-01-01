type SurfaceKind = 'dock' | 'lens' | 'panel' | 'control'

export interface LensFilterSpec {
  id: string
  cssWidth: number
  cssHeight: number
  bezelWidth: number
  refractionScale: number
  radialBoost: number
  surface: SurfaceKind
  specularSaturation: number
  specularOpacity: number
  centerMagnify?: number
}

// 圆弧边缘比中间薄，但入射角更大。按折射后的侧向位移生成一次查找表，
// 避免把几何计算放进渲染帧，也避免用线性拉伸把直边上的字压成一条线。
const bevelProfile = Float32Array.from({ length: 257 }, (_, i) => {
  const sin = 1 - i / 256
  const cos = Math.sqrt(1 - sin * sin)
  const ratio = 1 / 1.5
  const refractedCos = Math.sqrt(1 - (ratio * sin) ** 2)
  const slope = sin * (refractedCos - ratio * cos) / (cos * refractedCos + ratio * sin * sin)
  const thickness = 0.32 + cos
  return Math.min(1, 2.15 * thickness * slope) * sin * Math.sqrt(sin)
})

/** 胶囊用双倍采样，磨砂弹层只在边缘采样。 */
const generateDisplacementMap = (spec: LensFilterSpec): ImageData => {
  const cssW = Math.max(48, Math.round(spec.cssWidth))
  const cssH = Math.max(36, Math.round(spec.cssHeight))
  const ratio = spec.surface === 'panel' ? 1 : 2
  const cw = Math.min(960, cssW * ratio)
  const ch = Math.min(640, cssH * ratio)
  const scaleY = ch / cssH
  const r = spec.surface === 'panel' ? 14 : Math.min(ch / 2, cw / 2)
  const bevel = Math.max(6, Math.min(spec.bezelWidth * scaleY, r - 1))

  const img = new ImageData(cw, ch)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    d[i] = 128
    d[i + 1] = 128
    d[i + 2] = 0
    d[i + 3] = 255
  }

  const hx = cw / 2
  const hy = ch / 2
  const bx = Math.max(0, hx - r)
  const by = Math.max(0, hy - r)
  const centerMag = spec.centerMagnify ?? 0

  for (let y = 0; y < ch; y += 1) {
    const py = y + 0.5 - hy
    for (let x = 0; x < cw; x += 1) {
      const px = x + 0.5 - hx
      // 到最近圆心或直边中轴的向量同时给出距离与法线，免去逐像素四次差分。
      const qx = Math.max(Math.abs(px) - bx, 0)
      const qy = Math.max(Math.abs(py) - by, 0)
      const distance = Math.sqrt(qx * qx + qy * qy)
      if (distance >= r) continue
      const edge = r - distance
      let dX = 0
      let dY = 0

      if (edge < bevel) {
        const u = edge / bevel
        const mag = spec.surface === 'panel' ? (1 - u) ** 2 : bevelProfile[Math.round(u * 256)]
        const nx = Math.sign(px) * qx / distance
        const ny = Math.sign(py) * qy / distance
        const ix = px / hx
        dX = -nx * mag - ix * spec.radialBoost * mag
        dY = -ny * mag
      }

      if (centerMag > 0) {
        dX += -(px / hx) * centerMag
        dY += -(py / hy) * centerMag
      }

      if (dX !== 0 || dY !== 0) {
        const idx = (y * cw + x) * 4
        d[idx] = Math.max(1, Math.min(254, Math.round(128 + dX * 126)))
        d[idx + 1] = Math.max(1, Math.min(254, Math.round(128 + dY * 126)))
      }
    }
  }

  return img
}

/** 窄的镜面反光和内侧较柔的回光共用同一张遮罩，不增加合成层。 */
const generateSpecularMap = (
  cssW: number,
  cssH: number,
  bezelWidth: number,
  angle = Math.PI / 3
): ImageData => {
  const cw = Math.min(960, cssW * 2)
  const ch = Math.min(640, cssH * 2)
  const scaleY = ch / cssH
  const r = Math.min(ch / 2, cw / 2)
  const bw = Math.max(4, Math.min(bezelWidth * scaleY, r - 1))

  const img = new ImageData(cw, ch)
  const d = img.data

  const rSq = r * r
  const r1Sq = (r + 2) * (r + 2)
  const rBSq = Math.max(0, r - Math.min(bw, 5 * scaleY)) ** 2
  const wB = Math.max(0, cw - r * 2)
  const hB = Math.max(0, ch - r * 2)
  const svX = Math.cos(angle)
  const svY = Math.sin(angle)

  for (let y1 = 0; y1 < ch; y1 += 1) {
    for (let x1 = 0; x1 < cw; x1 += 1) {
      const x = x1 < r ? x1 - r : x1 >= cw - r ? x1 - r - wB : 0
      const y = y1 < r ? y1 - r : y1 >= ch - r ? y1 - r - hB : 0
      const dSq = x * x + y * y
      if (dSq > r1Sq || dSq < rBSq || dSq === 0) continue

      const dist = Math.sqrt(dSq)
      const fromSideCss = Math.max(0, (r - dist) / scaleY)
      const op = dSq < rSq ? 1 : 1 - (dist - r) / 2
      if (op <= 0) continue

      const cos = x / dist
      const sin = -y / dist
      const dot = Math.abs(cos * svX + sin * svY)
      const highlight = Math.max(0, 1 - fromSideCss / 1.7) * dot ** 3
      const reflection = Math.max(0, 1 - Math.abs(fromSideCss - 2.4) / 2.2) ** 2 * (.18 + .32 * (1 - dot))
      const alpha = Math.round(255 * (highlight + reflection) * op)
      const idx = (y1 * cw + x1) * 4
      d[idx] = d[idx + 1] = d[idx + 2] = 255
      d[idx + 3] = alpha
    }
  }

  return img
}

/** 先留下清透的折射边缘，再平滑过渡到保护文字的柔焦中心。 */
const generateInteriorFrostMask = (
  cssW: number,
  cssH: number,
  rimClearPx = 3.25,
  rimFeatherPx = 8.5
): ImageData => {
  const cw = Math.min(960, cssW * 2)
  const ch = Math.min(640, cssH * 2)
  const scaleY = ch / cssH
  const r = Math.min(ch / 2, cw / 2)
  const hx = cw / 2
  const hy = ch / 2
  const bx = Math.max(0, hx - r)
  const by = Math.max(0, hy - r)
  const clear2 = rimClearPx * scaleY
  const feather2 = Math.max(2, rimFeatherPx * scaleY)

  const img = new ImageData(cw, ch)
  const d = img.data

  for (let y = 0; y < ch; y += 1) {
    const py = y + 0.5 - hy
    for (let x = 0; x < cw; x += 1) {
      const px = x + 0.5 - hx
      const qx = Math.max(Math.abs(px) - bx, 0)
      const qy = Math.max(Math.abs(py) - by, 0)
      const dist = Math.sqrt(qx * qx + qy * qy) - r
      if (dist >= 0) continue

      const edge = -dist
      if (edge <= clear2) continue

      const t = Math.min(1, (edge - clear2) / feather2)
      const alpha = t * t * (3 - 2 * t)
      const idx = (y * cw + x) * 4
      d[idx] = 255
      d[idx + 1] = 255
      d[idx + 2] = 255
      d[idx + 3] = Math.round(alpha * 255)
    }
  }

  return img
}

export function fixedSpecs(): LensFilterSpec[] {
  const base = { specularSaturation: 0, specularOpacity: 0, radialBoost: .05 }
  return [
    {
      ...base, id: 'lg-sheet-refract', cssWidth: 176, cssHeight: 224, surface: 'panel',
      bezelWidth: 10, refractionScale: 14
    },
    {
      ...base, id: 'lg-round-refract', cssWidth: 48, cssHeight: 48, surface: 'control',
      bezelWidth: 10, refractionScale: 16
    },
    {
      ...base, id: 'lg-short-refract', cssWidth: 88, cssHeight: 40, surface: 'control',
      bezelWidth: 9, refractionScale: 14
    }
  ]
}

export type LensSize = { width: number, height: number, includeFixed: boolean }

export function dockSpecs({ width, height }: LensSize) {
  const dock: LensFilterSpec = {
    id: 'lg-pill-refract', cssWidth: width, cssHeight: height, surface: 'dock',
    bezelWidth: 17, refractionScale: 34, radialBoost: .1,
    specularSaturation: 1.36, specularOpacity: .58
  }
  const lens: LensFilterSpec = {
    id: 'lg-droplet-lens', surface: 'lens',
    cssWidth: Math.max(48, Math.round((width - 12) / 4) - 4), cssHeight: Math.max(44, height - 8),
    bezelWidth: 12, refractionScale: 25, radialBoost: .06,
    specularSaturation: 0, specularOpacity: 0, centerMagnify: .3
  }
  return { dock, lens }
}

// Only geometry is passed to the worker. Never take a snapshot of the page.
export function drawLensMaps(size: LensSize): ImageData[] {
  const { dock, lens } = dockSpecs(size)
  return [
    generateInteriorFrostMask(size.width, size.height),
    generateDisplacementMap(dock),
    generateSpecularMap(size.width, size.height, dock.bezelWidth * 1.4),
    generateDisplacementMap(lens),
    ...(size.includeFixed ? fixedSpecs().map(generateDisplacementMap) : [])
  ]
}
