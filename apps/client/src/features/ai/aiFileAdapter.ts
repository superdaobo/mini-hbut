/**
 * 校园助手全能文件适配器：
 * - 服务端原生支持 .pdf / .docx / .txt / .md；
 * - 代码/CSV/JSON 等纯文本文件自动无感转为 .txt 上传；
 * - .xlsx / .pptx 利用内置 fflate 提取文本/表格内容转为 .txt 上传；
 * - 多份文本/代码文件自动合并为带分段标题的单份 .txt 联合分析；
 * - 图片格式明确拦截并友好提示（上游接口不支持视觉识图）。
 */
import { strFromU8, unzipSync } from 'fflate'
import {
  AI_ALLOWED_FILE_EXTENSIONS,
  AI_CONVERTIBLE_TEXT_EXTENSIONS,
  AI_IMAGE_EXTENSIONS,
  AI_MAX_UPLOAD_BYTES,
  AI_MIME_BY_EXT,
  AI_OFFICE_EXTRACT_EXTENSIONS,
  AI_SAFE_MAX_CHARS,
  extractFileExtension,
  readFileAsBase64
} from './chat-model.js'

export interface PreparedAiUpload {
  /** 实际传给后端 OSS 的文件名（必定为服务端白名单后缀之一） */
  uploadName: string
  /** 展示给用户的友好文件名（如原始名或“已合并 3 个文件”） */
  displayName: string
  /** 文件体 Base64 */
  fileBase64: string
  /** MIME 类型 */
  fileMime: string
  /** 是否经过客户端转换或合并 */
  converted: boolean
  /** 若可估算，提取出的正文字符数 */
  charCount?: number
  /** 超出服务端 ~3.5 万字读取上限时的温和提示 */
  warning?: string
  /** 原始文件清单 */
  sourceNames: string[]
}

const textToBase64 = (text: string): string => {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

const decodeXmlEntities = (xml: string): string =>
  xml
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')

const MAX_OFFICE_UNZIP_BYTES = 32 * 1024 * 1024 // 解压白名单 XML 总上限 32MB，防止 Zip Bomb / 媒体资源卡死主线程

const textByteLength = (text: string): number => new TextEncoder().encode(text).length

const unzipFilteredXml = (buf: Uint8Array, allowPath: (name: string) => boolean, label: string) => {
  let unpackedBytes = 0
  try {
    return unzipSync(buf, {
      filter(entry) {
        if (!allowPath(entry.name)) return false
        const size = Number(entry.originalSize || 0)
        unpackedBytes += size
        if (unpackedBytes > MAX_OFFICE_UNZIP_BYTES) {
          throw new Error(`「${label}」内嵌文本过大（超过 32MB 解压限制），请精简后重试`)
        }
        return true
      }
    })
  } catch (err) {
    if (err instanceof Error && err.message.includes('解压限制')) throw err
    throw new Error(`无法解析「${label}」，文件可能已加密或损坏`)
  }
}

/** 从 .xlsx 压缩包中仅提取共享字符串与工作表 XML，跳过样式/图片等无关负载 */
const extractXlsxText = async (file: File): Promise<string> => {
  const buf = new Uint8Array(await file.arrayBuffer())
  const archive = unzipFilteredXml(
    buf,
    (name) => name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/i.test(name),
    file.name
  )
  const sharedStrings: string[] = []
  if (archive['xl/sharedStrings.xml']) {
    const xml = strFromU8(archive['xl/sharedStrings.xml'])
    for (const siMatch of xml.matchAll(/<si[\s>][\s\S]*?<\/si>/g)) {
      const parts = Array.from(siMatch[0].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)).map((m) =>
        decodeXmlEntities(m[1] || '')
      )
      sharedStrings.push(parts.join(''))
    }
  }
  const sheetKeys = Object.keys(archive)
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const sections: string[] = []
  for (let idx = 0; idx < sheetKeys.length; idx += 1) {
    const xml = strFromU8(archive[sheetKeys[idx]])
    const rows: string[] = []
    for (const rowMatch of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = []
      for (const cellMatch of rowMatch[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attrs = cellMatch[1] || ''
        const inner = cellMatch[2] || ''
        const isShared = /\bt=["']s["']/.test(attrs)
        const isInline = /\bt=["']inlineStr["']/.test(attrs)
        let val = ''
        if (isInline) {
          val = Array.from(inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g))
            .map((m) => decodeXmlEntities(m[1] || ''))
            .join('')
        } else {
          const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/)
          if (vMatch) {
            const raw = decodeXmlEntities(vMatch[1] || '')
            val = isShared ? (sharedStrings[Number(raw)] ?? raw) : raw
          }
        }
        cells.push(val.replace(/\s+/g, ' ').trim())
      }
      if (cells.some(Boolean)) rows.push(cells.join('\t'))
    }
    if (rows.length) {
      sections.push(`=== 工作表 ${idx + 1} ===\n${rows.join('\n')}`)
    }
  }
  return sections.join('\n\n').trim()
}

/** 从 .pptx 压缩包中仅按页码提取幻灯片 XML 文本，跳过 ppt/media 音视频图片 */
const extractPptxText = async (file: File): Promise<string> => {
  const buf = new Uint8Array(await file.arrayBuffer())
  const archive = unzipFilteredXml(
    buf,
    (name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name),
    file.name
  )
  const slideKeys = Object.keys(archive)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const slides: string[] = []
  for (let idx = 0; idx < slideKeys.length; idx += 1) {
    const xml = strFromU8(archive[slideKeys[idx]])
    const lines = Array.from(xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g))
      .map((m) => decodeXmlEntities(m[1] || '').trim())
      .filter(Boolean)
    if (lines.length) {
      slides.push(`--- 第 ${idx + 1} 页 ---\n${lines.join('\n')}`)
    }
  }
  return slides.join('\n\n').trim()
}

