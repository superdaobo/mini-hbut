import { homeNoticeHash } from './home_notice_read'

export type HomeNoticeKind = 'confirm' | 'pinned' | 'list' | 'ticker'

export interface HomeNoticeEntry {
  key: string
  kind: HomeNoticeKind
  kindLabel: string
  title: string
  summary: string
  /** 生成的行内标记；展示层用 DOMPurify 二次清洗后才交给 v-html。 */
  summaryHtml: string
  updatedAt: string
  raw: Record<string, unknown>
}

export type HomeAnnouncementGroups = Partial<Record<HomeNoticeKind, unknown[]>>

const groups: ReadonlyArray<{ kind: HomeNoticeKind; label: string }> = [
  { kind: 'confirm', label: '重要' },
  { kind: 'pinned', label: '置顶' },
  { kind: 'list', label: '公告' },
  { kind: 'ticker', label: '动态' }
]

const inlineTags = ['strong', 'b', 'em', 'i', 'code', 'br', 'u', 's']
const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/gi, (_, name: string) => entities[name.toLowerCase()])
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const string = (v: unknown) => typeof v === 'string' ? v.trim() : ''

/** 不引入全文 Markdown/KaTeX。标签只由本函数生成，远端属性和链接目标从不进入摘要。 */
export function inlineNoticePreview(source: string) {
  const tokens: string[] = []
  const keep = (html: string) => '\u0000' + (tokens.push(html) - 1) + '\u0000'
  const sourceText = source.slice(0, 8192).replace(/\u0000/g, '')
    .replace(/<!--[^]*?(?:-->|$)/g, ' ')
    .replace(/<(script|style|svg|math|iframe|template|noscript)\b[^>]*>[^]*?<\/\1\s*>/gi, ' ')
    .replace(/^\s*(?:`{3,}|~{3,})[^\n]*$/gm, ' ')
    .replace(/`([^`\n]+)`/g, (_, code: string) => keep('<code>' + escape(code) + '</code>'))
    .replace(/<code\b[^>]*>([^<]*)<\/code\s*>/gi, (_, code: string) => keep('<code>' + escape(decode(code)) + '</code>'))
    .replace(/!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, '$1')
    .replace(/<(\/?)([a-z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (_, slash: string, tag: string) => {
      const name = tag.toLowerCase()
      if (!inlineTags.includes(name)) return /^(?:p|div|h[1-6]|ul|ol|li|pre|blockquote|hr|table|tr|td|section)$/.test(name) ? ' ' : ''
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

/** Vite 把 DOMPurify 与全文 Markdown 放在同一块，必须在实际打开面板后才加载。 */
export async function loadNoticePreviewSanitizer() {
  const { default: purify } = await import('dompurify')
  if (!purify.isSupported) throw new Error('Notice preview sanitizer unavailable')
  return (html: string) => {
    try {
      return purify.sanitize(html, {
        ALLOWED_TAGS: inlineTags, ALLOWED_ATTR: [], ALLOW_ARIA_ATTR: false, ALLOW_DATA_ATTR: false
      })
    } catch { return '' } // 受限 WebView 可退回纯文本，不能退回未消毒的 HTML。
  }
}

function noticePreview(raw: Record<string, unknown>) {
  let source = string(raw.summary) || string(raw.content) || string(raw.body)
  let title = inlineNoticePreview(string(raw.title) || string(raw.name)).plain
  // 配置常把标题再写在正文第一行（或首个 HTML 块）；无显式标题时，短首行本身可作标题。
  const firstLine = /^(?:[^\n]*?(?:<\/(?:h[1-6]|p|div)>|<br\s*\/?>)|[^\n]+)/i.exec(source)?.[0]
  if (firstLine) {
    const heading = inlineNoticePreview(firstLine).plain
    if (!title && heading.length <= 40) title = heading
    if (title && heading === title) source = source.slice(firstLine.length).trim()
  }
  const preview = inlineNoticePreview(source)
  return { title: title || Array.from(preview.plain).slice(0, 40).join(''), summary: preview.plain, summaryHtml: preview.html }
}

export function buildHomeNoticeEntries(input: HomeAnnouncementGroups): HomeNoticeEntry[] {
  const seen = new Set<string>()
  const items: HomeNoticeEntry[] = []
  for (const group of groups) {
    const list = Array.isArray(input[group.kind]) ? input[group.kind]! : []
    const inGroup: Array<HomeNoticeEntry & { order: number }> = []
    for (let index = 0; index < list.length; index += 1) {
      const raw = list[index]
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      const notice = raw as Record<string, unknown>
      const preview = noticePreview(notice)
      if (!preview.title) continue
      const explicitId = String(notice.id ?? notice.key ?? '').trim()
      const key = explicitId ? `id:${explicitId}` : `text:${homeNoticeHash(preview.title + '\u0000' + preview.summary)}`
      if (seen.has(key)) continue
      seen.add(key)
      inGroup.push({
        key, kind: group.kind, kindLabel: group.label, ...preview,
        updatedAt: String(notice.updated_at || notice.updatedAt || notice.date || '').trim(),
        raw: notice, order: index
      })
    }
    inGroup.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0) || a.order - b.order)
    items.push(...inGroup.map(({ order: _order, ...item }) => item))
  }
  return items
}
