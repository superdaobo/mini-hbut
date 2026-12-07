<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { fetchEventSource } from '@microsoft/fetch-event-source'
import { initMarkdownRuntime } from '../utils/markdown.js'
import { invokeNative, isTauriRuntime } from '../platform/native'
import { isTestAccountSession } from '../utils/test_account.js'
import { useI18n, tf } from '../utils/app_i18n'
import {
  DEFAULT_WELCOME,
  AI_BRIDGE_CANDIDATES,
  AI_BRIDGE_PATHS,
  AI_POST_TIMEOUT_MS,
  AI_PROBE_TIMEOUT_MS,
  AI_RETRY_DELAYS_MS,
  AI_ALLOWED_FILE_EXTENSIONS,
  AI_UPLOAD_ACCEPT,
  AI_MAX_UPLOAD_BYTES,
  AI_MIME_BY_EXT,
  buildTestAccountAiReply,
  defaultModelOptions,
  MODEL_ID_DEEPSEEK,
  MODEL_ID_DOUBAO,
  MODEL_ALIAS_MAP,
  MODEL_DISPLAY_MAP,
  normalizeModelValue,
  normalizeModelToken,
  detectModelFamily,
  isDeepSeekModel,
  modelDisplayName,
  detectRenderMode,
  normalizeMessage,
  makeMessage,
  makeSession,
  formatSessionTime,
  parseAiResponseText,
  extractFileExtension,
  readFileAsBase64,
  isLikelyHexNoise,
  isNoiseMessage,
  sanitizeStreamText,
  compactDisplayText,
  normalizeStreamIncrement,
  renderMessage,
  parseStreamEvents,
  appendDeepSeekChunk,
  shouldUseThinkingWindow,
  hasTauriRuntime,
  normalizeMathText,
  isAiUnauthorizedText
} from '../features/ai/chat-model.js'
// #1163 T02：桥会话令牌统一注入（AI 走本地 bridge 时必须带凭据）
import { bridgeFetch } from '../utils/bridge_auth'
import { useAiSessions } from '../features/ai/useAiSessions'
import { useAiStreaming } from '../features/ai/useAiStreaming'

const props = defineProps({
  studentId: String,
  modelOptions: {
    type: Array,
    default: () => []
  }
})

// i18n（#794 批次 I）：响应式取词用于模板与 JS 逻辑（tf 整句插值）
const { t } = useI18n()

defineEmits(['back'])

const token = ref('')
const bladeAuth = ref('')
const dynamicModelOptions = ref([])
const initStatus = ref('loading')
const initError = ref('')

const selectedModel = ref('qwen-max')
const messages = ref([])

const input = ref('')
const isLoading = ref(false)
const attachment = ref(null)
const fileInput = ref(null)
const chatContainer = ref(null)
const rootEl = ref(null)
const inputBarEl = ref(null)
const attachmentBarEl = ref(null)
const autoScrollEnabled = ref(true)
const skipInitialScroll = ref(true)

let resizeObserver = null
let viewportResizeHandler = null
let windowResizeHandler = null
const setRootCssVar = (name, value) => {
  if (!rootEl.value) return
  rootEl.value.style.setProperty(name, value)
}

const updateLayoutMetrics = () => {
  const inputHeight = Math.max(64, Math.ceil(inputBarEl.value?.offsetHeight || 72))
  const attachmentHeight = Math.ceil(attachmentBarEl.value?.offsetHeight || 0)
  setRootCssVar('--ai-input-height', `${inputHeight}px`)
  setRootCssVar('--ai-attachment-height', `${attachmentHeight}px`)
}

const updateKeyboardOffset = () => {
  if (typeof window === 'undefined') return
  const vv = window.visualViewport
  if (!vv) {
    setRootCssVar('--ai-keyboard-offset', '0px')
    return
  }
  const offset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
  setRootCssVar('--ai-keyboard-offset', `${offset}px`)
}

const handleInputFocus = () => {
  nextTick(() => {
    updateKeyboardOffset()
    updateLayoutMetrics()
    queueAutoScroll()
  })
}