const readExtractableText = async (file: File, ext: string): Promise<string> => {
  if (ext === 'xlsx') return extractXlsxText(file)
  if (ext === 'pptx') return extractPptxText(file)
  return (await file.text()).trim()
}

const isTextLikeExt = (ext: string) =>
  ext === 'txt' ||
  ext === 'md' ||
  AI_CONVERTIBLE_TEXT_EXTENSIONS.includes(ext) ||
  AI_OFFICE_EXTRACT_EXTENSIONS.includes(ext)

export async function prepareAiUploadFiles(files: File[]): Promise<PreparedAiUpload> {
  if (!files.length) {
    throw new Error('请选择要上传的文件')
  }
  for (const file of files) {
    if (file.size > AI_MAX_UPLOAD_BYTES) {
      throw new Error(`文件「${file.name}」超过 20MB 限制`)
    }
    const ext = extractFileExtension(file.name)
    if (AI_IMAGE_EXTENSIONS.includes(ext)) {
      throw new Error('当前校园助手上游接口为纯文本模型，暂不支持直接看图识图')
    }
    const supported =
      AI_ALLOWED_FILE_EXTENSIONS.includes(ext) ||
      AI_CONVERTIBLE_TEXT_EXTENSIONS.includes(ext) ||
      AI_OFFICE_EXTRACT_EXTENSIONS.includes(ext)
    if (!supported) {
      throw new Error(`暂不支持 .${ext || '未知'} 格式，支持 PDF/Word/Excel/PPT 及常见文本与代码文件`)
    }
  }

  // 单文件且为服务端原生二进制文档（.pdf / .docx）或原生 .txt / .md：直接原样上传
  if (files.length === 1) {
    const file = files[0]
    const ext = extractFileExtension(file.name)
    if (AI_ALLOWED_FILE_EXTENSIONS.includes(ext)) {
      const fileBase64 = await readFileAsBase64(file)
      if (!fileBase64) throw new Error('文件内容为空或读取失败')
      let charCount: number | undefined
      let warning: string | undefined
      if (ext === 'txt' || ext === 'md') {
        const text = await file.text().catch(() => '')
        charCount = text.length
        if (charCount > AI_SAFE_MAX_CHARS) {
          warning = `文件约 ${(charCount / 10000).toFixed(1)} 万字，超出服务端约 3.5 万字读取上限，后半段可能被截断`
        }
      }
      return {
        uploadName: file.name,
        displayName: file.name,
        fileBase64,
        fileMime: file.type || AI_MIME_BY_EXT[ext] || 'application/octet-stream',
        converted: false,
        charCount,
        warning,
        sourceNames: [file.name]
      }
    }
  }

  // 多文件混入 pdf/docx 时：服务端单次仅支持一个二进制文件，明确提示
  const binaryFiles = files.filter((f) => ['pdf', 'docx'].includes(extractFileExtension(f.name)))
  if (binaryFiles.length && files.length > 1) {
    throw new Error('PDF / Word 文档一次仅支持单独上传 1 份；多份代码或文本文件可一起合并分析')
  }

  // 单份代码/CSV/Office 文件，或多份文本/代码/Office 文件：统一转为带标题的 .txt 上传
  const sections: string[] = []
  for (const file of files) {
    const ext = extractFileExtension(file.name)
    if (!isTextLikeExt(ext)) continue
    const content = await readExtractableText(file, ext)
    if (!content) {
      throw new Error(`未能从「${file.name}」中提取到有效文字内容`)
    }
    sections.push(`===== 文件：${file.name} =====\n${content}`)
  }
  const merged = sections.join('\n\n')
  if (!merged.trim()) {
    throw new Error('文件内容为空或读取失败')
  }
  if (textByteLength(merged) > AI_MAX_UPLOAD_BYTES) {
    throw new Error('合并后的总文本体积超过 20MB 上限，请减少文件数量或拆分上传')
  }
  const charCount = merged.length
  const warning =
    charCount > AI_SAFE_MAX_CHARS
      ? `合并内容约 ${(charCount / 10000).toFixed(1)} 万字，超出服务端约 3.5 万字有效读取上限，尾部可能被截断`
      : undefined
  const baseLabel = files.length === 1 ? files[0].name : `${files[0].name} 等 ${files.length} 个文件`
  const safeStem = files[0].name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '_').slice(0, 32) || 'context'
  const uploadName = `${safeStem}_converted_${Date.now()}.txt`
  return {
    uploadName,
    displayName: baseLabel,
    fileBase64: textToBase64(merged),
    fileMime: 'text/plain',
    converted: true,
    charCount,
    warning,
    sourceNames: files.map((f) => f.name)
  }
}

/** 将超长纯文本（8,000~35,000 字）打包为 .txt 附件，提速近一倍且不撑爆云端历史 */
export function buildLongTextUploadPayload(longText: string): PreparedAiUpload {
  const clean = String(longText || '').trim()
  if (textByteLength(clean) > AI_MAX_UPLOAD_BYTES) {
    throw new Error('输入文本体积超过 20MB 上传上限，请分段发送')
  }
  const uploadName = `long_input_${Date.now()}.txt`
  const warning =
    clean.length > AI_SAFE_MAX_CHARS
      ? `当前输入约 ${(clean.length / 10000).toFixed(1)} 万字，超出服务端约 3.5 万字读取上限，尾部可能被截断`
      : undefined
  return {
    uploadName,
    displayName: `长文本附件 (${clean.length.toLocaleString()} 字)`,
    fileBase64: textToBase64(clean),
    fileMime: 'text/plain',
    converted: true,
    charCount: clean.length,
    warning,
    sourceNames: [uploadName]
  }
}
