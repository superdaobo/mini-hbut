/** AI 对话的模型、消息、附件与流事件纯逻辑。 */

import { isTauriRuntime } from '../../platform/native'
import { renderMarkdown } from '../../utils/markdown.js'



export const DEFAULT_WELCOME = '您好，我是湖工小实，很高兴与你相遇，请问有什么可以帮您?'
export const AI_BRIDGE_CANDIDATES = ['http://127.0.0.1:4399', 'http://localhost:4399']
export const AI_BRIDGE_PATHS = {
  health: '/health',
  init: '/ai_init',
  upload: '/ai_upload',
  chat: '/ai_chat',
  stream: '/ai_chat_stream',
  sessionNew: '/ai_chat_session/new',
  sessionHistory: '/ai_chat_session/history',
  sessionMessages: '/ai_chat_session/messages',
  sessionRename: '/ai_chat_session/rename',
  sessionDelete: '/ai_chat_session/delete'
}
export const AI_POST_TIMEOUT_MS = 120000
export const AI_PROBE_TIMEOUT_MS = 3200
export const AI_RETRY_DELAYS_MS = [0, 220, 520]
export const hasTauriRuntime = isTauriRuntime()
export const AI_ALLOWED_FILE_EXTENSIONS = ['docx', 'pdf', 'txt', 'md']
export const AI_CONVERTIBLE_TEXT_EXTENSIONS = [
  'csv', 'json', 'py', 'js', 'ts', 'jsx', 'tsx', 'vue', 'java', 'c', 'cpp', 'cc', 'h', 'hpp',
  'rs', 'go', 'rb', 'php', 'sh', 'bash', 'ps1', 'css', 'scss', 'less', 'html', 'htm', 'xml',
  'yaml', 'yml', 'toml', 'ini', 'conf', 'sql', 'log', 'tex'
]
export const AI_OFFICE_EXTRACT_EXTENSIONS = ['xlsx', 'pptx']
export const AI_IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif']
export const AI_UPLOAD_ACCEPT = [
  ...AI_ALLOWED_FILE_EXTENSIONS,
  ...AI_OFFICE_EXTRACT_EXTENSIONS,
  ...AI_CONVERTIBLE_TEXT_EXTENSIONS
].map((ext) => `.${ext}`).join(',')
export const AI_MAX_UPLOAD_BYTES = 20 * 1024 * 1024
export const AI_AUTO_FILE_THRESHOLD = 8000
export const AI_SAFE_MAX_CHARS = 35000
export const AI_CONTEXT_WINDOW_TURNS = 5
export const AI_MIME_BY_EXT = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown'
}

// Keep demo replies offline. Never reinterpret a user's text as assistant Markdown.
export const buildTestAccountAiReply = (t) => t('ai.demo.localReply')

