import { homeNoticeHash } from './home_notice_read'
import { inlineNoticePreview, inlineTags } from './notice_inline_preview'
export { inlineNoticePreview } from './notice_inline_preview'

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

const string = (v: unknown) => typeof v === 'string' ? v.trim() : ''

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