const handleInputBlur = () => {
  window.setTimeout(() => {
    updateKeyboardOffset()
    updateLayoutMetrics()
  }, 80)
}

/** 当前使用的 AI 桥候选（#1301：原本引用 chat-model 里未导出的模块级 let） */
let activeBridgeIndex = 0
let activeBridgeBase = AI_BRIDGE_CANDIDATES[0]

const AI_DEBUG = (() => {
  try {
    return localStorage.getItem('hbu_ai_debug') === '1'
  } catch {
    return false
  }
})()

const normalizedModelOptions = computed(() => {
  const mergeLists = (...lists) => {
    const out = []
    const seen = new Set()
    for (const list of lists) {
      for (const item of list) {
        const key = normalizeModelValue(item.value)
        if (!key || seen.has(key)) continue
        seen.add(key)
        out.push(item)
      }
    }
    return out
  }
  const normalizeList = (list) => {
    const safe = Array.isArray(list) ? list : []
    return safe
      .map((item) => {
        const value = String(item?.value || '').trim()
        if (!value) return null
        const key = normalizeModelValue(value)
        const label = String(item?.label || MODEL_DISPLAY_MAP[key] || value).trim()
        return { label, value }
      })
      .filter(Boolean)
  }
  const defaults = normalizeList(defaultModelOptions)
  const fromProps = normalizeList(props.modelOptions)
  const fromDynamic = normalizeList(dynamicModelOptions.value)
  if (Array.isArray(dynamicModelOptions.value) && dynamicModelOptions.value.length) {
    return mergeLists(fromDynamic, fromProps, defaults)
  }
  if (Array.isArray(props.modelOptions) && props.modelOptions.length) {
    return mergeLists(fromProps, defaults)
  }
  return defaults
})

/** 当前可用模型的归一化集合（原在 chat-model.js，依赖本视图的 normalizedModelOptions #1301） */
const availableModelSet = computed(() => {
  const set = new Set()
  for (const option of normalizedModelOptions.value || []) {
    const val = normalizeModelValue(option?.value)
    if (val) set.add(val)
  }
  return set
})

const ensureModelSelection = () => {
  const list = normalizedModelOptions.value
  if (!Array.isArray(list) || !list.length) return
  if (!list.some((m) => m?.value === selectedModel.value)) {
    selectedModel.value = list[0].value
  }
}

const buildModelCandidates = (selected) => {
  const out = []
  const seen = new Set()
  const push = (value) => {
    const raw = String(value || '').trim()
    if (!raw) return
    const key = raw.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    out.push(raw)
  }

  const normalized = normalizeModelValue(selected)
  const selectedOption = (normalizedModelOptions.value || []).find((item) => normalizeModelValue(item?.value) === normalized)
  const selectedLabel = String(selectedOption?.label || '')
  const family = detectModelFamily(selected, selectedLabel)
  push(selected)
  if (selectedLabel) push(selectedLabel)
  for (const alias of MODEL_ALIAS_MAP[normalized] || []) {
    push(alias)
  }
  if (family === 'deepseek') {
    for (const alias of MODEL_ALIAS_MAP['deepseek-r1'] || []) push(alias)
    push(MODEL_ID_DEEPSEEK)
  } else if (family === 'doubao') {
    for (const alias of MODEL_ALIAS_MAP['doubao-1.5-pro'] || []) push(alias)
    push(MODEL_ID_DOUBAO)
  } else if (family === 'qwen-plus') {
    for (const alias of MODEL_ALIAS_MAP['qwen-plus'] || []) push(alias)
  } else if (family === 'qwen-max') {
    for (const alias of MODEL_ALIAS_MAP['qwen-max'] || []) push(alias)
  }
  for (const option of normalizedModelOptions.value || []) {
    const value = String(option?.value || '').trim()
    const label = String(option?.label || '').trim()
    const optionFamily = detectModelFamily(value, label)
    if (!family || optionFamily === family) {
      push(value)
      if (label) push(label)
    }
  }
  // 其余家族的候选按下拉列表顺序追加在末尾，保证换模型失败时
  // 能真正轮遍全部选项（不再强制回收到 qwen-max/qwen-plus）。
  for (const option of normalizedModelOptions.value || []) {
    const value = String(option?.value || '').trim()
    const label = String(option?.label || '').trim()
    const optionFamily = detectModelFamily(value, label)
    if (family && optionFamily !== family) {
      push(value)
      if (label) push(label)
    }
  }
  return out
}