export const defaultModelOptions = [
  { label: 'Qwen-Max', value: 'qwen-max', description: '综合能力最强，适合复杂问答与长文总结', badge: '推荐' },
  { label: 'Qwen-Plus', value: 'qwen-plus', description: '响应轻快，日常问答与写作均衡', badge: '均衡' },
  { label: 'DeepSeek-R1', value: 'ep-20250207092149-pvc95', description: '原生深度思考链，擅长数学、代码与逻辑推理', badge: '思考' },
  { label: 'Doubao1.5-Pro', value: 'ep-20250219175323-5mvmg', description: '表达自然流畅，适合润色与头脑风暴', badge: '流畅' }
]
export const MODEL_ID_DEEPSEEK = 'ep-20250207092149-pvc95'
export const MODEL_ID_DOUBAO = 'ep-20250219175323-5mvmg'
// 实测上游严格校验 4 个白名单模型 ID；传入非白名单别名会触发 safety_reject 拒答，因此仅保留有效 ID。
export const MODEL_ALIAS_MAP = {
  'qwen-max': ['qwen-max'],
  'qwen-plus': ['qwen-plus'],
  'deepseek-r1': [MODEL_ID_DEEPSEEK],
  'doubao-1.5-pro': [MODEL_ID_DOUBAO],
  [MODEL_ID_DEEPSEEK]: [MODEL_ID_DEEPSEEK],
  [MODEL_ID_DOUBAO]: [MODEL_ID_DOUBAO]
}
export const MODEL_DISPLAY_MAP = {
  'qwen-plus': 'Qwen-Plus',
  'qwen-max': 'Qwen-Max',
  [MODEL_ID_DEEPSEEK]: 'DeepSeek-R1',
  'deepseek-r1': 'DeepSeek-R1',
  [MODEL_ID_DOUBAO]: 'Doubao1.5-Pro',
  'doubao-1.5-pro': 'Doubao1.5-Pro'
}
export const MODEL_DESC_MAP = {
  'qwen-max': '综合能力最强，适合复杂问答与长文总结',
  'qwen-plus': '响应轻快，日常问答与写作均衡',
  [MODEL_ID_DEEPSEEK]: '原生深度思考链，擅长数学、代码与逻辑推理',
  'deepseek-r1': '原生深度思考链，擅长数学、代码与逻辑推理',
  [MODEL_ID_DOUBAO]: '表达自然流畅，适合润色与头脑风暴',
  'doubao-1.5-pro': '表达自然流畅，适合润色与头脑风暴'
}

export const normalizeModelValue = (value) => String(value || '').trim().toLowerCase()
export const normalizeModelToken = (value) => normalizeModelValue(value).replace(/[^a-z0-9]+/g, '')

export const detectModelFamily = (value, label = '') => {
  const full = `${normalizeModelValue(value)} ${normalizeModelValue(label)}`
  const token = normalizeModelToken(`${value || ''}${label || ''}`)
  if (full.includes('deepseek') || token.includes('deepseek') || full.includes(MODEL_ID_DEEPSEEK.toLowerCase())) {
    return 'deepseek'
  }
  if (full.includes('doubao') || full.includes('豆包') || token.includes('doubao') || full.includes(MODEL_ID_DOUBAO.toLowerCase())) {
    return 'doubao'
  }
  if (full.includes('qwen') || token.includes('qwen')) {
    if (full.includes('max') || token.includes('max')) return 'qwen-max'
    if (full.includes('plus') || token.includes('plus')) return 'qwen-plus'
  }
  return ''
}

export const isDeepSeekModel = (value) => {
  return detectModelFamily(value) === 'deepseek'
}

export const modelDisplayName = (value) => {
  const normalized = normalizeModelValue(value)
  return MODEL_DISPLAY_MAP[normalized] || String(value || '').trim() || '未知模型'
}
export const detectRenderMode = (role, content = '') => {
  if (role !== 'assistant') return 'plain'
  const text = String(content || '').trim()
  if (!text) return 'plain'
  return 'markdown'
}

let localChatIdFallbackSeq = 0

const makeLocalChatId = (prefix) => {
  const cryptoObj = globalThis?.crypto
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = cryptoObj.getRandomValues(new Uint8Array(16))
    const suffix = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    return `${prefix}_${Date.now()}_${suffix}`
  }
  // 极端受限运行时降级：无 Web Crypto 时使用单调序列与高精度时钟拼装唯一 ID，避免抛错白屏
  localChatIdFallbackSeq += 1
  const hiRes =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? Math.floor(performance.now() * 1000).toString(16)
      : '0'
  return `${prefix}_${Date.now()}_${localChatIdFallbackSeq.toString(16).padStart(4, '0')}${hiRes}`
}

const LEGACY_PREFIX_HEADS = [
  '你是通用校园助手。请直接给出最终答案。',
  '请先直接给出完整结论和清晰排版'
]
const LEGACY_QUESTION_MARKER = '用户问题：'

export const decodeHtmlEntities = (value = '') => {
  const text = String(value || '')
  if (!text.includes('&')) return text
  return text
    .replace(/&ldquo;/g, '“')
    .replace(/&rdquo;/g, '”')
    .replace(/&lsquo;/g, '‘')
    .replace(/&rsquo;/g, '’')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;|&#x27;/gi, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&amp;/g, '&')
}

