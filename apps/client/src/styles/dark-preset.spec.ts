import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import postcss, { type Plugin } from 'postcss'
import { describe, expect, it } from 'vitest'

const file = pathToFileURL(resolve('scripts/lib/dark-preset.mjs')).href
const css = async (input: string, from = 'src/styles/dark/home.css') => {
  const plugin: Plugin = (await import(/* @vite-ignore */ file)).default
  const { css } = await postcss([plugin]).process(input, { from: resolve(from) })
  return css
}

describe('dark preset compatibility', () => {
  it('extends root dark styles without increasing specificity or splitting nested selectors', async () => {
    const output = await css('html.dark, html.dark[data-ui-liquid="on"] :is(.a,.b), .day { color: red }')
    const alias = 'html:is(.dark,[data-theme=graphite_night])'
    expect(output).toBe(`${alias}, ${alias}[data-ui-liquid="on"] :is(.a,.b), .day { color: red }`)
    expect(await css(output)).toBe(output)
  })

  it('leaves existing paired rules, lookalike classes and scoped descendants alone', async () => {
    const input = 'html.dark .x, html[data-theme="graphite_night"] .x, html.dark-mode, .x .dark { color: blue }'
    expect(await css(input)).toBe(input)
  })

  it('does not transform third-party stylesheets or strings inside declarations', async () => {
    const external = 'html.dark .a { color: red }'
    expect(await css(external, 'node_modules/example/widget.css')).toBe(external)
    const label = '.title::before { content: "html.dark" }'
    expect(await css(label)).toBe(label)
  })
})