// 上游把「模型不可用/非法/下线」类错误塞在 HTTP 200 响应体里（后端归一化为 error 事件），
// 这里统一按关键词组合识别，命中即可换下一个候选模型重试。
// 中文词用 unicode 转义书写，避免源码里出现硬编码中文字面量。
const MODEL_UNAVAILABLE_MARKERS = [
  'illegal model',
  'invalid model',
  'model unavailable',
  'model not supported',
  'unsupported model',
  'model offline',
  '\u6a21\u578b\u540d\u975e\u6cd5', // 模型名非法
  '\u6a21\u578b\u4e0d\u53ef\u7528', // 模型不可用
  '\u6a21\u578b\u65e0\u6cd5\u4f7f\u7528', // 模型无法使用
  '\u6a21\u578b\u6682\u4e0d\u53ef\u7528', // 模型暂不可用
  '\u6a21\u578b\u975e\u6cd5', // 模型非法
  '\u6a21\u578b\u4e0b\u7ebf', // 模型下线
  '\u6a21\u578b\u4e0d\u652f\u6301', // 模型不支持
  '\u6a21\u578b\u4e0d\u5b58\u5728' // 模型不存在
]

const isIllegalModelError = (err) => {
  if (err?.modelKeyword) return true
  const text = String(err?.message || err || '').toLowerCase()
  if (!text) return false
  if (MODEL_UNAVAILABLE_MARKERS.some((marker) => text.includes(marker))) return true
  const hasModel = text.includes('model') || text.includes('\u6a21\u578b')
  if (!hasModel) return false
  const failMarkers = [
    'unavailable',
    'invalid',
    'illegal',
    'unsupported',
    'not supported',
    'offline',
    '\u4e0d\u53ef\u7528', // 不可用
    '\u65e0\u6cd5\u4f7f\u7528', // 无法使用
    '\u975e\u6cd5', // 非法
    '\u4e0b\u7ebf', // 下线
    '\u4e0d\u652f\u6301', // 不支持
    '\u4e0d\u5b58\u5728' // 不存在
  ]
  return failMarkers.some((marker) => text.includes(marker))
}

const unwrapApiData = (resp) => {
  if (!resp || typeof resp !== 'object') return null
  if ('data' in resp) return resp.data
  return resp
}

const sleep = (ms = 0) =>
  new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })

const isNetworkFetchError = (error) => {
  const text = String(error || '').toLowerCase()
  return (
    text.includes('failed to fetch') ||
    text.includes('network') ||
    text.includes('abort') ||
    text.includes('timeout') ||
    text.includes('load failed') ||
    text.includes('connection')
  )
}

const buildBridgeUrl = (path, base = activeBridgeBase) => {
  const cleanPath = String(path || '').trim()
  if (cleanPath.startsWith('http://') || cleanPath.startsWith('https://')) return cleanPath
  if (!cleanPath.startsWith('/')) return `${base}/${cleanPath}`
  return `${base}${cleanPath}`
}

const rotateBridgeCandidate = () => {
  activeBridgeIndex = (activeBridgeIndex + 1) % AI_BRIDGE_CANDIDATES.length
  activeBridgeBase = AI_BRIDGE_CANDIDATES[activeBridgeIndex]
  return activeBridgeBase
}

const probeBridge = async (base) => {
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), AI_PROBE_TIMEOUT_MS)
  try {
    const res = await bridgeFetch(buildBridgeUrl(AI_BRIDGE_PATHS.health, base), {
      method: 'GET',
      signal: controller.signal
    })
    if (!res.ok) {
      throw new Error(`health ${res.status}`)
    }
    return true
  } finally {
    window.clearTimeout(timeoutId)
  }
}

