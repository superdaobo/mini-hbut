import { describe, expect, it } from 'vitest'
import { buildHomeNoticeEntries, inlineNoticePreview, loadNoticePreviewSanitizer } from './home_notice_center'

describe('home notice center aggregation (#1089)', () => {
  it('aggregates all remote categories with priority and unique ids', () => {
    const entries = buildHomeNoticeEntries({
      ticker: [{ id: 'shared', title: '重复动态' }, { id: 'ticker', title: '滚动' }],
      pinned: [{ id: 'pinned', title: '置顶' }],
      list: [{ id: 'normal', title: '普通' }],
      confirm: [{ id: 'shared', title: '重要', require_confirm: true }]
    })
    expect(entries.map(({ title }) => title)).toEqual(['重要', '置顶', '普通', '滚动'])
    expect(entries.map(({ kind }) => kind)).toEqual(['confirm', 'pinned', 'list', 'ticker'])
    expect(entries[0].raw.require_confirm).toBe(true)
  })

  it('sorts newest first inside a kind and leaves invalid entries out', () => {
    const entries = buildHomeNoticeEntries({
      list: [
        { title: '旧公告', updated_at: '2026-01-01' },
        null,
        { id: 'new', title: '新公告', updated_at: '2026-10-20', summary: '更新说明' },
        {}
      ]
    })
    expect(entries.map((entry) => entry.title)).toEqual(['新公告', '旧公告'])
  })

  it('renders fallback textual summaries safely and handles empty groups', () => {
    expect(buildHomeNoticeEntries({})).toEqual([])
    const entries = buildHomeNoticeEntries({
      list: [{ content: '<p>课程更新</p><script>alert(1)</script>' }]
    })
    expect(entries).toHaveLength(1)
    expect(entries[0].summary).not.toContain('<script>')
    expect(entries[0].title).toContain('课程更新')
  })
})

describe('消息卡片的行内预览', () => {
  it('标题纯文本、摘要保留强调/代码/链接文字，不影响单词里的连字符和下划线', () => {
    const [entry] = buildHomeNoticeEntries({ list: [{
      title: '# **版本**', summary: '**发布** __今天__ *来看* `mini-hbut` [说明](https://example.invalid/path) mini_hbut'
    }] })
    expect(entry.title).toBe('版本')
    expect(entry.summary).toBe('发布 今天 来看 mini-hbut 说明 mini_hbut')
    expect(entry.summaryHtml).toBe('<strong>发布</strong> <strong>今天</strong> <em>来看</em> <code>mini-hbut</code> 说明 mini_hbut')
  })

  it('空白摘要使用正文，去掉重复标题并压平引用、标题和列表', () => {
    const [entry] = buildHomeNoticeEntries({ list: [{
      title: '系统维护', summary: '   ', content: '# **系统维护**\n\n> - **周六** 更新\n1. mini-hbut\n2. 结束'
    }] })
    expect(entry.summaryHtml).toBe('<strong>周六</strong> 更新 mini-hbut 结束')
    const [html] = buildHomeNoticeEntries({ list: [{ title: '维护', body: '<h2>维护</h2><p>甲</p><ul><li>乙</li><li>丙</li></ul>' }] })
    expect(html.summary).toBe('甲 乙 丙')
    expect(html.summaryHtml).toBe('甲 乙 丙')
    expect(buildHomeNoticeEntries({ list: [{ title: '**仅标题**', content: '# 仅标题' }] })[0].summary).toBe('')
    expect(buildHomeNoticeEntries({ list: [{ content: '# ***标题***\n**说明 *有强调* 部分**' }] })[0]).toMatchObject({
      title: '标题', summary: '说明 有强调 部分', summaryHtml: '<strong>说明 <em>有强调</em> 部分</strong>'
    })
  })

  it('没有可用 DOM 时不提供可注入的 HTML 消毒器', async () => {
    await expect(loadNoticePreviewSanitizer()).rejects.toThrow('Notice preview sanitizer unavailable')
  })

  it('生成标记不携带属性、外链或不可见内容，允许安全行内标签', () => {
    const preview = inlineNoticePreview('<p><b class="old">一</b> <u>二</u><br><s>三</s></p><a href="https://example.invalid">地址</a><img alt="x"><script>ignored</script><style>ignored</style>')
    expect(preview.html).toBe('<b>一</b> <u>二</u><br><s>三</s> 地址')
    expect(preview.plain).toBe('一 二 三 地址')
    expect(inlineNoticePreview('`<b>示例</b>` &amp; &lt;i&gt;').html).toBe('<code>&lt;b&gt;示例&lt;/b&gt;</code> &amp; &lt;i&gt;')
    expect(inlineNoticePreview('[查看](https://example.invalid/a(b))').html).toBe('查看')
  })
})

it('保留未闭合标签后的说明，丢弃孤立强调标记但保留代码中的标记', () => {
  expect(inlineNoticePreview('修复前使用了 <script> 标签导致报错').plain).toBe('修复前使用了 标签导致报错')
  expect(inlineNoticePreview('**未闭合 `a__b **`').html).toBe('未闭合 <code>a__b **</code>')
  expect(inlineNoticePreview('<code>a__b **</code>').html).toBe('<code>a__b **</code>')
  expect(inlineNoticePreview('__未闭合').plain).toBe('未闭合')
  expect(inlineNoticePreview('`<script>`').html).toBe('<code>&lt;script&gt;</code>')
  expect(inlineNoticePreview('`<script>`').plain).toBe('<script>')
  expect(inlineNoticePreview('<scr<script>ipt>')).toEqual({ plain: 'ipt&gt;', html: 'ipt&gt;' })
})
