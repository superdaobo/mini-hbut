import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const CSS_IMPORT_RE = /^\s*@import\s+(?:url\()?\s*['"]([^'"]+)['"]\s*\)?\s*;\s*$/gm

/**
 * 按声明顺序递归展开本地相对 `@import`，供静态 CSS 契约单测读取拆分后的模块化样式（#1452）。
 */
export const readBundledCss = (
  filePath: string,
  baseDir: string = process.cwd(),
  seen: Set<string> = new Set()
): string => {
  const absolute = resolve(baseDir, filePath)
  if (seen.has(absolute)) return ''
  seen.add(absolute)
  const content = readFileSync(absolute, 'utf8')
  const currentDir = dirname(absolute)
  return content.replace(CSS_IMPORT_RE, (fullMatch, specifier: string) => {
    if (!specifier.startsWith('.')) return fullMatch
    return readBundledCss(specifier, currentDir, seen)
  })
}

export const readDarkModeCss = (): string => readBundledCss('src/styles/dark-mode.css')
