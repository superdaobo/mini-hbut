<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { createAiBridge, UnconfirmedAiDelivery } from '../features/ai/aiBridge'
import { initMarkdownRuntime } from '../utils/markdown.js'
import { invokeNative } from '../platform/native'
import { isTestAccountSession } from '../utils/test_account.js'
import { useI18n, tf } from '../utils/app_i18n'
import {
  DEFAULT_WELCOME,
  AI_BRIDGE_PATHS,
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
import { useAiSessions } from '../features/ai/useAiSessions'
import AiStudyDraft from '../features/ai/AiStudyDraft.vue'
import { useAiStreaming } from '../features/ai/useAiStreaming'

const props = defineProps({
  studentId: String,
  studyPlan: { type: Object, default: null },
  modelOptions: {
    type: Array,
    default: () => []
  }
})

// i18n（#794 批次 I）：响应式取词用于模板与 JS 逻辑（tf 整句插值）
const { t } = useI18n()

const emit = defineEmits(['back', 'clear-study-plan', 'open-study-source'])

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

let bridge = createAiBridge()
const postJson = (path, body) => bridge.postJson(path, body)
const requestStreamOnce = (payload, hooks) => bridge.requestStreamOnce(payload, hooks)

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

const invokeAiCommand = async (command, camelArgs = undefined, snakeArgs = undefined) => {
  const owner = bridge
  owner.assertActive()
  try {
    const result = await invokeNative(command, camelArgs)
    owner.assertActive()
    return result
  } catch (firstError) {
    if (!snakeArgs || String(firstError || '').toLowerCase().includes('unknown field') === false) {
      throw firstError
    }
    owner.assertActive()
    const result = await invokeNative(command, snakeArgs)
    owner.assertActive()
    return result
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

let pendingInit = null
const initAiSession = () => {
  if (bridge.disposed) return Promise.resolve()
  if (pendingInit) return pendingInit
  const owner = bridge
  pendingInit = initialize(owner).finally(() => {
    if (bridge === owner) pendingInit = null
  })
  return pendingInit
}

const initialize = async (owner) => {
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
    const resp = await owner.postJson(AI_BRIDGE_PATHS.init, {})
    if (owner.disposed) return
    applyInitPayload(resp)
    initStatus.value = 'success'
  } catch (error) {
    if (owner.disposed) return
    if (AI_DEBUG) {
      console.debug('[AI] bridge initialization failed, using native command')
    }
    try {
      const payload = await tryInvokeAiInit()
      if (owner.disposed) return
      if (!payload) {
        throw error
      }
      applyInitPayload(payload)
      initStatus.value = 'success'
      initError.value = ''
      return
    } catch (invokeError) {
      if (owner.disposed) return
      initStatus.value = 'error'
      initError.value = String(invokeError || error)
    }
  }
}

const ensureInitReady = async () => {
  const owner = bridge
  owner.assertActive()
  if (initStatus.value === 'success' && token.value && bladeAuth.value) return
  await initAiSession()
  owner.assertActive()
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
  invalidateSessions,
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
  isIllegalModelError,
  queueAutoScroll,
  isDebug: AI_DEBUG
})

const sendMessage = async () => {
  if (initStatus.value !== 'success' || (!input.value.trim() && !attachment.value) || isLoading.value) return
  const owner = bridge
  resetStreamStats()
  let fallbackStarted = false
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

  const assistantMsg = reactive(makeMessage('assistant', '', {
    isStreaming: true,
    runtimeStreaming: true,
    thinking: '',
    progress: '',
    modelUsed: selectedModel.value,
    showThinking: isDeepSeekModel(selectedModel.value),
    thinkStreamMode: false,
    streamCarry: ''
  }))
  messages.value.push(assistantMsg)
  forceScrollToBottom()
  syncMessagesToActiveSession()

  try {
    if (isTestAccountSession()) {
      await appendTextWithTyping(assistantMsg, buildTestAccountAiReply(t))
      return
    }
    await ensureInitReady()
    ensureModelSelection()
    active = await ensureActiveSession(active)
    owner.assertActive()
    let effectiveModel = selectedModel.value
    const payload = {
      token: token.value,
      blade_auth: bladeAuth.value,
      question: userText || (userAttachment ? t('ai.default.analyzeFile') : t('ai.default.question')),
      model: effectiveModel,
      session_id: active.remoteSessionId || '',
      user_attachment: userAttachment?.url || ''
    }
    const modelCandidates = buildModelCandidates(selectedModel.value)
    let streamOk = false
    let streamError = null
    for (const modelCandidate of modelCandidates) {
      owner.assertActive()
      payload.model = modelCandidate
      effectiveModel = modelCandidate
      try {
        await streamChatResponse(payload, assistantMsg, (sid) => {
          if (active && !active.remoteSessionId) {
            active.remoteSessionId = sid
          }
        })
        if (owner.disposed) return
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
      owner.assertActive()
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
    owner.assertActive()
    if (!assistantMsg.content.trim()) {
      fallbackStarted = true
      const fallback = await fallbackChatRequest({
        token: token.value,
        bladeAuth: bladeAuth.value,
        question: payload.question,
        model: effectiveModel,
        session_id: payload.session_id,
        user_attachment: payload.user_attachment
      })
      if (owner.disposed) return
      streamStats.value.fallback = true
      streamStats.value.lastEvent = 'fallback'
      if (fallback) {
        await appendTextWithTyping(assistantMsg, fallback)
      } else {
        assistantMsg.content = t('ai.error.noValidAnswer')
      }
    }
  } catch (error) {
    if (owner.disposed) return
    if (assistantMsg.content.trim()) return
    if (!active || fallbackStarted || error instanceof UnconfirmedAiDelivery) {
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
      if (owner.disposed) return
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
    if (!owner.disposed) finalizeMessage(active, assistantMsg)
  }
}

const finalizeMessage = (active, assistantMsg) => {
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

const sendStudyPrompt = (question) => {
  if (!props.studyPlan || !question || initStatus.value !== 'success' || isLoading.value) return
  input.value = question
  attachment.value = null
  emit('clear-study-plan')
  void sendMessage()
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
  const owner = bridge
  try {
    await ensureInitReady()
    const ext = extractFileExtension(file.name)
    if (!AI_ALLOWED_FILE_EXTENSIONS.includes(ext)) {
      throw new Error(tf('ai.error.uploadAccept', { accept: AI_UPLOAD_ACCEPT }))
    }
    if (file.size > AI_MAX_UPLOAD_BYTES) {
      throw new Error(t('ai.error.fileTooLarge'))
    }
    const fileBase64 = await readFileAsBase64(file)
    owner.assertActive()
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
      if (owner.disposed || error instanceof UnconfirmedAiDelivery) throw error
      if (AI_DEBUG) {
        console.debug('[AI] bridge upload unavailable, using native command')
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
    if (!owner.disposed) attachment.value = { name: file.name, url: link }
  } catch (error) {
    if (!owner.disposed) window.alert(tf('ai.error.fileUploadFailed', { msg: String(error) }))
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

const restoreSessions = async () => {
  const owner = bridge
  loadLocalHistory()
  await initAiSession()
  if (owner.disposed || initStatus.value !== 'success') return
  try {
    await syncRemoteHistory()
  } catch {
    if (!owner.disposed && AI_DEBUG) console.debug('[AI] using local history')
  }
}

watch(historyOpen, (open) => {
  if (open && props.studyPlan) emit('clear-study-plan')
})

watch(historyKey, () => {
  bridge.dispose()
  abortActiveStream()
  bridge = createAiBridge()
  pendingInit = null
  token.value = ''
  bladeAuth.value = ''
  input.value = ''
  attachment.value = null
  isLoading.value = false
  resetStreamStats()
  void restoreSessions()
}, { flush: 'sync' })

onMounted(() => {
  void initMarkdownRuntime().catch(() => {})
  void restoreSessions()
  nextTick(() => {
    if (bridge.disposed) return
    initViewportHooks()
    snapToLatest()
  })
})

onBeforeUnmount(() => {
  bridge.dispose()
  invalidateSessions()
  abortActiveStream()
  disposeViewportHooks()
})
</script>

<template src="../templates/views/AiChatView.html"></template>

<style src="../styles/views/AiChatView.scoped.css" scoped></style>
