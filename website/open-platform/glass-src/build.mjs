// 一键构建 MiniHbutGlass：
// 1) esbuild 把原库 vendor 源码 + 桥接层 + React 19 打包成单文件 IIFE（CSP script-src 'self' 兼容）
// 2) Tailwind CSS v4 只扫描 glass-src 下的源码生成 utilities（不含 preflight），并内联原库 GLASS_CSS

import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const openPlatform = resolve(here, '..')
const outDir = join(openPlatform, 'playground', 'public', 'glass')
const tempCss = join(here, '.utilities.tmp.css')
const require = createRequire(import.meta.url)

mkdirSync(outDir, { recursive: true })

await build({
  entryPoints: [join(here, 'bridge.tsx')],
  bundle: true,
  format: 'iife',
  jsx: 'automatic',
  target: ['es2020'],
  minify: true,
  legalComments: 'inline',
  outfile: join(outDir, 'glass-kit.js'),
  define: {
    'process.env.NODE_ENV': '"production"',
  },
})

const tailwindCli = join(dirname(require.resolve('@tailwindcss/cli/package.json')), 'dist', 'index.mjs')
try {
  execFileSync(
    process.execPath,
    [tailwindCli, '-i', join(here, 'styles.css'), '-o', tempCss, '--minify'],
    { cwd: openPlatform, stdio: 'pipe', timeout: 60_000 },
  )
} catch (err) {
  process.stderr.write(err.stdout?.toString() || '')
  process.stderr.write(err.stderr?.toString() || '')
  throw err
}

// 从原封不动拷贝的 glass-layer.tsx 中提取 GLASS_CSS 模板字面量（其中只有 ${TEMPO_CSS} 一处插值，由 <GlassStyles /> 注入，
// 这里只提取静态部分供首帧 CSS 文件使用，GLASS_CSS 运行时仍由 <GlassStyles /> 原样内联，不重复写第二份逻辑）。
const layerSource = readFileSync(join(here, 'vendor', 'glass-layer.tsx'), 'utf8')
const glMatch = layerSource.match(/export const GLASS_CSS = `([\s\S]*?)`/)
if (!glMatch) throw new Error('未能在 glass-layer.tsx 中找到 GLASS_CSS')
const engineSource = readFileSync(join(here, 'vendor', 'engine.ts'), 'utf8')
const tempoMatch = engineSource.match(/export const TEMPO_CSS = `([\s\S]*?)`/)
const glassCss = glMatch[1].replace('${TEMPO_CSS}', tempoMatch ? tempoMatch[1] : '')

const utilities = readFileSync(tempCss, 'utf8')
rmSync(tempCss, { force: true })

const banner = `/*! liquid-glass kit — https://github.com/bilalgursen/liquid-glass (MIT) | Tailwind CSS v4 utilities (MIT) */\n`
writeFileSync(join(outDir, 'glass-kit.css'), banner + glassCss + '\n' + utilities + '\n')
console.log(`Built ${join(outDir, 'glass-kit.js')} and glass-kit.css`)
