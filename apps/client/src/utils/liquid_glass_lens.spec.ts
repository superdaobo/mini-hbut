import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  mountLiquidGlassLensFilters, syncLiquidGlassLensFilters, unmountLiquidGlassLensFilters
} from './liquid_glass_lens'

const workers: Worker[] = []
vi.mock('./liquid_glass_maps.worker.ts?worker&inline', () => ({
  default: class {
    postMessage = vi.fn()
    terminate = vi.fn()
    constructor() { workers.push(this as unknown as Worker) }
  }
}))

function enableWorker() {
  vi.stubGlobal('Worker', class {})
  vi.stubGlobal('OffscreenCanvas', class {})
  return (worker: Worker, count: number) => {
    const data = Array(count).fill('data:image/png;base64,AA==')
    worker.onmessage?.(new MessageEvent('message', { data }))
  }
}

function page() {
  vi.stubGlobal('ImageData', class {
    data: Uint8ClampedArray
    constructor(public width: number, public height: number) {
      this.data = new Uint8ClampedArray(width * height * 4)
    }
  })
  const images: Array<{ width: number; height: number; data: Uint8ClampedArray }> = []
  let attached = false
  const svg = {
    setAttribute: vi.fn(), innerHTML: '', style: { cssText: '' },
    remove: () => { attached = false }
  }
  const canvas = vi.fn(() => ({
    width: 0, height: 0,
    getContext: () => ({
      putImageData: (image: ImageData) => images.push(image)
    }),
    toDataURL: () => 'data:image/png;base64,AA=='
  }))
  const attributes = new Map<string, string>()
  const style = { setProperty: vi.fn(), removeProperty: vi.fn() }
  vi.stubGlobal('document', {
    createElement: canvas, createElementNS: () => svg,
    body: { appendChild: () => { attached = true } },
    getElementById: () => attached ? svg : null,
    documentElement: {
      style, setAttribute: (name: string, v: string) => attributes.set(name, v),
      removeAttribute: (name: string) => attributes.delete(name)
    }
  })
  return { svg, canvas, attributes, style, images }
}