export const stripLegacyAiPrefix = (value = '') => {
  const text = decodeHtmlEntities(String(value || ''))
  const trimmed = text.trim()
  if (!LEGACY_PREFIX_HEADS.some((head) => trimmed.startsWith(head))) return text
  const idx = trimmed.indexOf(LEGACY_QUESTION_MARKER)
  if (idx >= 0) {
    const tail = trimmed.slice(idx + LEGACY_QUESTION_MARKER.length).trim()
    if (tail) return tail
  }
  return ''
}

export const normalizeMessage = (msg = {}) => {
  const role = msg?.role === 'user' ? 'user' : 'assistant'
  const rawContent = role === 'user'
    ? stripLegacyAiPrefix(String(msg?.content || ''))
    : decodeHtmlEntities(String(msg?.content || ''))
  const content = sanitizeStreamText(rawContent)
  const modelUsed = String(msg?.modelUsed || '')
  const runtimeStreaming = Boolean(msg?.runtimeStreaming)
  return {
    ...msg,
    id: msg?.id || makeLocalChatId('msg'),
    role,
    content,
    thinking: sanitizeStreamText(String(msg?.thinking || '')),
    showThinking: Boolean(msg?.showThinking),
    thinkingDurationMs: Number(msg?.thinkingDurationMs || 0),
    elapsedMs: Number(msg?.elapsedMs || 0),
    runtimeStreaming,
    isStreaming: runtimeStreaming && Boolean(msg?.isStreaming),
    progress: runtimeStreaming ? String(msg?.progress || '') : '',
    modelUsed,
    networkMode: msg?.networkMode === 'web' ? 'web' : 'direct',
    audioUrl: typeof msg?.audioUrl === 'string' && msg.audioUrl.startsWith('blob:') ? msg.audioUrl : '',
    audioDurationSec: Number(msg?.audioDurationSec || 0),
    audioCollecting: Boolean(msg?.audioCollecting),
    thinkStreamMode: Boolean(msg?.thinkStreamMode),
    streamCarry: String(msg?.streamCarry || ''),
    createdAt: Number(msg?.createdAt || Date.now()),
    renderMode: msg?.renderMode || detectRenderMode(role, content)
  }
}

export const makeMessage = (role, content = '', extra = {}) => normalizeMessage({
  role,
  content,
  thinking: '',
  showThinking: false,
  isStreaming: false,
  progress: '',
  createdAt: Date.now(),
  renderMode: detectRenderMode(role, content),
  ...extra
})

export const makeSession = ({
  id,
  remoteSessionId = '',
  title = '新对话',
  preview = '',
  updatedAt = Date.now(),
  messages: seedMessages,
  loaded = false
} = {}) => ({
  id: id || makeLocalChatId('local'),
  remoteSessionId,
  title,
  preview,
  updatedAt,
  loaded,
  messages: Array.isArray(seedMessages) && seedMessages.length
    ? seedMessages.map((item) => normalizeMessage(item))
    : [makeMessage('assistant', DEFAULT_WELCOME)]
})

export const formatSessionTime = (ts) => {
  const date = new Date(ts || Date.now())
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }
  const sameYear = date.getFullYear() === now.getFullYear()
  if (sameYear) {
    return `${date.getMonth() + 1}/${date.getDate()}`
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
}

export const groupSessionsByTime = (sessions = [], labels = {}) => {
  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const yesterdayStart = todayStart - 86400000
  const weekStart = todayStart - 7 * 86400000
  const buckets = [
    { key: 'today', label: labels.today || '今天', items: [] },
    { key: 'yesterday', label: labels.yesterday || '昨天', items: [] },
    { key: 'week', label: labels.week || '近 7 天', items: [] },
    { key: 'earlier', label: labels.earlier || '更早', items: [] }
  ]
  for (const session of sessions) {
    const ts = Number(session?.updatedAt || 0)
    if (ts >= todayStart) buckets[0].items.push(session)
    else if (ts >= yesterdayStart) buckets[1].items.push(session)
    else if (ts >= weekStart) buckets[2].items.push(session)
    else buckets[3].items.push(session)
  }
  return buckets.filter((bucket) => bucket.items.length > 0)
}

