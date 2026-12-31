import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { parseMarkdownRaw } from '../../utils/markdown.js'
import { buildWavFromPcmChunks, hexToBytes, stripMarkdownForSpeech } from './aiAudio'
import { buildLongTextUploadPayload, prepareAiUploadFiles } from './aiFileAdapter'
import {
  countConversationTurns,
  decodeHtmlEntities,
  groupSessionsByTime,
  parseStreamEvents,
  stripLegacyAiPrefix
} from './chat-model.js'

const makeTestFile = (name: string, content: string | Uint8Array, type = 'text/plain') => {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content
  const file = new File([bytes as unknown as BlobPart], name, { type })
  // jsdom/happy-dom 部分版本 File.prototype.text / arrayBuffer 需确保可用
  if (typeof file.text !== 'function') {
    Object.defineProperty(file, 'text', {
      value: async () => new TextDecoder().decode(bytes)
    })
  }
  if (typeof file.arrayBuffer !== 'function') {
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    })
  }
  return file
}

describe('aiAudio PCM -> WAV 解码', () => {
  it('能正确把 hex PCM 切片封装成 16kHz 16-bit mono WAV 并计算时长', () => {
    // 16000Hz * 2 bytes = 32000 bytes / sec；构造 64000 bytes = 2.0s
    const chunkHex = '0000'.repeat(32000)
    expect(hexToBytes('4142').length).toBe(2)

    const origCreate = URL.createObjectURL
    const captured: Blob[] = []
    URL.createObjectURL = ((blob: Blob) => {
      captured.push(blob)
      return 'blob:test-wav'
    }) as typeof URL.createObjectURL

    try {
      const result = buildWavFromPcmChunks([chunkHex])
      expect(result).not.toBeNull()
      expect(result?.url).toBe('blob:test-wav')
      expect(result?.byteLength).toBe(64000)
      expect(captured[0]?.size).toBe(44 + 64000)
      expect(result?.durationSec).toBeCloseTo(2, 2)
      expect(captured[0]?.type).toBe('audio/wav')
    } finally {
      URL.createObjectURL = origCreate
    }
  })

  it('空数据或非法 hex 返回 null，并能清洗 Markdown 为朗读纯文本', () => {
    expect(buildWavFromPcmChunks([])).toBeNull()
    expect(buildWavFromPcmChunks(['zzzz'])).toBeNull()
    const clean = stripMarkdownForSpeech('### 结论\n\n理想运放满足 **虚短** 与 `虚断`。\n```python\nprint(1)\n```')
    expect(clean).toContain('结论')
    expect(clean).toContain('虚短')
    expect(clean).not.toContain('###')
    expect(clean).not.toContain('print(1)')
  })
})

