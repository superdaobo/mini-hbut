import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const CLIENT_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const CSS_COMMENT_OR_IMPORT_RE =
  /\/\*[\s\S]*?\*\/|^[ \t]*@import\s+(?:url\()?\s*['"]([^'"]+)['"]\s*\)?\s*;\s*$/gm

/**
 * 按声明顺序递归展开本地相对 `@import`，跳过注释块中的 `@import`，
 * 默认以 `apps/client` 真实目录为基准避免受 `process.cwd()` 影响（#1452）。
 */
export const readBundledCss = (
  filePath: string,
  baseDir: string = CLIENT_ROOT,
  seen: Set<string> = new Set()
): string => {
  const absolute = resolve(baseDir, filePath)
  if (seen.has(absolute)) return ''
  seen.add(absolute)
  const content = readFileSync(absolute, 'utf8')
  const currentDir = dirname(absolute)
  return content.replace(CSS_COMMENT_OR_IMPORT_RE, (fullMatch, specifier?: string) => {
    if (!specifier || !specifier.startsWith('.')) return fullMatch
    return readBundledCss(specifier, currentDir, seen)
  })
}

export const readDarkModeCss = (): string => readBundledCss('src/styles/dark-mode.css')