export const countConversationTurns = (messages = []) => {
  if (!Array.isArray(messages)) return 0
  return messages.filter((item) => item?.role === 'user' && String(item?.content || '').trim()).length
}

export const parseAiResponseText = (value) => {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'object') {
    return value.content || value.text || value.answer || ''
  }
  return String(value)
}

export const extractFileExtension = (fileName = '') => {
  const normalized = String(fileName || '').trim().toLowerCase()
  if (!normalized) return ''
  const idx = normalized.lastIndexOf('.')
  if (idx < 0 || idx === normalized.length - 1) return ''
  return normalized.slice(idx + 1)
}

export const readFileAsBase64 = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const raw = String(reader.result || '')
      const commaIndex = raw.indexOf(',')
      resolve(commaIndex >= 0 ? raw.slice(commaIndex + 1) : raw)
    }
    reader.onerror = () => reject(reader.error || new Error('读取文件失败'))
    reader.readAsDataURL(file)
  })

export const NOISE_MESSAGES = ['操作成功', '请求完成', 'success']
export const isLikelyHexNoise = (value) => {
  const compact = String(value || '').replace(/\s+/g, '')
  if (compact.length < 128) return false
  const hexChars = compact.replace(/[^0-9a-f]/gi, '').length
  return hexChars / compact.length > 0.97
}

export const stripHexNoiseRuns = (value) => {
  const text = String(value || '')
  if (!text) return ''
  return text.replace(/[0-9a-fA-F]{80,}/g, (run) => (isLikelyHexNoise(run) ? '' : run))
}

export const isNoiseMessage = (value) => {
  const text = String(value || '').trim().toLowerCase()
  if (!text) return true
  if (NOISE_MESSAGES.includes(text)) return true
  if (isLikelyHexNoise(text)) return true
  return text.startsWith('正在读取文件') || text.startsWith('正在阅读文件')
}

export const isAiUnauthorizedText = (value) => {
  const text = String(value || '').trim().toLowerCase()
  if (!text) return false
  return /^(?:http\s+401(?:\s+unauthorized)?|401\s*[:：-]?\s*unauthorized)[.!。]?$/.test(text) ||
    /^(?:unauthorized|请求未授权)(?:[，,：:]\s*请重新登录)?[.!。]?$/.test(text)
}

export const stripCitationMarkers = (value) => {
  const text = String(value || '')
  // 若回复只有 `!!2!!` 这类内容，视为用户显式要求输出，保留原样。
  if (/^\s*!![\s\u00A0]*\d+[\s\u00A0]*!!\s*$/.test(text)) return text
  return text.replace(/!![\s\u00A0]*\d+[\s\u00A0]*!!/g, '')
}

export const sanitizeStreamText = (value) => {
  const stripped = stripHexNoiseRuns(String(value || ''))
  const noCitation = stripCitationMarkers(stripped)
  return noCitation.replace(/\u0000/g, '')
}

export const normalizeMathText = (text) => {
  if (!text || typeof text !== 'string') return ''
  return text
    .replace(/\$\s+([^$\n]+?)\s+\$/g, (_m, inner) => `$${String(inner).trim()}$`)
    .replace(/\\\s+frac/g, '\\frac')
    .replace(/\\\s+sum/g, '\\sum')
}

export const compactDisplayText = (text) => {
  return sanitizeStreamText(String(text || ''))
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s+$/g, '')
    .trimStart()
}