const ensureBridgeAvailable = async (forceProbe = false) => {
  const candidateOrder = []
  for (let i = 0; i < AI_BRIDGE_CANDIDATES.length; i += 1) {
    const idx = (activeBridgeIndex + i) % AI_BRIDGE_CANDIDATES.length
    candidateOrder.push({ idx, base: AI_BRIDGE_CANDIDATES[idx] })
  }
  if (!forceProbe && candidateOrder.length) {
    return candidateOrder[0].base
  }
  let lastError = null
  for (const item of candidateOrder) {
    try {
      await probeBridge(item.base)
      activeBridgeIndex = item.idx
      activeBridgeBase = item.base
      return item.base
    } catch (error) {
      lastError = error
    }
  }
  throw new Error(tf('ai.error.serviceUnavailable', { msg: String(lastError || 'bridge unavailable') }))
}

const parsePostResponse = async (res) => {
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error(text || tf('ai.error.requestFailed', { status: res.status }))
  }
  const extractErrorMessage = (payload) => {
    if (!payload || typeof payload !== 'object') return ''
    return String(
      payload?.error?.message ||
        payload?.error_description ||
        payload?.message ||
        payload?.msg ||
        ''
    ).trim()
  }
  const errorMessage = extractErrorMessage(json)
  if (!res.ok) {
    throw new Error(errorMessage || tf('ai.error.requestFailed', { status: res.status }))
  }
  if (json?.success === false) {
    throw new Error(errorMessage || t('ai.error.requestFailedGeneric'))
  }
  return json
}

const postJson = async (path, body, options = {}) => {
  if (isTestAccountSession()) {
    return {
      success: false,
      demo_disabled: true,
      error: t('ai.error.demoDisabled')
    }
  }
  const retries = Number.isFinite(options?.retries) ? Math.max(0, Number(options.retries)) : 2
  const skipProbe = options?.skipProbe === true
  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const delay = AI_RETRY_DELAYS_MS[Math.min(attempt, AI_RETRY_DELAYS_MS.length - 1)] || 0
    if (delay > 0) {
      await sleep(delay)
    }
    try {
      await ensureBridgeAvailable(!skipProbe || attempt > 0)
      const controller = new AbortController()
      const timeoutId = window.setTimeout(() => controller.abort(), AI_POST_TIMEOUT_MS)
      const res = await bridgeFetch(buildBridgeUrl(path), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal
      }).finally(() => {
        window.clearTimeout(timeoutId)
      })
      return await parsePostResponse(res)
    } catch (error) {
      lastError = error
      if (!isNetworkFetchError(error) || attempt >= retries) {
        throw error
      }
      rotateBridgeCandidate()
    }
  }
  throw lastError || new Error(t('ai.error.requestFailedGeneric'))
}

const invokeAiCommand = async (command, camelArgs = undefined, snakeArgs = undefined) => {
  try {
    return await invokeNative(command, camelArgs)
  } catch (firstError) {
    if (!snakeArgs || String(firstError || '').toLowerCase().includes('unknown field') === false) {
      throw firstError
    }
    return invokeNative(command, snakeArgs)
  }
}

const tryInvokeAiInit = async () => {
  if (!hasTauriRuntime) return null
  const payload = await invokeAiCommand('hbut_ai_init')
  return payload
}

const tryInvokeAiChat = async (payload) => {
  if (!hasTauriRuntime) return ''
  const camelArgs = {
    token: payload.token,
    bladeAuth: payload.bladeAuth,
    question: payload.question,
    uploadUrl: payload.user_attachment || '',
    model: payload.model,
    sessionId: payload.session_id || ''
  }
  const snakeArgs = {
    token: payload.token,
    blade_auth: payload.bladeAuth,
    question: payload.question,
    upload_url: payload.user_attachment || '',
    model: payload.model,
    session_id: payload.session_id || ''
  }
  const data = await invokeAiCommand('hbut_ai_chat', camelArgs, snakeArgs)
  return parseAiResponseText(data)
}

