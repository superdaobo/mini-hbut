/**
 * WebView 的玻璃材质使用彩色位移图描出透镜边缘。
 * 常规与平衡模式共用底栏纹理。弹层只需一张低分辨率圆角矩形图，文字始终在材质层上方。
 */

const SVG_CONTAINER_ID = 'mini-hbut-liquid-glass-filters'

type SurfaceKind = 'convex_squircle' | 'convex_circle' | 'panel'

interface LensFilterSpec {
  id: string
  cssWidth: number
  cssHeight: number
  bezelWidth: number
  curvePower: number
  refractionScale: number
  radialBoost: number
  surface: SurfaceKind
  specularSaturation: number
  specularOpacity: number
  centerMagnify?: number
}

/** 胶囊用双倍采样，磨砂弹层只在边缘采样。 */
const generateDisplacementMap = (spec: LensFilterSpec): string => {
  if (typeof document === 'undefined') return ''
  const cssW = Math.max(48, Math.round(spec.cssWidth))
  const cssH = Math.max(36, Math.round(spec.cssHeight))
  const ratio = spec.surface === 'panel' ? 1 : 2
  const cw = Math.min(960, cssW * ratio)
  const ch = Math.min(640, cssH * ratio)
  const scaleY = ch / cssH
  const r = spec.surface === 'panel' ? 14 : Math.min(ch / 2, cw / 2)
  const bevel = Math.max(6, Math.min(spec.bezelWidth * scaleY, r - 1))

  const canvas = document.createElement('canvas')
  canvas.width = cw
  canvas.height = ch
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''

  const img = ctx.createImageData(cw, ch)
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
        const mag =
          spec.surface === 'convex_circle'
            ? Math.pow(1 - u, 1.75)
            : Math.pow(1 - u, spec.curvePower)
        const nx = Math.sign(px) * qx / distance
        const ny = Math.sign(py) * qy / distance
        const ix = (x / cw - 0.5) * 2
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

  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL('image/png')
}

/** 生成 60° 方向性玻璃曲面内反射遮罩图（2x 高清） */
const generateSpecularMap = (
  cssW: number,
  cssH: number,
  bezelWidth: number,
  angle = Math.PI / 3
): string => {
  if (typeof document === 'undefined') return ''
  const cw = Math.min(960, cssW * 2)
  const ch = Math.min(640, cssH * 2)
  const scaleY = ch / cssH
  const r = Math.min(ch / 2, cw / 2)
  const bw = Math.max(4, Math.min(bezelWidth * scaleY, r - 1))

  const canvas = document.createElement('canvas')
  canvas.width = cw
  canvas.height = ch
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''

  const img = ctx.createImageData(cw, ch)
  const d = img.data
  d.fill(0)

  const rSq = r * r
  const r1Sq = (r + 2) * (r + 2)
  const rBSq = Math.max(r - bw, 0) * Math.max(r - bw, 0)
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
      const edge = Math.sqrt(Math.max(0, 1 - Math.pow(Math.min(1, fromSideCss / 2.6), 2)))
      const coeff = dot * edge
      const col = Math.min(255, Math.round(255 * coeff))
      const alpha = Math.min(255, Math.round(col * coeff * op))
      const idx = (y1 * cw + x1) * 4
      d[idx] = col
      d[idx + 1] = col
      d[idx + 2] = col
      d[idx + 3] = alpha
    }
  }

  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL('image/png')
}

/**
 * 生成 2x 内部柔雾遮罩图：
 * - 外沿 `rimClearPx`（默认 4.2px）为 0% 不透明，彻底露出底下锐利清晰的曲面玻璃折射边；
 * - `rimClearPx` → `rimClearPx + rimFeatherPx` 之间用 smoothstep 丝滑羽化；
 * - 内部平坦主体 100% 不透明，呈现官方 iOS 26 的奶油柔雾玻璃心。
 */
const generateInteriorFrostMaskUrl = (
  cssW: number,
  cssH: number,
  rimClearPx = 4.2,
  rimFeatherPx = 11.5
): string => {
  if (typeof document === 'undefined') return ''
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

  const canvas = document.createElement('canvas')
  canvas.width = cw
  canvas.height = ch
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''

  const img = ctx.createImageData(cw, ch)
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

  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL('image/png')
}

const buildFilterMarkup = (spec: LensFilterSpec, dispUrl = generateDisplacementMap(spec)): string => {
  const w = Math.max(48, Math.round(spec.cssWidth))
  const h = Math.max(36, Math.round(spec.cssHeight))
  if (!dispUrl) throw new Error('Missing displacement texture')

  const useSpecRim = spec.specularSaturation > 0 && spec.specularOpacity > 0
  if (useSpecRim) {
    const specUrl = generateSpecularMap(w, h, spec.bezelWidth * 1.4)
    if (!specUrl) throw new Error('Missing specular texture')
    return `
      <filter id="${spec.id}" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">
        <feImage href="${dispUrl}" x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="disp_map" />
        <feDisplacementMap in="SourceGraphic" in2="disp_map" scale="${spec.refractionScale}" xChannelSelector="R" yChannelSelector="G" result="displaced" />
        <feColorMatrix in="displaced" type="saturate" values="${spec.specularSaturation}" result="displaced_sat" />
        <feImage href="${specUrl}" x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="spec_layer" />
        <feComposite in="displaced_sat" in2="spec_layer" operator="in" result="spec_masked" />
        <feComponentTransfer in="spec_layer" result="spec_faded">
          <feFuncA type="linear" slope="${spec.specularOpacity}" />
        </feComponentTransfer>
        <feBlend in="spec_masked" in2="displaced" mode="normal" result="with_sat" />
        <feBlend in="spec_faded" in2="with_sat" mode="normal" />
      </filter>
    `
  }

  return `
    <filter id="${spec.id}" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">
      <feImage href="${dispUrl}" x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="disp_map" />
      <feDisplacementMap in="SourceGraphic" in2="disp_map" scale="${spec.refractionScale}" xChannelSelector="R" yChannelSelector="G" />
    </filter>
  `
}