afterEach(() => {
  unmountLiquidGlassLensFilters()
  workers.length = 0
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('liquid lens textures', () => {
  it('publishes only the latest size and never revives filters after leaving the theme', () => {
    const { canvas, svg, attributes } = page()
    const finish = enableWorker()
    syncLiquidGlassLensFilters(300, 64)
    mountLiquidGlassLensFilters()
    syncLiquidGlassLensFilters(300, 64)
    expect(workers).toHaveLength(1)
    expect(workers[0].postMessage).toHaveBeenCalledWith({ width: 300, height: 64, includeFixed: true })
    syncLiquidGlassLensFilters(322, 68)
    expect(workers[0].terminate).toHaveBeenCalledOnce()
    finish(workers[0], 7)
    expect(svg.innerHTML).toBe('')
    finish(workers[1], 7)
    expect(workers[1].terminate).toHaveBeenCalledOnce()
    expect(svg.innerHTML).toContain('width="74" height="60"')
    expect(attributes.has('data-ui-lens-fallback')).toBe(false)
    syncLiquidGlassLensFilters(360, 68)
    expect(workers[2].postMessage).toHaveBeenCalledWith({ width: 360, height: 68, includeFixed: false })
    finish(workers[2], 4)
    expect(svg.innerHTML).toContain('lg-round-refract')
    expect(svg.innerHTML).toContain('width="83" height="60"')
    syncLiquidGlassLensFilters(390, 68)
    unmountLiquidGlassLensFilters()
    finish(workers[3], 4)
    expect(document.getElementById('mini-hbut-liquid-glass-filters')).toBeNull()
    expect(canvas).not.toHaveBeenCalled()
  })

  it('recovers from an incomplete worker result and a timeout on the local canvas', () => {
    vi.useFakeTimers()
    const { canvas, attributes } = page()
    const finish = enableWorker()
    syncLiquidGlassLensFilters(300, 64)
    finish(workers[0], 2)
    expect(canvas).toHaveBeenCalledTimes(7)
    syncLiquidGlassLensFilters(330, 64)
    vi.advanceTimersByTime(5001)
    expect(workers[1].terminate).toHaveBeenCalledOnce()
    expect(canvas).toHaveBeenCalledTimes(11)
    expect(attributes.has('data-ui-lens-fallback')).toBe(false)
  })

  it('reuses the normal map in balanced mode, skips equal sizes and retains sheet geometry through resizes', () => {
    const { svg, canvas, style } = page()
    expect(syncLiquidGlassLensFilters(300, 64)).toBe(true)
    expect(canvas).toHaveBeenCalledTimes(7)
    expect(svg.innerHTML.match(/<filter /g)).toHaveLength(8)
    for (const shape of ['sheet', 'round', 'short']) expect(svg.innerHTML).toContain(`lg-${shape}-refract`)
    expect(svg.innerHTML).not.toMatch(/NaN|undefined/)
    expect(svg.innerHTML.match(/<feImage[^>]+width="100%" height="100%"/g)).toHaveLength(6)
    expect(svg.innerHTML).toMatch(/id="lg-droplet-lens"[^>]*>\s*<feImage[^>]+width="68" height="56"/)
    expect(mountLiquidGlassLensFilters()).toBe(true)
    expect(syncLiquidGlassLensFilters(300, 64)).toBe(true)
    expect(canvas).toHaveBeenCalledTimes(7)
    expect(syncLiquidGlassLensFilters(322, 68)).toBe(true)
    expect(svg.innerHTML).toMatch(/id="lg-droplet-lens"[^>]*>\s*<feImage[^>]+width="74" height="60"/)
    expect(canvas).toHaveBeenCalledTimes(11)
    unmountLiquidGlassLensFilters()
    expect(style.removeProperty).toHaveBeenCalledWith('--lg-dock-frost-mask')
    expect(document.getElementById('mini-hbut-liquid-glass-filters')).toBeNull()
  })

  it('keeps the flat center neutral and bends opposite edges symmetrically', () => {
    const { images } = page()
    expect(syncLiquidGlassLensFilters(300, 64)).toBe(true)
    for (const width of [600, 136, 96, 176]) {
      const image = images.find(i => i.width === width && i.data[0] === 128)!
      const { data, height } = image
      const sample = (x: number, y: number, channel: number) => data[(y * width + x) * 4 + channel]
      const x = width / 2
      const y = height / 2
      for (const channel of [0, 1]) expect(sample(x, y, channel)).toBeCloseTo(128, 0)
      const left = sample(3, y, 0)
      const top = sample(x, 3, 1)
      expect(left).toBeGreaterThan(160)
      expect(top).toBeGreaterThan(160)
      expect(Math.abs(left + sample(width - 4, y, 0) - 256)).toBeLessThanOrEqual(1)
      expect(Math.abs(top + sample(x, height - 4, 1) - 256)).toBeLessThanOrEqual(1)
    }
  })

  it('preserves neutral backgrounds with monotonic, identical tone curves across RGB', () => {
    const { svg } = page()
    expect(syncLiquidGlassLensFilters()).toBe(true)
    for (const theme of ['light', 'dark']) {
      const filter = svg.innerHTML.split(`id="lg-dock-${theme}"`)[1].split('</filter>')[0]
      const channels = Array.from(filter.matchAll(/tableValues="([^"]+)"/g), match => match[1])
      expect(channels).toHaveLength(3)
      expect(new Set(channels).size).toBe(1)
      const values = channels[0].split(' ').map(Number)
      expect(values.length).toBeGreaterThan(2)
      expect(values.every((v, i) => v >= 0 && v <= 1 && (!i || v >= values[i - 1]))).toBe(true)
      expect(values[values.length - 1] - values[0]).toBeGreaterThan(.28)
      if (theme === 'light') {
        expect(values[values.length - 1]).toBe(1)
        expect(values[0]).toBeGreaterThanOrEqual(.67)
      } else {
        expect(values[0]).toBe(0)
        expect(values[values.length - 1]).toBeLessThanOrEqual(.29)
      }
    }
  })

  it('handles a blocked worker and ignores a late error after successful painting', () => {
    const { attributes, canvas } = page()
    const finish = enableWorker()
    syncLiquidGlassLensFilters(300, 64)
    const error = new Event('error', { cancelable: true }) as ErrorEvent
    workers[0].onerror?.(error)
    expect(error.defaultPrevented).toBe(true)
    expect(workers[0].terminate).toHaveBeenCalledOnce()
    expect(canvas).toHaveBeenCalledTimes(7)
    syncLiquidGlassLensFilters(360, 64)
    finish(workers[1], 4)
    workers[1].onerror?.(error)
    expect(canvas).toHaveBeenCalledTimes(7)
    expect(attributes.has('data-ui-lens-fallback')).toBe(false)
  })

  it('drops an incomplete filter after canvas failure, then allows a clean retry', () => {
    const { canvas, attributes } = page()
    canvas.mockImplementationOnce(() => { throw new Error('canvas restricted') })
    expect(syncLiquidGlassLensFilters()).toBe(false)
    expect(document.getElementById('mini-hbut-liquid-glass-filters')).toBeNull()
    expect(attributes.get('data-ui-lens-fallback')).toBe('1')
    expect(mountLiquidGlassLensFilters()).toBe(true)
    expect(attributes.has('data-ui-lens-fallback')).toBe(false)
  })
})
