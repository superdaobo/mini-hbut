/**
 * 行内公告富文本预览：供列表摘要与公告详情标题共用。
 * 独立成轻量模块，避免全屏详情弹窗反向引入整个通知列表模型。
 */
export const inlineTags = ['strong', 'b', 'em', 'i', 'code', 'br', 'u', 's']
const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/gi, (_, name: string) => entities[name.toLowerCase()])
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const blockTags = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'pre', 'blockquote', 'hr', 'table', 'tr', 'td', 'section'])
// 单次从左到右扫描，避免多轮替换把相邻片段拼成新的危险标签（CodeQL incomplete sanitization）。
const previewTokenRe = /<!--[^]*?(?:-->|$)|<(script|style|svg|math|iframe|template|noscript)\b[^>]*>[^]*?<\/\1\s*>|`([^`\n]+)`|<code\b[^>]*>([^<]*)<\/code\s*>|!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)|<(\/?)([a-z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi

/** 不引入全文 Markdown/KaTeX。标签只由本函数生成，远端属性和链接目标从不进入摘要。 */
export function inlineNoticePreview(source: string) {
  const tokens: string[] = []
  const keep = (html: string) => '\u0000' + (tokens.push(html) - 1) + '\u0000'
  const sourceText = source.slice(0, 8192).replace(/\u0000/g, '')
    .replace(/^\s*(?:`{3,}|~{3,})[^\n]*$/gm, ' ')
    .replace(previewTokenRe, (match, _rawBlock, code, htmlCode, linkText, slash, tag) => {
      if (_rawBlock !== undefined || match.startsWith('<!--')) return ' '
      if (code !== undefined) return keep('<code>' + escape(code) + '</code>')
      if (htmlCode !== undefined) return keep('<code>' + escape(decode(htmlCode)) + '</code>')
      if (linkText !== undefined) return linkText
      const name = String(tag).toLowerCase()
      if (!inlineTags.includes(name)) return blockTags.has(name) ? ' ' : ''
      return keep(name === 'br' ? '<br>' : '<' + slash + name + '>')
    })
    .replace(/^[ \t]*(?:(?:>[ \t]*|#{1,6}(?:[ \t]+|$)|(?:[-+*]|\d+[.)])[ \t]+))+/gm, '')
  const html = escape(decode(sourceText))
    .replace(/\*\*\*([^\n]+?)\*\*\*|___([^\n]+?)___/g, (_, a, b) => '<strong><em>' + (a ?? b) + '</em></strong>')
    .replace(/\*\*([^\n]+?)\*\*|__([^\n]+?)__/g, (_, a, b) => '<strong>' + (a ?? b) + '</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    .replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+)~~/g, '<s>$1</s>')
    .replace(/\*\*|__/g, '') // Inline code is still a protected token here.
    .replace(/\s+/g, ' ').trim()
    .replace(/\u0000(\d+)\u0000/g, (_, i) => tokens[Number(i)])
  const plain = decode(html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
  return { plain, html }
}