describe('aiFileAdapter 全能文件适配', () => {
  it('明确拦截图片文件并提示纯文本模型限制', async () => {
    const img = makeTestFile('photo.png', new Uint8Array([137, 80, 78, 71]), 'image/png')
    await expect(prepareAiUploadFiles([img])).rejects.toThrow(/纯文本模型/)
  })

  it('代码文件(.py)自动无感转为 .txt 并保留原展示名', async () => {
    const py = makeTestFile('main.py', 'print("hello hbut")')
    const prepared = await prepareAiUploadFiles([py])
    expect(prepared.converted).toBe(true)
    expect(prepared.displayName).toBe('main.py')
    expect(prepared.uploadName.endsWith('.txt')).toBe(true)
    const decoded = new TextDecoder().decode(
      Uint8Array.from(atob(prepared.fileBase64), (c) => c.charCodeAt(0))
    )
    expect(decoded).toContain('===== 文件：main.py =====')
    expect(decoded).toContain('print("hello hbut")')
  })

  it('多份文本与代码文件自动合并为单份分段 .txt', async () => {
    const f1 = makeTestFile('a.ts', 'export const a = 1')
    const f2 = makeTestFile('b.csv', 'name,score\nAlice,95')
    const prepared = await prepareAiUploadFiles([f1, f2])
    expect(prepared.converted).toBe(true)
    expect(prepared.displayName).toContain('2 个文件')
    const decoded = new TextDecoder().decode(
      Uint8Array.from(atob(prepared.fileBase64), (c) => c.charCodeAt(0))
    )
    expect(decoded).toContain('a.ts')
    expect(decoded).toContain('b.csv')
    expect(decoded).toContain('Alice,95')
  })

  it('能够解压提取 .xlsx 与 .pptx 内的文本内容', async () => {
    const xlsxBytes = zipSync({
      'xl/sharedStrings.xml': strToU8('<sst><si><t>高数成绩</t></si><si><t>98分</t></si></sst>'),
      'xl/worksheets/sheet1.xml': strToU8(
        '<worksheet><sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row></sheetData></worksheet>'
      )
    })
    const xlsxFile = makeTestFile('grades.xlsx', xlsxBytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    const preparedXlsx = await prepareAiUploadFiles([xlsxFile])
    const xlsxText = new TextDecoder().decode(
      Uint8Array.from(atob(preparedXlsx.fileBase64), (c) => c.charCodeAt(0))
    )
    expect(xlsxText).toContain('高数成绩\t98分')

    const pptxBytes = zipSync({
      'ppt/slides/slide1.xml': strToU8('<p:sld><a:t>毕业设计答辩</a:t><a:t>核心架构</a:t></p:sld>')
    })
    const pptxFile = makeTestFile('deck.pptx', pptxBytes, 'application/vnd.openxmlformats-officedocument.presentationml.presentation')
    const preparedPptx = await prepareAiUploadFiles([pptxFile])
    const pptxText = new TextDecoder().decode(
      Uint8Array.from(atob(preparedPptx.fileBase64), (c) => c.charCodeAt(0))
    )
    expect(pptxText).toContain('毕业设计答辩')
    expect(pptxText).toContain('核心架构')
  })

  it('超 3.5 万字长文本打包时附带截断风险提醒', () => {
    const longText = '测'.repeat(36000)
    const payload = buildLongTextUploadPayload(longText)
    expect(payload.converted).toBe(true)
    expect(payload.warning).toContain('3.5 万字')
  })
})

describe('chat-model 新工具函数', () => {
  it('能清洗旧版前缀与 HTML 实体', () => {
    const polluted =
      '请先直接给出完整结论和清晰排版（使用标准 Markdown，数学公式仅使用 $...$ 或 $$...$$，不要使用 \\[ \\] 或 \\( \\)）。\n\n用户问题：&ldquo;图书馆几点关门&rdquo; &amp; 预约规则'
    expect(stripLegacyAiPrefix(polluted)).toBe('“图书馆几点关门” & 预约规则')
    expect(decodeHtmlEntities('a &lt; b &gt; c &quot;d&quot;')).toBe('a < b > c "d"')
  })

  it('按时间分组并正确统计对话轮次', () => {
    const now = new Date()
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const groups = groupSessionsByTime(
      [
        { id: '1', updatedAt: todayStart + 60 * 1000 },
        { id: '2', updatedAt: todayStart - 3600 * 1000 },
        { id: '3', updatedAt: todayStart - 15 * 86400 * 1000 }
      ],
      { today: '今天', yesterday: '昨天', week: '近 7 天', earlier: '更早' }
    )
    expect(groups.map((g: { label: string }) => g.label)).toEqual(['今天', '昨天', '更早'])
    expect(
      countConversationTurns([
        { role: 'assistant', content: 'welcome' },
        { role: 'user', content: 'q1' },
        { role: 'assistant', content: 'a1' },
        { role: 'user', content: 'q2' }
      ])
    ).toBe(2)
  })

  it('支持解析 text_done 与 audio 事件', () => {
    const evs = parseStreamEvents('{"event":"text_done"}\n{"event":"audio","hex":"abcd"}')
    expect(evs).toEqual([
      { event: 'text_done' },
      { event: 'audio', hex: 'abcd' }
    ])
  })

  it('中文紧贴行内公式、括号公式、块公式与 \\(...\\) 均能由 KaTeX 渲染且不误伤代码块', () => {
    const md = [
      '开环增益无穷大（$A_{od} \\to \\infty$），虚短满足$u_+ \\approx u_-$。',
      '复杂度为 $O(\\log n)$（树更矮），行内括号 \\(x^2 + y^2 = r^2\\)。',
      '\\[ \\int_0^1 x\\,dx = \\frac{1}{2} \\]',
      '```bash\necho "$HOME"\n```'
    ].join('\n\n')
    const html = parseMarkdownRaw(md)
    expect(html).toContain('class="katex"')
    expect(html).not.toContain('$A_{od}')
    expect(html).not.toContain('$u_+')
    expect(html).not.toContain('$O(\\log n)$')
    expect(html).not.toContain('\\(x^2')
    expect(html).toContain('$HOME')
  })
})