const tryInvokeAiUpload = async (payload) => {
  if (!hasTauriRuntime) return null
  const camelArgs = {
    token: payload.token,
    bladeAuth: payload.bladeAuth,
    fileContent: '',
    fileName: payload.fileName,
    fileBase64: payload.fileBase64,
    fileMime: payload.fileMime
  }
  const snakeArgs = {
    token: payload.token,
    blade_auth: payload.bladeAuth,
    file_content: '',
    file_name: payload.fileName,
    file_base64: payload.fileBase64,
    file_mime: payload.fileMime
  }
  return invokeAiCommand('hbut_ai_upload', camelArgs, snakeArgs)
}

const applyInitPayload = (payload) => {
  const data = unwrapApiData(payload)
  token.value = data?.token || ''
  bladeAuth.value = data?.blade_auth || data?.bladeAuth || ''
  if (!token.value || !bladeAuth.value) {
    throw new Error(t('ai.error.credentialMissing'))
  }
  if (Array.isArray(data?.models) && data.models.length) {
    dynamicModelOptions.value = data.models
  }
  ensureModelSelection()
}

const requestStreamOnce = async (payload, hooks) => {
  await ensureBridgeAvailable(true)
  const streamUrl = buildBridgeUrl(AI_BRIDGE_PATHS.stream)
  return fetchEventSource(streamUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    ...hooks
  })
}

const handleChatScroll = () => {
  const el = chatContainer.value
  if (!el) return
  const distance = el.scrollHeight - el.scrollTop - el.clientHeight
  autoScrollEnabled.value = distance < 48
}

const scrollToBottom = () => {
  const el = chatContainer.value
  if (!el) return
  el.scrollTop = el.scrollHeight
}

const forceScrollToBottom = () => {
  autoScrollEnabled.value = true
  nextTick(() => {
    scrollToBottom()
    window.requestAnimationFrame(() => {
      scrollToBottom()
    })
  })
}

const snapToLatest = () => {
  skipInitialScroll.value = false
  forceScrollToBottom()
}

const syncAutoScroll = () => {
  nextTick(() => {
    if (!chatContainer.value) return
    if (skipInitialScroll.value) {
      skipInitialScroll.value = false
      scrollToBottom()
      window.requestAnimationFrame(() => {
        scrollToBottom()
      })
      return
    }
    if (autoScrollEnabled.value) {
      scrollToBottom()
    }
  })
}

let autoScrollFrame = 0
const queueAutoScroll = () => {
  if (!autoScrollEnabled.value) return
  if (autoScrollFrame) return
  autoScrollFrame = window.requestAnimationFrame(() => {
    autoScrollFrame = 0
    scrollToBottom()
  })
}

const handleInputTyping = () => {
  forceScrollToBottom()
}

const initViewportHooks = () => {
  updateLayoutMetrics()
  updateKeyboardOffset()
  windowResizeHandler = () => {
    updateKeyboardOffset()
    updateLayoutMetrics()
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', windowResizeHandler)
  }
  if (typeof window !== 'undefined' && window.visualViewport) {
    viewportResizeHandler = () => {
      updateKeyboardOffset()
      updateLayoutMetrics()
    }
    window.visualViewport.addEventListener('resize', viewportResizeHandler)
    window.visualViewport.addEventListener('scroll', viewportResizeHandler)
  }
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      updateLayoutMetrics()
      updateKeyboardOffset()
    })
    if (rootEl.value) resizeObserver.observe(rootEl.value)
    if (inputBarEl.value) resizeObserver.observe(inputBarEl.value)
    if (attachmentBarEl.value) resizeObserver.observe(attachmentBarEl.value)
  }
}

