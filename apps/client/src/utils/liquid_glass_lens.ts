/**
 * WebView 的玻璃材质使用彩色位移图描出透镜边缘。
 * 搜索框和底栏共用长胶囊的法线，短胶囊、圆按钮和浮层在启用主题时各生成一次。
 * 纹理只描述形状，不截取页面、图片或文字。实际背景由 WebView 合成器采样。
 */

import LensWorker from './liquid_glass_maps.worker.ts?worker&inline'
import { dockSpecs, drawLensMaps, fixedSpecs, type LensFilterSpec, type LensSize } from './liquid_glass_maps'

const SVG_CONTAINER_ID = 'mini-hbut-liquid-glass-filters'

const buildFilterMarkup = (spec: LensFilterSpec, dispUrl: string, specUrl?: string): string => {
  const w = Math.max(48, Math.round(spec.cssWidth))
  const h = Math.max(36, Math.round(spec.cssHeight))
  if (!dispUrl) throw new Error('Missing displacement texture')

  const useSpecRim = spec.specularSaturation > 0 && spec.specularOpacity > 0
  if (useSpecRim) {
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

  // feImage 的百分比以外层 SVG 为基准。移动透镜宽度仅是底栏的一部分，
  // 使用实际像素宽高，避免套用整条底栏的纹理后只显示左上角。
  const size = spec.surface === 'lens' ? `width="${w}" height="${h}"` : 'width="100%" height="100%"'
  return `
    <filter id="${spec.id}" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">
      <feImage href="${dispUrl}" x="0" y="0" ${size} preserveAspectRatio="none" result="disp_map" />
      <feDisplacementMap in="SourceGraphic" in2="disp_map" scale="${spec.refractionScale}" xChannelSelector="R" yChannelSelector="G" />
    </filter>
  `
}

// 仅压缩透镜中心可能妨碍阅读的亮度区间，不在背景上铺设固定的有色面板。
// 三个颜色通道共用同一条连续曲线，中性灰保持中性。映射表不随手势重新生成。
function buildToneCurve(id: string, map: (fraction: number) => number) {
  const values = Array.from({ length: 33 }, (_, i) => map(i / 32).toFixed(4)).join(' ')
  const channels = ['R', 'G', 'B'].map(channel =>
    `<feFunc${channel} type="table" tableValues="${values}"/>`).join('')
  return `<filter id="${id}" color-interpolation-filters="sRGB">
    <feComponentTransfer>${channels}</feComponentTransfer>
  </filter>`
}

const lightTone = buildToneCurve('lg-dock-light', v => .67 + .33 * v ** 2.15)
const darkTone = buildToneCurve('lg-dock-dark', v => .29 * (1 - (1 - v) ** 3.1))

let lastDockW = 0
let lastDockH = 0

let fixedFilters = ''

function renderLensFilters(size: LensSize, urls: string[]) {
  const { width: w, height: h } = size
  const [frost, map, specular, droplet, ...fixed] = urls
  const { dock, lens } = dockSpecs(size)
  if (size.includeFixed) fixedFilters = fixedSpecs().map((spec, i) => buildFilterMarkup(spec, fixed[i])).join('\n')
  const filters = [
    buildFilterMarkup(dock, map, specular),
    buildFilterMarkup({
      ...dock, id: 'lg-pill-refract-fast', refractionScale: 24,
      specularSaturation: 0, specularOpacity: 0
    }, map),
    buildFilterMarkup(lens, droplet),
    lightTone, darkTone, fixedFilters
  ].join('\n')

  let svg = document.getElementById(SVG_CONTAINER_ID) as SVGSVGElement | null
  if (!svg) {
    const svgNS = 'http://www.w3.org/2000/svg'
    svg = document.createElementNS(svgNS, 'svg')
    svg.setAttribute('id', SVG_CONTAINER_ID)
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('focusable', 'false')
    svg.style.cssText =
      'position:fixed;left:-9999px;top:-9999px;overflow:hidden;pointer-events:none;opacity:0;'
    document.body.appendChild(svg)
  }
  svg.setAttribute('width', String(w))
  svg.setAttribute('height', String(h))
  svg.innerHTML = `<defs>${filters}</defs>`
  document.documentElement.style.setProperty('--lg-dock-frost-mask', `url("${frost}")`)
  document.documentElement.removeAttribute('data-ui-lens-fallback')
  lastDockW = w
  lastDockH = h
}

// Compatibility path for older WebViews without OffscreenCanvas or worker support.
function paintHere(size: LensSize) {
  try {
    const urls = drawLensMaps(size).map(image => {
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) throw new Error('Canvas unavailable')
      ctx.putImageData(image, 0, 0)
      return canvas.toDataURL('image/png')
    })
    if (!validMaps(size, urls)) throw new Error('Missing lens textures')
    renderLensFilters(size, urls)
    return true
  } catch {
    unmountLiquidGlassLensFilters()
    document.documentElement.setAttribute('data-ui-lens-fallback', '1')
    return false
  }
}

