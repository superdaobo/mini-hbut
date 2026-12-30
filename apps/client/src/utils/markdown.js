import { marked } from 'marked'
import DOMPurify from 'dompurify'
import markedKatex from 'marked-katex-extension'
import 'katex/dist/katex.min.css'

marked.setOptions({
  gfm: true,
  breaks: true
})

let markdownRuntimeReady = false

const enableKatexMarkdown = () => {
  if (markdownRuntimeReady) return true
  marked.use(
    markedKatex({
      throwOnError: false,
      output: 'html',
      nonStandard: true,
      strict: false
    })
  )
  markdownRuntimeReady = true
  return true
}

/**
 * Keep the legacy async API for callers while using a bundled, offline runtime.
 * No remote script, blob URL, inline style element, or dynamic code evaluation
 * is required, so this path remains compatible with the desktop strict CSP.
 */
export const initMarkdownRuntime = async (_timeoutMs = 8000) => enableKatexMarkdown()

// Register once when the markdown chunk is loaded so synchronous render calls
// continue to support formulas without waiting for a CDN bootstrap.
enableKatexMarkdown()

/**
 * 预处理非代码块区域内的 LaTeX 定界符：
 * - 将 `\[...\]` 转为块级 `$$\n...\n$$`，将 `\(...\)` 转为 `$...$`；
 * - 保护围栏代码块与行内反引号代码不被误改写。
 */
const normalizeLatexDelimiters = (source = '') => {
  const input = String(source || '')
  if (!input.includes('\\(') && !input.includes('\\[')) return input
  const segments = input.split(/(```[\s\S]*?```|`[^`\n]+`)/g)
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg
      return seg
        .replace(/\\\[([\s\S]*?)\\\]/g, (_m, expr) => `\n$$\n${String(expr || '').trim()}\n$$\n`)
        .replace(/\\\((.+?)\\\)/g, (_m, expr) => `$${String(expr || '').trim()}$`)
    })
    .join('')
}

const KATEX_PURIFY_CONFIG = {
  ADD_TAGS: ['svg', 'path', 'line', 'rect'],
  ADD_ATTR: ['style', 'aria-hidden', 'viewBox', 'preserveAspectRatio', 'd', 'width', 'height', 'xmlns']
}

export function parseMarkdownRaw(content = '') {
  return marked.parse(normalizeLatexDelimiters(content || ''))
}

export function renderMarkdown(content = '') {
  return DOMPurify.sanitize(marked.parse(normalizeLatexDelimiters(content || '')), KATEX_PURIFY_CONFIG)
}

export function stripMarkdown(content = '') {
  if (!content) return ''
  return content
    .replace(/`{1,3}[^`]*`{1,3}/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~\-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