let lastDockW = 0
let lastDockH = 0

let sheetFilter = ''

const renderLensFilters = (dockWidth: number, dockHeight: number): boolean => {
  if (typeof document === 'undefined' || !document.body) return false
  const w = Math.max(220, Math.round(dockWidth))
  const h = Math.max(52, Math.round(dockHeight))
  if (w === lastDockW && h === lastDockH && document.getElementById(SVG_CONTAINER_ID)) {
    return true
  }
  lastDockW = w
  lastDockH = h

  let svg = document.getElementById(SVG_CONTAINER_ID) as SVGSVGElement | null
  if (!svg) {
    const svgNS = 'http://www.w3.org/2000/svg'
    svg = document.createElementNS(svgNS, 'svg')
    svg.setAttribute('id', SVG_CONTAINER_ID)
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('focusable', 'false')
    svg.setAttribute('width', String(w))
    svg.setAttribute('height', String(h))
    svg.style.cssText =
      'position:fixed;left:-9999px;top:-9999px;overflow:hidden;pointer-events:none;opacity:0;'
    document.body.appendChild(svg)
  } else {
    svg.setAttribute('width', String(w))
    svg.setAttribute('height', String(h))
  }

  // 同步双区变模糊所需的 2x 柔雾核心羽化遮罩（外沿 2.5px 渐入、15px 超平滑羽化，消除内外断层）
  const frostMaskUrl = generateInteriorFrostMaskUrl(w, h, 2.5, 15.0)
  if (frostMaskUrl) {
    document.documentElement.style.setProperty('--lg-dock-frost-mask', `url("${frostMaskUrl}")`)
  }

  const dropletW = Math.max(72, Math.round((w - 12) / 4) - 4)
  const dropletH = Math.max(44, h - 8)

  const dock: LensFilterSpec = {
    id: 'lg-pill-refract', cssWidth: w, cssHeight: h, surface: 'convex_squircle',
    bezelWidth: 16, curvePower: 2, refractionScale: 14, radialBoost: 0.18,
    specularSaturation: 2.15, specularOpacity: 0.28
  }
  const map = generateDisplacementMap(dock)
  if (!sheetFilter) {
    sheetFilter = buildFilterMarkup({
      id: 'lg-sheet-refract', cssWidth: 176, cssHeight: 224, surface: 'panel',
      bezelWidth: 9, curvePower: 2, refractionScale: 10, radialBoost: 0.05,
      specularSaturation: 0, specularOpacity: 0
    })
  }
  const filters = [
    buildFilterMarkup(dock, map),
    buildFilterMarkup({
      ...dock, id: 'lg-pill-refract-fast', refractionScale: 10,
      specularSaturation: 0, specularOpacity: 0
    }, map),
    buildFilterMarkup({
      id: 'lg-droplet-lens', cssWidth: dropletW, cssHeight: dropletH, surface: 'convex_circle',
      bezelWidth: 16, curvePower: 1.8, refractionScale: 15, radialBoost: 0.14,
      specularSaturation: 0, specularOpacity: 0, centerMagnify: 0.16
    }),
    sheetFilter
  ].join('\n')

  svg.innerHTML = `<defs>${filters}</defs>`
  return true
}

export const syncLiquidGlassLensFilters = (dockWidth = 354, dockHeight = 67): boolean => {
  if (typeof document === 'undefined' || !document.body) return false
  try {
    const ready = renderLensFilters(dockWidth, dockHeight)
    if (ready) document.documentElement.removeAttribute('data-ui-lens-fallback')
    return ready
  } catch {
    // 限制画布读取或显存不足时仍保留按钮、颜色和原有弹簧交互。
    unmountLiquidGlassLensFilters()
    document.documentElement.setAttribute('data-ui-lens-fallback', '1')
    return false
  }
}

export const mountLiquidGlassLensFilters = (): boolean =>
  (typeof document !== 'undefined' && !!document.getElementById(SVG_CONTAINER_ID)) || syncLiquidGlassLensFilters()

export const unmountLiquidGlassLensFilters = (): void => {
  lastDockW = 0
  lastDockH = 0
  sheetFilter = ''
  if (typeof document === 'undefined') return
  document.documentElement.removeAttribute('data-ui-lens-fallback')
  document.documentElement.style.removeProperty('--lg-dock-frost-mask')
  document.getElementById(SVG_CONTAINER_ID)?.remove()
}