const disposeViewportHooks = () => {
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
  if (typeof window !== 'undefined' && window.visualViewport && viewportResizeHandler) {
    window.visualViewport.removeEventListener('resize', viewportResizeHandler)
    window.visualViewport.removeEventListener('scroll', viewportResizeHandler)
  }
  if (typeof window !== 'undefined' && windowResizeHandler) {
    window.removeEventListener('resize', windowResizeHandler)
  }
  viewportResizeHandler = null
  windowResizeHandler = null
}

const initAiSession = async () => {
  initStatus.value = 'loading'
  initError.value = ''
  if (isTestAccountSession()) {
    token.value = 'test-account-token'
    bladeAuth.value = 'test-account-blade-auth'
    dynamicModelOptions.value = defaultModelOptions
    initStatus.value = 'success'
    initError.value = ''
    return
  }
  try {
    const resp = await postJson(AI_BRIDGE_PATHS.init, {})
    applyInitPayload(resp)
    initStatus.value = 'success'
  } catch (error) {
    if (AI_DEBUG) {
      console.debug('[AI] bridge init failed, fallback to invoke:', error)
    }
    try {
      const payload = await tryInvokeAiInit()
      if (!payload) {
        throw error
      }
      applyInitPayload(payload)
      initStatus.value = 'success'
      initError.value = ''
      return
    } catch (invokeError) {
      initStatus.value = 'error'
      initError.value = String(invokeError || error)
    }
  }
}

const ensureInitReady = async () => {
  if (initStatus.value === 'success' && token.value && bladeAuth.value) return
  await initAiSession()
  if (initStatus.value !== 'success' || !token.value || !bladeAuth.value) {
    throw new Error(initError.value || t('ai.error.initFailed'))
  }
}

// #1445：会话历史与流式响应消费分别收敛到 useAiSessions / useAiStreaming
const {
  historyOpen,
  sessions,
  activeSessionId,
  deleteConfirmVisible,
  deleteConfirmLoading,
  deleteConfirmError,
  historyKey,
  findSession,
  saveLocalHistory,
  loadLocalHistory,
  syncMessagesToActiveSession,
  syncRemoteHistory,
  selectSession,
  startNewSession,
  requestDeleteSession,
  cancelDeleteSession,
  deleteSessionConfirmed,
  ensureActiveSession
} = useAiSessions({
  getStudentId: () => props.studentId,
  token,
  bladeAuth,
  messages,
  t,
  tf,
  ensureInitReady,
  postJson,
  unwrapApiData,
  snapToLatest,
  isDebug: AI_DEBUG
})

const {
  streamStats,
  resetStreamStats,
  abortActiveStream,
  streamChatResponse,
  fallbackChatRequest,
  appendTextWithTyping
} = useAiStreaming({
  selectedModel,
  t,
  tf,
  requestStreamOnce,
  postJson,
  tryInvokeAiChat,
  unwrapApiData,
  isNetworkFetchError,
  isIllegalModelError,
  rotateBridgeCandidate,
  queueAutoScroll,
  sleep,
  isDebug: AI_DEBUG
})

