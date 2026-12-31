<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  ArrowDown,
  ArrowLeft,
  Check,
  PanelLeft,
  Pencil,
  RefreshCw,
  SquarePen,
  X
} from 'lucide-vue-next'
import { createAiBridge, UnconfirmedAiDelivery } from '../features/ai/aiBridge'
import { initMarkdownRuntime } from '../utils/markdown.js'
import { invokeNative } from '../platform/native'
import { isTestAccountSession } from '../utils/test_account.js'
import { useI18n, tf } from '../utils/app_i18n'
import {
  AI_AUTO_FILE_THRESHOLD,
  AI_BRIDGE_PATHS,
  buildTestAccountAiReply,
  compactDisplayText,
  countConversationTurns,
  defaultModelOptions,
  detectModelFamily,
  detectRenderMode,
  hasTauriRuntime,
  isAiUnauthorizedText,
  isDeepSeekModel,
  makeMessage,
  MODEL_ALIAS_MAP,
  MODEL_DISPLAY_MAP,
  MODEL_ID_DEEPSEEK,
  MODEL_ID_DOUBAO,
  modelDisplayName,
  normalizeMathText,
  normalizeModelValue,
  parseAiResponseText
} from '../features/ai/chat-model.js'
import { buildLongTextUploadPayload, prepareAiUploadFiles } from '../features/ai/aiFileAdapter'
import { revokeAudioUrl, stopAllAiAudio } from '../features/ai/aiAudio'
import { useAiSessions } from '../features/ai/useAiSessions'
import { useAiStreaming } from '../features/ai/useAiStreaming'
import AiStudyDraft from '../features/ai/AiStudyDraft.vue'
import AiSidebar from '../features/ai/AiSidebar.vue'
import AiEmptyState from '../features/ai/AiEmptyState.vue'
import AiMessageItem from '../features/ai/AiMessageItem.vue'
import AiComposer from '../features/ai/AiComposer.vue'

const props = defineProps({
  studentId: String,
  studyPlan: { type: Object, default: null },
  modelOptions: {
    type: Array,
    default: () => []
  }
})

const { t } = useI18n()

const emit = defineEmits(['back', 'clear-study-plan', 'open-study-source'])

const token = ref('')
const bladeAuth = ref('')
const dynamicModelOptions = ref([])
const initStatus = ref('loading')
const initError = ref('')

const selectedModel = ref('qwen-max')
const networkMode = ref('direct')
const enableAudio = ref(true)
const messages = ref([])

const input = ref('')
const attachment = ref(null)
const uploadingFile = ref(false)
const toastMessage = ref('')
const toastKind = ref('info')
let toastTimer = 0

const chatContainer = ref(null)
const rootEl = ref(null)
const composerRef = ref(null)
const autoScrollEnabled = ref(true)
const skipInitialScroll = ref(true)

const isMobileViewport = ref(typeof window !== 'undefined' ? window.innerWidth < 860 : false)
const sidebarOpen = ref(typeof window !== 'undefined' ? window.innerWidth >= 860 : true)
const editingHeaderTitle = ref(false)
const headerTitleDraft = ref('')
const headerTitleInput = ref(null)

let viewportResizeHandler = null
let windowResizeHandler = null

const showToast = (msg, kind = 'info') => {
  toastMessage.value = String(msg || '')
  toastKind.value = kind
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toastMessage.value = ''
  }, 4200)
}

const setRootCssVar = (name, value) => {
  if (!rootEl.value) return
  rootEl.value.style.setProperty(name, value)
}

const updateViewportMode = () => {
  if (typeof window === 'undefined') return
  const wasMobile = isMobileViewport.value
  const nowMobile = window.innerWidth < 860
  isMobileViewport.value = nowMobile
  if (wasMobile !== nowMobile) {
    sidebarOpen.value = !nowMobile
  }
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
    queueAutoScroll()
  })
}

