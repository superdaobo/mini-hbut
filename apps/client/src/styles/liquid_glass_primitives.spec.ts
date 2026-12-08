import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const readSource = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8')

describe('Liquid Glass standalone primitives contract', () => {
  const primitivesCss = readSource('src/styles/surfaces/liquid-glass-primitives.css')
  const adapterCss = readSource('src/styles/surfaces/liquid-glass.css')
  const darkBaseCss = readSource('src/styles/dark/base-and-core-views.css')
  const surfaceVue = readSource('src/components/LiquidGlassSurface.vue')
  const appVue = readSource('src/App.vue')

  it('keeps liquid-glass-primitives.css free of app-specific business selectors', () => {
    const forbiddenBusinessSelectors = [
      '.bottom-tab-bar',
      '.dashboard-root',
      '.home-search-pill',
      '.home-weather-pill',
      '.modal-pop-card',
      '.home-notice-panel',
      '.weather-detail-panel',
      '.ios26-select-sheet',
      '.option-chip'
    ]
    for (const selector of forbiddenBusinessSelectors) {
      expect(primitivesCss).not.toContain(selector)
    }
  })

  it('defines reusable .lg-* primitives and zero !important in both liquid glass stylesheets', () => {
    expect(primitivesCss).toContain('.lg-lens-bar')
    expect(primitivesCss).toContain('.lg-rim-layer')
    expect(primitivesCss).toContain('.lg-frost-layer')
    expect(primitivesCss).toContain('.lg-pill')
    expect(primitivesCss).toContain('.lg-sheet')
    expect(primitivesCss).toContain('.lg-solid-card')
    expect(primitivesCss).toContain('.lg-force')
    expect(adapterCss).toContain("@import './liquid-glass-primitives.css'")
    expect(primitivesCss).not.toContain('!important')
    expect(adapterCss).not.toContain('!important')
  })

  it('always declares -webkit-backdrop-filter before backdrop-filter inside every rule block', () => {
    const checkOrder = (source: string) => {
      const blocks = source.match(/\{[^{}]*\}/g) || []
      for (const block of blocks) {
        const webkitIdx = block.indexOf('-webkit-backdrop-filter:')
        const stdIdx = block.search(/(^|[\s;])backdrop-filter:/)
        if (webkitIdx !== -1 && stdIdx !== -1) {
          expect(webkitIdx).toBeLessThan(stdIdx)
        }
      }
    }
    checkOrder(primitivesCss)
    checkOrder(adapterCss)
  })

  it('exempts reusable .lg-* primitives from legacy dark mode overrides', () => {
    expect(darkBaseCss).toContain(':not(.lg-lens-bar):not(.lg-pill):not(.lg-sheet)')
    expect(darkBaseCss).toContain('input:not(.home-search-pill):not(.lg-pill)')
  })

  it('provides reusable LiquidGlassSurface component and dogfoods .lg-lens-bar in App.vue', () => {
    expect(surfaceVue).toContain("variant?: 'pill' | 'sheet' | 'lens-bar'")
    expect(surfaceVue).toContain('<span class="lg-rim-layer" aria-hidden="true" />')
    expect(surfaceVue).toContain('<span class="lg-frost-layer" aria-hidden="true" />')
    expect(appVue).toContain('class="bottom-tab-bar glass-card lg-lens-bar"')
    expect(appVue).toContain('class="lg-rim-layer tab-liquid-rim-layer"')
    expect(appVue).toContain('class="lg-frost-layer tab-liquid-frost-layer"')
  })
})