const sendMessage = async () => {
  if ((!input.value.trim() && !attachment.value) || isLoading.value) return
  resetStreamStats()
  const userText = input.value.trim()
  const userAttachment = attachment.value
  let active = findSession(activeSessionId.value)
  input.value = ''
  attachment.value = null
  isLoading.value = true

  const userMessage = makeMessage('user', userText || t('ai.default.analyzeContent'), {
    file: userAttachment || null
  })
  messages.value.push(userMessage)

  const assistantMsg = makeMessage('assistant', '', {
    isStreaming: true,
    runtimeStreaming: true,
    thinking: '',
    progress: '',
    modelUsed: selectedModel.value,
    showThinking: isDeepSeekModel(selectedModel.value),
    thinkStreamMode: false,
    streamCarry: ''
  })
  messages.value.push(assistantMsg)
  forceScrollToBottom()
  syncMessagesToActiveSession()

  try {
    if (isTestAccountSession()) {
      await appendTextWithTyping(assistantMsg, buildTestAccountAiReply(userText))
      return
    }
    await ensureInitReady()
    ensureModelSelection()
    active = await ensureActiveSession(active)
    let effectiveModel = selectedModel.value
    const payload = {
      token: token.value,
      blade_auth: bladeAuth.value,
      question: userText || (userAttachment ? t('ai.default.analyzeFile') : t('ai.default.question')),
      model: effectiveModel,
      session_id: active.remoteSessionId || '',
      user_attachment: userAttachment?.url || ''
    }
    if (AI_DEBUG) {
      console.debug('[AI] send payload:', payload)
    }
    const modelCandidates = buildModelCandidates(selectedModel.value)
    let streamOk = false
    let streamError = null
    for (const modelCandidate of modelCandidates) {
      payload.model = modelCandidate
      effectiveModel = modelCandidate
      try {
        await streamChatResponse(payload, assistantMsg, (sid) => {
          if (active && !active.remoteSessionId) {
            active.remoteSessionId = sid
          }
        })
        streamOk = true
        break
      } catch (error) {
        streamError = error
        if (isIllegalModelError(error)) {
          continue
        }
        throw error
      }
    }
    if (!streamOk) {
      if (isIllegalModelError(streamError)) {
        throw new Error(t('ai.error.modelUnsupported'))
      }
      throw streamError || new Error(t('ai.error.streamRequestFailed'))
    }
    if (selectedModel.value !== effectiveModel) {
      selectedModel.value = effectiveModel
    }
    assistantMsg.modelUsed = effectiveModel
    if (isAiUnauthorizedText(assistantMsg.content) || isAiUnauthorizedText(assistantMsg.progress)) {
      await initAiSession()
      payload.token = token.value
      payload.blade_auth = bladeAuth.value
      assistantMsg.content = ''
      assistantMsg.thinking = ''
      assistantMsg.progress = ''
      assistantMsg.isStreaming = true
      assistantMsg.runtimeStreaming = true
      await streamChatResponse(payload, assistantMsg, (sid) => {
        if (active && !active.remoteSessionId) {
          active.remoteSessionId = sid
        }
      })
      if (isAiUnauthorizedText(assistantMsg.content) || isAiUnauthorizedText(assistantMsg.progress)) {
        throw new Error(t('ai.error.authFailed'))
      }
    }
    if (!assistantMsg.content.trim()) {
      const fallback = await fallbackChatRequest({
        token: token.value,
        bladeAuth: bladeAuth.value,
        question: payload.question,
        model: effectiveModel,
        session_id: payload.session_id,
        user_attachment: payload.user_attachment
      })
      streamStats.value.fallback = true
      streamStats.value.lastEvent = 'fallback'
      if (fallback) {
        await appendTextWithTyping(assistantMsg, fallback)
      } else {
        assistantMsg.content = t('ai.error.noValidAnswer')
      }
    }
  } catch (error) {
    if (!active) {
      assistantMsg.content = tf('ai.error.sendFailed', { msg: String(error) })
      return
    }
    try {
      const fallbackCandidates = buildModelCandidates(selectedModel.value)
      const fallbackModel = fallbackCandidates.find((item) => availableModelSet.value.has(normalizeModelValue(item)))
        || fallbackCandidates[0]
        || 'qwen-max'
      if (selectedModel.value !== fallbackModel) {
        selectedModel.value = fallbackModel
      }
      const fallback = await fallbackChatRequest({
        token: token.value,
        bladeAuth: bladeAuth.value,
        question: userText || t('ai.default.question'),
        model: fallbackModel,
        session_id: active?.remoteSessionId || '',
        user_attachment: userAttachment?.url || ''
      })
      streamStats.value.fallback = true
      streamStats.value.lastEvent = 'fallback-error'
      if (fallback) {
        await appendTextWithTyping(assistantMsg, fallback)
      } else {
        assistantMsg.content = tf('ai.error.sendFailed', { msg: String(error) })
      }
    } catch (fallbackError) {
      assistantMsg.content = tf('ai.error.sendFailed', { msg: String(fallbackError) })
    }
  } finally {
    streamStats.value.active = false
    assistantMsg.runtimeStreaming = false
    assistantMsg.content = compactDisplayText(assistantMsg.content)
    assistantMsg.thinking = compactDisplayText(assistantMsg.thinking)
    assistantMsg.streamCarry = ''
    assistantMsg.thinkStreamMode = false
    assistantMsg.renderMode = detectRenderMode(assistantMsg.role, assistantMsg.content)
    assistantMsg.isStreaming = false
    assistantMsg.progress = ''
    isLoading.value = false
    if (active?.id === activeSessionId.value) syncMessagesToActiveSession()
    else if (active) active.updatedAt = Date.now()
    saveLocalHistory()
  }
}