const handleInputBlur = () => {
  window.setTimeout(() => {
    updateKeyboardOffset()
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

/** 当前可用模型的归一化集合（归属本视图 #1301） */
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
  const selectedOption = (normalizedModelOptions.value || []).find(
    (item) => normalizeModelValue(item?.value) === normalized
  )
  const selectedLabel = String(selectedOption?.label || '')
  const family = detectModelFamily(selected, selectedLabel)
  push(selected)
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
    }
  }
  for (const option of normalizedModelOptions.value || []) {
    const value = String(option?.value || '').trim()
    const label = String(option?.label || '').trim()
    const optionFamily = detectModelFamily(value, label)
    if (family && optionFamily !== family) {
      push(value)
    }
  }
  return out
}

const MODEL_UNAVAILABLE_MARKERS = [
  'illegal model',
  'invalid model',
  'model unavailable',
  'model not supported',
  'unsupported model',
  'model offline',
  '\u6a21\u578b\u540d\u975e\u6cd5',
  '\u6a21\u578b\u4e0d\u53ef\u7528',
  '\u6a21\u578b\u65e0\u6cd5\u4f7f\u7528',
  '\u6a21\u578b\u6682\u4e0d\u53ef\u7528',
  '\u6a21\u578b\u975e\u6cd5',
  '\u6a21\u578b\u4e0b\u7ebf',
  '\u6a21\u578b\u4e0d\u652f\u6301',
  '\u6a21\u578b\u4e0d\u5b58\u5728'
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
    '\u4e0d\u53ef\u7528',
    '\u65e0\u6cd5\u4f7f\u7528',
    '\u975e\u6cd5',
    '\u4e0b\u7ebf',
    '\u4e0d\u652f\u6301',
    '\u4e0d\u5b58\u5728'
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
  return invokeAiCommand('hbut_ai_init')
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
  autoScrollEnabled.value = distance < 64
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

const initViewportHooks = () => {
  updateViewportMode()
  updateKeyboardOffset()
  windowResizeHandler = () => {
    updateViewportMode()
    updateKeyboardOffset()
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', windowResizeHandler)
  }
  if (typeof window !== 'undefined' && window.visualViewport) {
    viewportResizeHandler = () => {
      updateKeyboardOffset()
    }
    window.visualViewport.addEventListener('resize', viewportResizeHandler)
    window.visualViewport.addEventListener('scroll', viewportResizeHandler)
  }
}

const disposeViewportHooks = () => {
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
    try {
      const payload = await tryInvokeAiInit()
      if (owner.disposed) return
      if (!payload) throw error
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

const {
  historyOpen,
  sessions,
  activeSessionId,
  totalConversationCount,
  hasMoreRemote,
  loadingMoreHistory,
  searchQuery,
  searchingRemote,
  searchResults,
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
  loadMoreRemoteHistory,
  searchRemoteHistory,
  renameSession,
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
  onBeforeDeleteSession: (targetSession) => {
    if (!targetSession) return
    abortSessionStream(targetSession.id)
    for (const msg of targetSession.messages || []) {
      if (msg?.audioUrl) {
        revokeAudioUrl(msg.audioUrl)
        msg.audioUrl = ''
      }
    }
  },
  isDebug: AI_DEBUG
})

const {
  streamStats,
  runningSessionIds,
  isSessionRunning,
  reserveSessionRun,
  isRunCurrent,
  releaseSessionRun,
  resetStreamStats,
  abortSessionStream,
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

const activeSession = computed(() => findSession(activeSessionId.value))
const activeSessionTitle = computed(() => activeSession.value?.title || t('ai.default.title'))
const isCurrentSessionRunning = computed(() => isSessionRunning(activeSessionId.value))
const activeTurnCount = computed(() => countConversationTurns(messages.value))
const currentModelLabel = computed(() => modelDisplayName(selectedModel.value))

/** 空会话判定：没有用户消息时呈现 Codex 欢迎工作台 */
const isEmptyThread = computed(() => !messages.value.some((m) => m.role === 'user'))

/** 消息列表中可展示的条目（开始真实对话后自动隐藏顶部默认欢迎语，避免冗余气泡与复制按钮） */
const visibleMessages = computed(() => {
  if (isEmptyThread.value) return []
  const list = messages.value
  if (!list.length) return []
  const firstUserIdx = list.findIndex((m) => m.role === 'user')
  if (firstUserIdx > 0) {
    return list.slice(firstUserIdx)
  }
  return list
})

const lastAssistantMsgId = computed(() => {
  for (let i = visibleMessages.value.length - 1; i >= 0; i -= 1) {
    if (visibleMessages.value[i].role === 'assistant') return visibleMessages.value[i].id
  }
  return ''
})

const showScrollToBottom = computed(() => !autoScrollEnabled.value && !isEmptyThread.value)

/** 上传单个准备好的文件负载到上游 OSS，返回公网 link */
const uploadPreparedPayload = async (prepared) => {
  const owner = bridge
  if (isTestAccountSession()) {
    return 'demo://ai-upload-local'
  }
  await ensureInitReady()
  owner.assertActive()
  let link = ''
  try {
    const res = await postJson(AI_BRIDGE_PATHS.upload, {
      token: token.value,
      blade_auth: bladeAuth.value,
      file_name: prepared.uploadName,
      file_content: '',
      file_base64: prepared.fileBase64,
      file_mime: prepared.fileMime
    })
    const data = unwrapApiData(res)
    link = data?.link || data?.data?.link || ''
  } catch (error) {
    if (owner.disposed || error instanceof UnconfirmedAiDelivery) throw error
    const invokeRes = await tryInvokeAiUpload({
      token: token.value,
      bladeAuth: bladeAuth.value,
      fileName: prepared.uploadName,
      fileBase64: prepared.fileBase64,
      fileMime: prepared.fileMime
    })
    const data = unwrapApiData(invokeRes)
    link = data?.link || data?.data?.link || ''
  }
  if (!link) throw new Error(t('ai.error.uploadFailed'))
  return link
}

const handleUploadFiles = async (files) => {
  if (!files?.length || uploadingFile.value) return
  const owner = bridge
  uploadingFile.value = true
  try {
    const prepared = await prepareAiUploadFiles(files)
    owner.assertActive()
    const link = await uploadPreparedPayload(prepared)
    if (owner.disposed) return
    attachment.value = {
      name: prepared.displayName,
      url: link,
      converted: prepared.converted,
      charCount: prepared.charCount,
      warning: prepared.warning
    }
    if (prepared.warning) {
      showToast(prepared.warning, 'warn')
    } else if (prepared.converted) {
      showToast(tf('ai.toast.convertedFile', { name: prepared.displayName }), 'info')
    }
  } catch (error) {
    if (!owner.disposed) {
      showToast(String(error?.message || error), 'error')
    }
  } finally {
    if (!owner.disposed) uploadingFile.value = false
  }
}

const finalizeSessionMessage = (targetSession, assistantMsg) => {
  assistantMsg.runtimeStreaming = false
  assistantMsg.content = compactDisplayText(normalizeMathText(assistantMsg.content))
  assistantMsg.thinking = compactDisplayText(assistantMsg.thinking)
  assistantMsg.streamCarry = ''
  assistantMsg.thinkStreamMode = false
  assistantMsg.renderMode = detectRenderMode(assistantMsg.role, assistantMsg.content)
  assistantMsg.isStreaming = false
  assistantMsg.progress = ''
  if (targetSession) {
    targetSession.updatedAt = Date.now()
    if (targetSession.id === activeSessionId.value) {
      syncMessagesToActiveSession(true)
    } else {
      const last = targetSession.messages?.[targetSession.messages.length - 1]
      if (last) targetSession.preview = String(last.content || '').slice(0, 80)
    }
  }
  saveLocalHistory(false)
}

const sendMessage = async (overrideText = '', overrideAttachment = null) => {
  const rawText = typeof overrideText === 'string' && overrideText.trim()
    ? overrideText.trim()
    : input.value.trim()
  const pendingAttachment = overrideAttachment || attachment.value
  if (initStatus.value !== 'success' || (!rawText && !pendingAttachment)) return
  if (isCurrentSessionRunning.value) return

  const owner = bridge
  resetStreamStats()
  let fallbackStarted = false

  // 锁定目标会话，确保切去别的会话时本流在后台精准写回原会话
  let targetSession = findSession(activeSessionId.value)
  if (!targetSession) {
    await startNewSession()
    if (owner.disposed) return
    targetSession = findSession(activeSessionId.value)
  }
  const sessionKey = targetSession.id
  // 立即占位锁定该会话，阻止在 ensureInitReady / 长文本上传窗口内双击重发
  const prepEpoch = reserveSessionRun(sessionKey)

  if (!overrideText) input.value = ''
  if (!overrideAttachment) attachment.value = null

  const userMessage = makeMessage('user', rawText || t('ai.default.analyzeContent'), {
    file: pendingAttachment ? { name: pendingAttachment.name, url: pendingAttachment.url } : null
  })
  targetSession.messages.push(userMessage)
  targetSession.updatedAt = Date.now()
  if (targetSession.id === activeSessionId.value) {
    messages.value = targetSession.messages
  }

  const assistantMsg = reactive(
    makeMessage('assistant', '', {
      isStreaming: true,
      runtimeStreaming: true,
      thinking: '',
      progress: '',
      modelUsed: selectedModel.value,
      networkMode: networkMode.value,
      showThinking: isDeepSeekModel(selectedModel.value),
      thinkStreamMode: false,
      streamCarry: '',
      audioUrl: '',
      audioDurationSec: 0,
      audioCollecting: enableAudio.value
    })
  )
  targetSession.messages.push(assistantMsg)
  syncMessagesToActiveSession(true)
  forceScrollToBottom()

  const requestModel = selectedModel.value
  const requestNetworkMode = networkMode.value
  const requestAudio = enableAudio.value

  try {
    if (isTestAccountSession()) {
      const demoReply = buildTestAccountAiReply(t)
      await appendTextWithTyping(assistantMsg, demoReply, sessionKey)
      return
    }

    await ensureInitReady()
    if (!isRunCurrent(sessionKey, prepEpoch)) return
    ensureModelSelection()
    targetSession = await ensureActiveSession(targetSession)
    owner.assertActive()
    if (!isRunCurrent(sessionKey, prepEpoch)) return

    // 超长文本（>= 8,000 字）自动升级为 .txt 附件，显著提速且避免云端历史记录膨胀
    let effectiveAttachmentUrl = pendingAttachment?.url || ''
    let effectiveQuestion =
      rawText || (pendingAttachment ? t('ai.default.analyzeFile') : t('ai.default.question'))
    if (!effectiveAttachmentUrl && rawText.length >= AI_AUTO_FILE_THRESHOLD) {
      assistantMsg.progress = t('ai.longText.packing')
      const packed = buildLongTextUploadPayload(rawText)
      effectiveAttachmentUrl = await uploadPreparedPayload(packed)
      owner.assertActive()
      if (!isRunCurrent(sessionKey, prepEpoch)) return
      effectiveQuestion = t('ai.longText.prompt')
      assistantMsg.progress = ''
    }

    let effectiveModel = requestModel
    const payload = {
      token: token.value,
      blade_auth: bladeAuth.value,
      question: effectiveQuestion,
      model: effectiveModel,
      session_id: targetSession.remoteSessionId || '',
      user_attachment: effectiveAttachmentUrl,
      network_mode: effectiveAttachmentUrl ? 'direct' : requestNetworkMode,
      enable_audio: requestAudio
    }

    const modelCandidates = buildModelCandidates(requestModel)
    let streamOk = false
    let streamAborted = false
    let streamError = null
    for (const modelCandidate of modelCandidates) {
      owner.assertActive()
      payload.model = modelCandidate
      effectiveModel = modelCandidate
      try {
        const res = await streamChatResponse(payload, assistantMsg, {
          sessionKey,
          onSession: (sid) => {
            if (targetSession && !targetSession.remoteSessionId) {
              targetSession.remoteSessionId = sid
            }
          },
          onTextDone: () => {
            // 文字刚完成立即结束流式态，解锁输入与展示操作栏；语音在后台异步收齐后无缝挂出
            if (!owner.disposed) {
              assistantMsg.runtimeStreaming = false
              assistantMsg.isStreaming = false
              assistantMsg.content = compactDisplayText(normalizeMathText(assistantMsg.content))
              assistantMsg.thinking = compactDisplayText(assistantMsg.thinking)
              assistantMsg.renderMode = detectRenderMode(assistantMsg.role, assistantMsg.content)
              targetSession.updatedAt = Date.now()
              saveLocalHistory(false)
            }
          }
        })
        if (owner.disposed) return
        if (res?.aborted) {
          streamAborted = true
          break
        }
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

    if (streamAborted) return
    if (!streamOk) {
      if (isIllegalModelError(streamError)) {
        throw new Error(t('ai.error.modelUnsupported'))
      }
      throw streamError || new Error(t('ai.error.streamRequestFailed'))
    }

    if (
      selectedModel.value === requestModel &&
      selectedModel.value !== effectiveModel &&
      targetSession.id === activeSessionId.value
    ) {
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
      const retryRes = await streamChatResponse(payload, assistantMsg, {
        sessionKey,
        onSession: (sid) => {
          if (targetSession && !targetSession.remoteSessionId) {
            targetSession.remoteSessionId = sid
          }
        }
      })
      if (retryRes?.aborted) return
      if (isAiUnauthorizedText(assistantMsg.content) || isAiUnauthorizedText(assistantMsg.progress)) {
        throw new Error(t('ai.error.authFailed'))
      }
    }

    owner.assertActive()
    if (!assistantMsg.content.trim()) {
      fallbackStarted = true
      const fallbackEpoch = reserveSessionRun(sessionKey)
      try {
        const fallback = await fallbackChatRequest({
          token: token.value,
          bladeAuth: bladeAuth.value,
          question: payload.question,
          model: effectiveModel,
          session_id: payload.session_id,
          user_attachment: payload.user_attachment
        })
        if (owner.disposed || !isRunCurrent(sessionKey, fallbackEpoch)) return
        streamStats.value.fallback = true
        streamStats.value.lastEvent = 'fallback'
        if (fallback) {
          await appendTextWithTyping(assistantMsg, fallback, sessionKey)
        } else {
          assistantMsg.content = t('ai.error.noValidAnswer')
        }
      } finally {
        releaseSessionRun(sessionKey, fallbackEpoch)
      }
    }
  } catch (error) {
    if (owner.disposed) return
    if (error?.name === 'AbortError') return
    if (assistantMsg.content.trim()) return
    if (!targetSession || fallbackStarted || error instanceof UnconfirmedAiDelivery) {
      assistantMsg.content = tf('ai.error.sendFailed', { msg: String(error?.message || error) })
      return
    }
    const errFallbackEpoch = reserveSessionRun(sessionKey)
    try {
      const fallbackCandidates = buildModelCandidates(requestModel)
      const fallbackModel =
        fallbackCandidates.find((item) => availableModelSet.value.has(normalizeModelValue(item))) ||
        fallbackCandidates[0] ||
        'qwen-max'
      const fallback = await fallbackChatRequest({
        token: token.value,
        bladeAuth: bladeAuth.value,
        question: rawText || t('ai.default.question'),
        model: fallbackModel,
        session_id: targetSession?.remoteSessionId || '',
        user_attachment: pendingAttachment?.url || ''
      })
      if (owner.disposed || !isRunCurrent(sessionKey, errFallbackEpoch)) return
      streamStats.value.fallback = true
      streamStats.value.lastEvent = 'fallback-error'
      if (fallback) {
        await appendTextWithTyping(assistantMsg, fallback, sessionKey)
      } else {
        assistantMsg.content = tf('ai.error.sendFailed', { msg: String(error?.message || error) })
      }
    } catch (fallbackError) {
      assistantMsg.content = tf('ai.error.sendFailed', {
        msg: String(fallbackError?.message || fallbackError)
      })
    } finally {
      releaseSessionRun(sessionKey, errFallbackEpoch)
    }
  } finally {
    releaseSessionRun(sessionKey, prepEpoch)
    if (!owner.disposed) {
      assistantMsg.audioCollecting = false
      finalizeSessionMessage(targetSession, assistantMsg)
    }
  }
}

const stopCurrentGeneration = () => {
  const sid = activeSessionId.value
  if (!sid) return
  abortSessionStream(sid)
  const target = findSession(sid)
  const last = target?.messages?.[target.messages.length - 1]
  if (last && last.role === 'assistant' && last.isStreaming) {
    last.audioCollecting = false
    if (!last.content.trim()) last.content = t('ai.stopped')
    finalizeSessionMessage(target, last)
  }
}

const handleRegenerate = (assistantMsg) => {
  if (isCurrentSessionRunning.value || initStatus.value !== 'success') return
  const list = messages.value
  const idx = list.findIndex((m) => m.id === assistantMsg.id)
  if (idx <= 0) return
  let prevUserText = ''
  let prevUserFile = null
  for (let i = idx - 1; i >= 0; i -= 1) {
    if (list[i].role === 'user') {
      prevUserText = String(list[i].content || '').trim()
      prevUserFile = list[i].file || null
      break
    }
  }
  if (!prevUserText && !prevUserFile) return
  void sendMessage(prevUserText, prevUserFile)
}

const handleCompactMemory = () => {
  if (isCurrentSessionRunning.value || initStatus.value !== 'success') return
  const compactPrompt = t('ai.compactMemory.prompt')
  void sendMessage(compactPrompt)
}

const handlePickQuickPrompt = (promptText) => {
  if (initStatus.value !== 'success' || isCurrentSessionRunning.value) return
  void sendMessage(promptText)
}

const sendStudyPrompt = (question) => {
  if (!props.studyPlan || !question || initStatus.value !== 'success' || isCurrentSessionRunning.value) return
  attachment.value = null
  emit('clear-study-plan')
  void sendMessage(question)
}

const handleSelectSession = async (id) => {
  await selectSession(id)
  if (isMobileViewport.value) {
    sidebarOpen.value = false
  }
}

const handleNewSession = async () => {
  await startNewSession()
  if (isMobileViewport.value) {
    sidebarOpen.value = false
  }
  nextTick(() => composerRef.value?.focus())
}

const handleRenameSession = async (id, title) => {
  try {
    await renameSession(id, title)
    showToast(t('ai.toast.renamed'), 'info')
  } catch (error) {
    showToast(tf('ai.toast.renameFailed', { msg: String(error?.message || error) }), 'error')
  }
}

const beginHeaderRename = async () => {
  if (!activeSession.value) return
  editingHeaderTitle.value = true
  headerTitleDraft.value = activeSessionTitle.value
  await nextTick()
  headerTitleInput.value?.focus()
  headerTitleInput.value?.select()
}

const commitHeaderRename = () => {
  const next = headerTitleDraft.value.trim()
  editingHeaderTitle.value = false
  if (!activeSession.value || !next || next === activeSessionTitle.value) return
  void handleRenameSession(activeSession.value.id, next)
}

const cancelHeaderRename = () => {
  editingHeaderTitle.value = false
}

const revokeAllAudioUrls = () => {
  stopAllAiAudio()
  for (const s of sessions.value || []) {
    for (const m of s.messages || []) {
      if (m.audioUrl) {
        revokeAudioUrl(m.audioUrl)
        m.audioUrl = ''
      }
    }
  }
}

watch(normalizedModelOptions, ensureModelSelection, { immediate: true })
watch(
  () => messages.value.length,
  () => {
    syncMessagesToActiveSession(false)
    saveLocalHistory(false)
    syncAutoScroll()
  }
)

watch(sidebarOpen, (open) => {
  historyOpen.value = open
  if (open && props.studyPlan && isMobileViewport.value) emit('clear-study-plan')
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

watch(
  historyKey,
  () => {
    revokeAllAudioUrls()
    bridge.dispose()
    abortActiveStream()
    bridge = createAiBridge()
    pendingInit = null
    token.value = ''
    bladeAuth.value = ''
    input.value = ''
    attachment.value = null
    resetStreamStats()
    void restoreSessions()
  },
  { flush: 'sync' }
)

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
  window.clearTimeout(toastTimer)
  revokeAllAudioUrls()
  bridge.dispose()
  invalidateSessions()
  abortActiveStream()
  disposeViewportHooks()
})
</script>

<template src="../templates/views/AiChatView.html"></template>

<style src="../styles/views/AiChatView.scoped.css" scoped></style>
