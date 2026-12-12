import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  mountLiquidGlassLensFilters, syncLiquidGlassLensFilters, unmountLiquidGlassLensFilters
} from './liquid_glass_lens'

function page() {
  let attached = false
  const svg = {
    setAttribute: vi.fn(), innerHTML: '', style: { cssText: '' },
    remove: () => { attached = false }
  }
  const canvas = vi.fn(() => ({
    width: 0, height: 0,
    getContext: () => ({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: vi.fn()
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
  return { svg, canvas, attributes, style }
}

afterEach(() => {
  unmountLiquidGlassLensFilters()
  vi.unstubAllGlobals()
})

describe('liquid lens textures', () => {
  it('reuses the normal map in balanced mode, skips equal sizes and retains sheet geometry through resizes', () => {
    const { svg, canvas, style } = page()
    expect(syncLiquidGlassLensFilters(300, 64)).toBe(true)
    expect(canvas).toHaveBeenCalledTimes(5)
    expect(svg.innerHTML.match(/<filter /g)).toHaveLength(4)
    expect(svg.innerHTML).toContain('lg-sheet-refract')
    expect(svg.innerHTML).not.toMatch(/NaN|undefined/)
    expect(svg.innerHTML.match(/<feImage[^>]+width="100%" height="100%"/g)).toHaveLength(5)
    expect(mountLiquidGlassLensFilters()).toBe(true)
    expect(syncLiquidGlassLensFilters(300, 64)).toBe(true)
    expect(canvas).toHaveBeenCalledTimes(5)
    expect(syncLiquidGlassLensFilters(322, 68)).toBe(true)
    expect(canvas).toHaveBeenCalledTimes(9)
    unmountLiquidGlassLensFilters()
    expect(style.removeProperty).toHaveBeenCalledWith('--lg-dock-frost-mask')
    expect(document.getElementById('mini-hbut-liquid-glass-filters')).toBeNull()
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