const triggerUpload = () => fileInput.value?.click()

const handleFileChange = async (event) => {
  const file = event?.target?.files?.[0]
  if (!file) return
  if (isTestAccountSession()) {
    attachment.value = { name: file.name, url: 'demo://ai-upload-disabled' }
    event.target.value = ''
    return
  }
  if (initStatus.value !== 'success') {
    await initAiSession()
  }
  try {
    const ext = extractFileExtension(file.name)
    if (!AI_ALLOWED_FILE_EXTENSIONS.includes(ext)) {
      throw new Error(tf('ai.error.uploadAccept', { accept: AI_UPLOAD_ACCEPT }))
    }
    if (file.size > AI_MAX_UPLOAD_BYTES) {
      throw new Error(t('ai.error.fileTooLarge'))
    }
    const fileBase64 = await readFileAsBase64(file)
    if (!fileBase64) {
      throw new Error(t('ai.error.fileEmpty'))
    }
    const mime = file.type || AI_MIME_BY_EXT[ext] || 'application/octet-stream'
    let link = ''
    try {
      const res = await postJson(AI_BRIDGE_PATHS.upload, {
        token: token.value,
        blade_auth: bladeAuth.value,
        file_name: file.name,
        file_content: '',
        file_base64: fileBase64,
        file_mime: mime
      })
      const data = unwrapApiData(res)
      link = data?.link || data?.data?.link || ''
    } catch (error) {
      if (AI_DEBUG) {
        console.debug('[AI] bridge upload failed, fallback to invoke:', error)
      }
      const invokeRes = await tryInvokeAiUpload({
        token: token.value,
        bladeAuth: bladeAuth.value,
        fileName: file.name,
        fileBase64,
        fileMime: mime
      })
      const data = unwrapApiData(invokeRes)
      link = data?.link || data?.data?.link || ''
    }
    if (!link) {
      throw new Error(t('ai.error.uploadFailed'))
    }
    attachment.value = { name: file.name, url: link }
  } catch (error) {
    window.alert(tf('ai.error.fileUploadFailed', { msg: String(error) }))
  } finally {
    event.target.value = ''
  }
}

const showLoadingBubble = computed(() => isLoading.value && !messages.value.some((m) => m.role === 'assistant' && m.isStreaming))

watch(normalizedModelOptions, ensureModelSelection, { immediate: true })
watch(() => messages.value.length, () => {
  syncMessagesToActiveSession()
  saveLocalHistory()
  syncAutoScroll()
})
watch(() => !!attachment.value, () => {
  nextTick(() => {
    updateLayoutMetrics()
  })
})

watch(historyKey, () => {
  abortActiveStream()
  loadLocalHistory()
  initAiSession().then(() => syncRemoteHistory()).catch(() => {})
})

onMounted(async () => {
  await initMarkdownRuntime(6000).catch(() => {})
  loadLocalHistory()
  await initAiSession()
  if (initStatus.value === 'success') {
    try {
      await syncRemoteHistory()
    } catch (error) {
      if (AI_DEBUG) {
        console.debug('[AI] remote history sync failed, fell back to local cache:', error)
      }
    }
  }
  nextTick(() => {
    initViewportHooks()
    snapToLatest()
  })
})

onBeforeUnmount(() => {
  abortActiveStream()
  disposeViewportHooks()
})
</script>

<template src="../templates/views/AiChatView.html"></template>

<style src="../styles/views/AiChatView.scoped.css" scoped></style>