function validMaps(size: LensSize, urls: unknown): urls is string[] {
  return Array.isArray(urls) && urls.length === 4 + (size.includeFixed ? fixedSpecs().length : 0) &&
    urls.every(url => typeof url === 'string' && /^data:image\/png;base64,[a-zA-Z0-9+/]+={0,2}$/.test(url))
}

let pending: { size: LensSize, cancel: () => void } | undefined

// A cold WebView can block for a second uploading the first map to a 2D
// canvas. Let the compositor use native blur until all maps are ready.
// Dispose the worker immediately, including on resize or a theme change.
function paintAsync(size: LensSize) {
  const worker = new LensWorker()
  const cancel = () => {
    clearTimeout(timeout)
    worker.terminate()
    pending = undefined
  }
  const finish = (urls: unknown) => {
    if (pending?.size !== size) return
    cancel()
    if (validMaps(size, urls)) {
      try {
        renderLensFilters(size, urls)
        return
      } catch { /* Retry with the local canvas below. */ }
    }
    paintHere(size)
  }
  const timeout = setTimeout(() => finish(null), 5000)
  pending = { size, cancel }
  worker.onmessage = event => finish(event.data)
  worker.onmessageerror = () => finish(null)
  worker.onerror = event => {
    event.preventDefault()
    finish(null)
  }
  if (!lastDockW) document.documentElement.setAttribute('data-ui-lens-fallback', '1')
  worker.postMessage(size)
}

export const syncLiquidGlassLensFilters = (dockWidth = 354, dockHeight = 67): boolean => {
  if (typeof document === 'undefined' || !document.body) return false
  const width = Math.max(220, Math.round(dockWidth))
  const height = Math.max(52, Math.round(dockHeight))
  if (pending?.size.width === width && pending.size.height === height) return true
  pending?.cancel()
  if (lastDockW === width && lastDockH === height && document.getElementById(SVG_CONTAINER_ID)) return true
  const size = { width, height, includeFixed: !fixedFilters }
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    try {
      paintAsync(size)
      return true
    } catch {
      pending?.cancel()
    }
  }
  return paintHere(size)
}

export const mountLiquidGlassLensFilters = (): boolean =>
  !!pending || (typeof document !== 'undefined' && !!document.getElementById(SVG_CONTAINER_ID)) || syncLiquidGlassLensFilters()

export const unmountLiquidGlassLensFilters = (): void => {
  pending?.cancel()
  lastDockW = 0
  lastDockH = 0
  fixedFilters = ''
  if (typeof document === 'undefined') return
  document.documentElement.removeAttribute('data-ui-lens-fallback')
  document.documentElement.style.removeProperty('--lg-dock-frost-mask')
  document.getElementById(SVG_CONTAINER_ID)?.remove()
}