export const normalizeStreamIncrement = (currentText, incomingText) => {
  const current = String(currentText || '')
  const incoming = String(incomingText || '')
  if (!incoming) return ''
  if (!current) return incoming
  if (incoming === current) return ''
  if (incoming.startsWith(current)) {
    return incoming.slice(current.length)
  }
  if (current.endsWith(incoming)) return ''
  const maxOverlap = Math.min(current.length, incoming.length)
  for (let overlap = maxOverlap; overlap > 0; overlap -= 1) {
    if (current.slice(-overlap) === incoming.slice(0, overlap)) {
      return incoming.slice(overlap)
    }
  }
  return incoming
}

export const renderMessage = (msg) => {
  if (!msg?.content) return ''
  const normalized = compactDisplayText(normalizeMathText(msg.content))
  return renderMarkdown(normalized)
}

export const parseStreamEventObject = (obj) => {
  if (!obj || typeof obj !== 'object') return null
  if (obj?.event) {
    const eventName = String(obj.event)
    if (eventName === 'delta') {
      const delta = sanitizeStreamText(String(
        obj.delta ??
        obj.content ??
        obj.text ??
        (typeof obj.data === 'string' ? obj.data : '')
      ))
      if (!delta || isNoiseMessage(delta) || isLikelyHexNoise(delta)) return null
      return { event: 'delta', delta }
    }
    if (eventName === 'thinking') {
      const delta = sanitizeStreamText(String(obj.delta ?? obj.thinking ?? obj.content ?? ''))
      if (!delta || isNoiseMessage(delta) || isLikelyHexNoise(delta)) return null
      return { event: 'thinking', delta }
    }
    if (eventName === 'progress') {
      const message = sanitizeStreamText(String(obj.message ?? obj.msg ?? obj.content ?? ''))
      if (!message || isNoiseMessage(message)) return null
      return { event: 'progress', message }
    }
    if (eventName === 'session') {
      return { event: 'session', session_id: obj.session_id ?? obj.sessionId ?? '' }
    }
    if (eventName === 'audio') {
      const hex = String(obj.hex || '').trim()
      return hex ? { event: 'audio', hex } : null
    }
    if (eventName === 'text_done' || eventName === 'done' || eventName === 'error' || eventName === 'replace') {
      return obj
    }
    const fallback = sanitizeStreamText(parseAiResponseText(obj))
    if (fallback?.trim() && !isNoiseMessage(fallback)) return { event: 'delta', delta: fallback }
    return null
  }
  const type = Number(obj?.type)
  if (type === 1) {
    const content = sanitizeStreamText(typeof obj?.content === 'string' ? obj.content : '')
    const thinking = sanitizeStreamText(typeof obj?.thinking === 'string' ? obj.thinking : '')
    if (content && !isNoiseMessage(content)) return { event: 'delta', delta: content }
    if (thinking && !isNoiseMessage(thinking)) return { event: 'thinking', delta: thinking }
    return null
  }
  if (type === 4 || type === 12) {
    const content = sanitizeStreamText(typeof obj?.content === 'string' ? obj.content : '')
    if (!content || isNoiseMessage(content) || isLikelyHexNoise(content)) return null
    return { event: 'delta', delta: content }
  }
  if (type === 13 || type === 14 || type === 23) return null
  if (type === -1) {
    const content = sanitizeStreamText(typeof obj?.content === 'string' ? obj.content : '')
    if (!content || isNoiseMessage(content) || isLikelyHexNoise(content)) return null
    return { event: 'replace', content }
  }
  if (type === 11) {
    const thinking = sanitizeStreamText(typeof obj?.thinking === 'string' ? obj.thinking : '')
    if (thinking && !isNoiseMessage(thinking) && !isLikelyHexNoise(thinking)) return { event: 'thinking', delta: thinking }
    return null
  }
  if (type === 24) {
    const msg = sanitizeStreamText(obj?.message || obj?.msg || obj?.processInfo?.content || '')
    if (isNoiseMessage(msg)) return null
    return { event: 'progress', message: msg }
  }
  if (Number(obj?.finish) === 1) return { event: 'done' }
  const fallback = sanitizeStreamText(parseAiResponseText(obj))
  if (fallback?.trim() && !isNoiseMessage(fallback) && !isLikelyHexNoise(fallback)) return { event: 'delta', delta: fallback }
  return null
}

export const parseStreamEvents = (raw) => {
  if (!raw || typeof raw !== 'string') return []
  const rows = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (!rows.length) return []

  const out = []
  for (const row of rows) {
    const line = row.startsWith('data:') ? row.slice(5).trim() : row
    if (!line || line === 'keep-alive' || line.startsWith('event:') || line.startsWith(':')) continue
    if (line === '[DONE]') {
      out.push({ event: 'done' })
      continue
    }
    try {
      const obj = JSON.parse(line)
      const parsed = parseStreamEventObject(obj)
      if (parsed) out.push(parsed)
      continue
    } catch {
      const cleaned = sanitizeStreamText(line)
      if (!isNoiseMessage(cleaned) && !isLikelyHexNoise(cleaned)) {
        out.push({ event: 'delta', delta: cleaned })
      }
    }
  }
  return out
}

export const THINK_OPEN_TAG = '<think>'
export const THINK_CLOSE_TAG = '</think>'
export const extractThinkCarryLength = (text) => {
  const source = String(text || '').toLowerCase()
  if (!source) return 0
  let best = 0
  for (const token of [THINK_OPEN_TAG, THINK_CLOSE_TAG]) {
    const maxLen = Math.min(token.length - 1, source.length)
    for (let len = maxLen; len >= 1; len -= 1) {
      if (token.startsWith(source.slice(source.length - len))) {
        best = Math.max(best, len)
        break
      }
    }
  }
  return best
}

export const appendDeepSeekChunk = (assistantMsg, rawChunk, appendContent) => {
  const chunk = sanitizeStreamText(String(rawChunk || ''))
  if (!chunk && !assistantMsg.streamCarry) return
  let text = `${assistantMsg.streamCarry || ''}${chunk}`
  assistantMsg.streamCarry = ''
  if (!text) return

  const appendThinking = (segment) => {
    const delta = normalizeStreamIncrement(assistantMsg.thinking, segment)
    if (delta) assistantMsg.thinking += delta
  }

  let cursor = 0
  while (cursor < text.length) {
    const rest = text.slice(cursor)
    const restLower = rest.toLowerCase()
    const openIdx = restLower.indexOf(THINK_OPEN_TAG)
    const closeIdx = restLower.indexOf(THINK_CLOSE_TAG)
    if (openIdx === -1 && closeIdx === -1) break
    let marker = THINK_OPEN_TAG
    let markerPos = openIdx
    if (openIdx === -1 || (closeIdx !== -1 && closeIdx < openIdx)) {
      marker = THINK_CLOSE_TAG
      markerPos = closeIdx
    }
    const absolute = cursor + markerPos
    const segment = text.slice(cursor, absolute)
    if (segment) {
      if (assistantMsg.thinkStreamMode) {
        appendThinking(segment)
      } else {
        appendContent(segment)
      }
    }
    assistantMsg.thinkStreamMode = marker === THINK_OPEN_TAG
    cursor = absolute + marker.length
  }

  const tail = text.slice(cursor)
  if (!tail) return
  const carryLen = extractThinkCarryLength(tail)
  if (carryLen > 0) {
    const body = tail.slice(0, tail.length - carryLen)
    if (body) {
      if (assistantMsg.thinkStreamMode) {
        appendThinking(body)
      } else {
        appendContent(body)
      }
    }
    assistantMsg.streamCarry = tail.slice(tail.length - carryLen)
    return
  }
  if (assistantMsg.thinkStreamMode) {
    appendThinking(tail)
  } else {
    appendContent(tail)
  }
}

export const shouldUseThinkingWindow = (msg) => {
  if (!msg || msg.role !== 'assistant') return false
  return isDeepSeekModel(msg.modelUsed)
}
