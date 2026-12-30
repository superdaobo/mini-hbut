/**
 * AI 助手会话管理组合式函数（本地历史缓存 + 远端全量分页、搜索、重命名、新建与删除）。
 */
import { computed, ref, type Ref } from 'vue'
import { isTestAccountSession } from '../../utils/test_account.js'
import {
  AI_BRIDGE_PATHS,
  decodeHtmlEntities,
  makeMessage,
  makeSession,
  stripLegacyAiPrefix
} from './chat-model.js'

const MAX_LOCAL_SESSIONS = 300
const REMOTE_PAGE_SIZE = 100

export interface AiSessionsOptions {
  getStudentId: () => string | undefined
  token: Ref<string>
  bladeAuth: Ref<string>
  messages: Ref<any[]>
  t: (key: string) => string
  tf: (key: string, params?: Record<string, unknown>) => string
  ensureInitReady: () => Promise<void>
  postJson: (path: string, body: Record<string, any>) => Promise<any>
  unwrapApiData: (payload: any) => any
  snapToLatest: () => void
  onBeforeDeleteSession?: (session: any) => void
  isDebug?: boolean
}

const cleanTitle = (raw: unknown, fallback: string) => {
  const cleaned = stripLegacyAiPrefix(String(raw || '')).trim()
  return cleaned || fallback
}

const serializeSessionForLocal = (session: any, keepMessages: boolean) => ({
  id: session.id,
  remoteSessionId: session.remoteSessionId || '',
  title: session.title || '新对话',
  preview: session.preview || '',
  updatedAt: Number(session.updatedAt || Date.now()),
  loaded: keepMessages ? Boolean(session.loaded) : false,
  messages: keepMessages
    ? (Array.isArray(session.messages) ? session.messages.slice(-120) : []).map((msg: any) => ({
        ...msg,
        runtimeStreaming: false,
        isStreaming: false,
        audioCollecting: false,
        // blob: URL 仅本次生命周期有效，不落盘
        audioUrl: ''
      }))
    : []
})

export function useAiSessions(options: AiSessionsOptions) {
  const {
    getStudentId,
    token,
    bladeAuth,
    messages,
    t,
    tf,
    ensureInitReady,
    postJson,
    unwrapApiData,
    snapToLatest,
    onBeforeDeleteSession,
    isDebug = false
  } = options

  const historyOpen = ref(false)
  const sessions = ref<any[]>([])
  const activeSessionId = ref('')
  const deleteConfirmVisible = ref(false)
  const deleteConfirmLoading = ref(false)
  const deleteConfirmError = ref('')
  const pendingDeleteSessionId = ref('')

  // 云端总数、分页与搜索态
  const remoteTotal = ref(0)
  const remotePage = ref(1)
  const remotePages = ref(1)
  const loadingMoreHistory = ref(false)
  const searchQuery = ref('')
  const searchingRemote = ref(false)
  const searchResults = ref<any[] | null>(null)

  const hasMoreRemote = computed(() => remotePage.value < remotePages.value)
  const totalConversationCount = computed(() => Math.max(remoteTotal.value, sessions.value.length))

  const historyKey = computed(() => `hbu_ai_history_v2_${getStudentId() || 'guest'}`)
  let owner = historyKey.value
  let generation = 0
  let historyRequest = 0
  let searchRequest = 0
  let messageRequest = 0
  const remoteMessageLoadSeq = new Map<string, number>()
  const isCurrent = (version: number) => version === generation && owner === historyKey.value

  const invalidateSessions = () => {
    generation++
    historyRequest++
    searchRequest++
    owner = ''
    remoteMessageLoadSeq.clear()
    historyOpen.value = false
    deleteConfirmVisible.value = false
    deleteConfirmLoading.value = false
    deleteConfirmError.value = ''
    pendingDeleteSessionId.value = ''
    remoteTotal.value = 0
    remotePage.value = 1
    remotePages.value = 1
    loadingMoreHistory.value = false
    searchQuery.value = ''
    searchingRemote.value = false
    searchResults.value = null
  }

  const findSession = (id: string) => sessions.value.find((item) => item.id === id)

  const saveLocalHistory = (touchUpdatedAt = false) => {
    if (owner !== historyKey.value) return
    try {
      const active = findSession(activeSessionId.value)
      if (active) {
        // 保持数组引用不断开，仅在 serializeSessionForLocal 落盘时截取最近 200 条
        active.messages = messages.value
        if (touchUpdatedAt) {
          active.updatedAt = Date.now()
        }
        const firstUser = active.messages.find((m: any) => m.role === 'user' && m.content?.trim())
        if (firstUser && (!active.title || active.title === t('ai.default.title') || active.title === '新对话')) {
          active.title = firstUser.content.trim().slice(0, 28)
        }
        const latest = [...active.messages].reverse().find((m: any) => m.content?.trim())
        active.preview = latest?.content?.slice(0, 120) || active.preview
      }
      // 保留最近 20 个会话的本地消息体，更早会话只存元信息防止 localStorage 触及 5MB 配额
      const compactList = sessions.value.slice(0, MAX_LOCAL_SESSIONS).map((item, idx) =>
        serializeSessionForLocal(item, idx < 20 || item.id === activeSessionId.value)
      )
      localStorage.setItem(
        historyKey.value,
        JSON.stringify({
          activeSessionId: activeSessionId.value,
          remoteTotal: remoteTotal.value,
          sessions: compactList
        })
      )
    } catch {
      // ignore cache failure
    }
  }

  const loadLocalHistory = () => {
    invalidateSessions()
    owner = historyKey.value
    let parsed: any = null
    try {
      parsed = JSON.parse(localStorage.getItem(historyKey.value) || 'null')
    } catch {
      parsed = null
    }
    if (typeof parsed?.remoteTotal === 'number' && parsed.remoteTotal > 0) {
      remoteTotal.value = parsed.remoteTotal
    }
    const valid = Array.isArray(parsed?.sessions)
      ? parsed.sessions.filter((item: unknown) => item && typeof item === 'object' && !Array.isArray(item))
      : []
    if (valid.length) {
      sessions.value = valid.slice(0, MAX_LOCAL_SESSIONS).map((item: any) =>
        makeSession({
          ...item,
          title: cleanTitle(item.title, t('ai.default.title')),
          preview: stripLegacyAiPrefix(String(item.preview || '')),
          messages: Array.isArray(item.messages)
            ? item.messages.slice(-200).map((message: any) => ({ ...message, runtimeStreaming: false }))
            : []
        })
      )
      activeSessionId.value = parsed.activeSessionId || sessions.value[0].id
      const active = findSession(activeSessionId.value) || sessions.value[0]
      activeSessionId.value = active.id
      messages.value = active.messages || [makeMessage('assistant', t('ai.welcome'))]
      return
    }
    const session = makeSession({ messages: [makeMessage('assistant', t('ai.welcome'))] })
    sessions.value = [session]
    activeSessionId.value = session.id
    messages.value = session.messages
  }

  const syncMessagesToActiveSession = (touchUpdatedAt = false) => {
    const active = findSession(activeSessionId.value)
    if (!active) return
    active.messages = messages.value
    if (touchUpdatedAt) {
      active.updatedAt = Date.now()
    }
  }

  const createRemoteSession = async () => {
    if (isTestAccountSession()) return ''
    const version = generation
    await ensureInitReady()
    if (!isCurrent(version)) return ''
    const resp = await postJson(AI_BRIDGE_PATHS.sessionNew, {
      token: token.value,
      blade_auth: bladeAuth.value
    })
    if (!isCurrent(version)) return ''
    const data = unwrapApiData(resp)
    const sessionId = data?.session_id || resp?.session_id
    if (!sessionId) {
      throw new Error(t('ai.error.noSessionId'))
    }
    return sessionId
  }

  const loadSessionMessagesFromRemote = async (session: any, force = false) => {
    if (!session?.remoteSessionId || isTestAccountSession()) return
    const version = generation
    if (session.loaded && !force) return
    const loadSeq = ++messageRequest
    remoteMessageLoadSeq.set(session.id, loadSeq)
    const beforeCount = Array.isArray(session.messages) ? session.messages.length : 0
    try {
      await ensureInitReady()
      if (!isCurrent(version) || remoteMessageLoadSeq.get(session.id) !== loadSeq) return
      const resp = await postJson(AI_BRIDGE_PATHS.sessionMessages, {
        token: token.value,
        blade_auth: bladeAuth.value,
        session_id: session.remoteSessionId
      })
      if (!isCurrent(version) || remoteMessageLoadSeq.get(session.id) !== loadSeq) return
      const currentSession = findSession(session.id)
      if (!currentSession) return
      const currentMessages = Array.isArray(currentSession.messages) ? currentSession.messages : []
      // 拉取期间用户已在该会话发送新消息或正在流式输出时，不以远端旧列表覆盖本地状态
      if (
        currentMessages.some((m: any) => m?.isStreaming) ||
        currentMessages.length > beforeCount
      ) {
        return
      }
      const data = unwrapApiData(resp)
      const list = data?.messages || []
      if (Array.isArray(list) && list.length) {
        currentSession.messages = list.map((item: any) => {
          const isUser = item.role === 'user'
          const content = isUser
            ? stripLegacyAiPrefix(String(item.content || ''))
            : decodeHtmlEntities(String(item.content || ''))
          return makeMessage(isUser ? 'user' : 'assistant', content, {
            createdAt: Number(item.timestamp || Date.now()),
            modelUsed: item.model || ''
          })
        })
        currentSession.loaded = true
        const latest = [...currentSession.messages].reverse().find((m: any) => m.content?.trim())
        if (latest) {
          currentSession.preview = latest.content.slice(0, 120)
        }
      }
      if (currentSession.id === activeSessionId.value) {
        messages.value = currentSession.messages
        snapToLatest()
      }
      saveLocalHistory()
    } catch {
      if (isDebug && isCurrent(version)) console.debug('[AI] using cached messages')
    } finally {
      if (isCurrent(version) && remoteMessageLoadSeq.get(session.id) === loadSeq) {
        remoteMessageLoadSeq.delete(session.id)
      }
    }
  }

  const mergeRemotePageIntoSessions = (remoteSessions: any[]) => {
    const remoteIds = new Set(remoteSessions.map((item: any) => item.session_id).filter(Boolean))
    const localOnly = sessions.value.filter((item) => !remoteIds.has(item.remoteSessionId))
    const merged = remoteSessions.map((remoteItem: any) => {
      const existing = sessions.value.find((s) => s.remoteSessionId === remoteItem.session_id)
      // Preserve live Vue message references while an incremental response is being typed.
      if (existing?.messages?.some((message: any) => message.isStreaming)) return existing
      const cleanedTitle = cleanTitle(remoteItem.title, existing?.title || t('ai.default.title'))
      const cleanedPreview = stripLegacyAiPrefix(String(remoteItem.preview || '')) || existing?.preview || ''
      return makeSession({
        id: existing?.id || `remote_${remoteItem.session_id}`,
        remoteSessionId: remoteItem.session_id,
        title: cleanedTitle,
        preview: cleanedPreview,
        updatedAt: Number(remoteItem.updated_at || existing?.updatedAt || Date.now()),
        messages: existing?.messages,
        loaded: existing?.loaded || false
      })
    })
    sessions.value = [...merged, ...localOnly]
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
      .slice(0, MAX_LOCAL_SESSIONS)
  }

  const syncRemoteHistory = async () => {
    if (isTestAccountSession()) return
    const version = generation
    const request = ++historyRequest
    await ensureInitReady()
    if (!isCurrent(version) || request !== historyRequest) return
    const resp = await postJson(AI_BRIDGE_PATHS.sessionHistory, {
      token: token.value,
      blade_auth: bladeAuth.value,
      current: 1,
      size: REMOTE_PAGE_SIZE
    })
    if (!isCurrent(version) || request !== historyRequest) return
    const data = unwrapApiData(resp)
    const remoteSessions = Array.isArray(data?.sessions)
      ? data.sessions.filter((item: any) => typeof item?.session_id === 'string' && item.session_id.trim())
      : []

    if (typeof data?.total === 'number') remoteTotal.value = data.total
    remotePage.value = Number(data?.current || 1)
    remotePages.value = Math.max(1, Number(data?.pages || 1))

    mergeRemotePageIntoSessions(remoteSessions)

    if (!sessions.value.length) {
      sessions.value = [makeSession()]
    }

    const stillActive = findSession(activeSessionId.value)
    if (!stillActive) {
      activeSessionId.value = sessions.value[0].id
    }
    const active = findSession(activeSessionId.value) || sessions.value[0]
    activeSessionId.value = active.id
    messages.value = active.messages
    snapToLatest()
    saveLocalHistory()
    await loadSessionMessagesFromRemote(active, false)
  }

  const loadMoreRemoteHistory = async () => {
    if (isTestAccountSession() || loadingMoreHistory.value || !hasMoreRemote.value) return
    const version = generation
    const nextPage = remotePage.value + 1
    loadingMoreHistory.value = true
    try {
      await ensureInitReady()
      if (!isCurrent(version)) return
      const resp = await postJson(AI_BRIDGE_PATHS.sessionHistory, {
        token: token.value,
        blade_auth: bladeAuth.value,
        current: nextPage,
        size: REMOTE_PAGE_SIZE
      })
      if (!isCurrent(version)) return
      const data = unwrapApiData(resp)
      const remoteSessions = Array.isArray(data?.sessions)
        ? data.sessions.filter((item: any) => typeof item?.session_id === 'string' && item.session_id.trim())
        : []
      if (typeof data?.total === 'number') remoteTotal.value = data.total
      remotePage.value = Number(data?.current || nextPage)
      remotePages.value = Math.max(remotePages.value, Number(data?.pages || nextPage))
      mergeRemotePageIntoSessions(remoteSessions)
      saveLocalHistory()
    } catch {
      if (isDebug && isCurrent(version)) console.debug('[AI] loadMoreRemoteHistory failed')
    } finally {
      if (isCurrent(version)) loadingMoreHistory.value = false
    }
  }

  const searchRemoteHistory = async (keyword: string) => {
    const trimmed = String(keyword || '').trim()
    searchQuery.value = keyword
    if (!trimmed) {
      searchResults.value = null
      searchingRemote.value = false
      return
    }
    const lower = trimmed.toLowerCase()
    const localMatched = sessions.value.filter(
      (s) =>
        String(s.title || '').toLowerCase().includes(lower) ||
        String(s.preview || '').toLowerCase().includes(lower)
    )
    searchResults.value = localMatched
    if (isTestAccountSession()) return
    const version = generation
    const reqId = ++searchRequest
    searchingRemote.value = true
    try {
      await ensureInitReady()
      if (!isCurrent(version) || reqId !== searchRequest) return
      const resp = await postJson(AI_BRIDGE_PATHS.sessionHistory, {
        token: token.value,
        blade_auth: bladeAuth.value,
        current: 1,
        size: 50,
        ask: trimmed
      })
      if (!isCurrent(version) || reqId !== searchRequest) return
      const data = unwrapApiData(resp)
      const remoteList = Array.isArray(data?.sessions) ? data.sessions : []
      if (remoteList.length) {
        mergeRemotePageIntoSessions(remoteList)
        const remoteIdSet = new Set(remoteList.map((r: any) => r.session_id))
        const matched = sessions.value.filter(
          (s) =>
            remoteIdSet.has(s.remoteSessionId) ||
            String(s.title || '').toLowerCase().includes(lower) ||
            String(s.preview || '').toLowerCase().includes(lower)
        )
        searchResults.value = matched
      }
    } catch {
      // 远端搜索失败时静默保留本地过滤结果
    } finally {
      if (isCurrent(version) && reqId === searchRequest) {
        searchingRemote.value = false
      }
    }
  }

  const renameSession = async (sessionId: string, nextTitle: string) => {
    const cleaned = String(nextTitle || '').trim()
    if (!cleaned) return false
    const target = findSession(sessionId)
    if (!target) return false
    const previous = target.title
    target.title = cleaned
    saveLocalHistory()
    if (!target.remoteSessionId || isTestAccountSession()) return true
    const version = generation
    try {
      await ensureInitReady()
      if (!isCurrent(version)) return false
      await postJson(AI_BRIDGE_PATHS.sessionRename, {
        token: token.value,
        blade_auth: bladeAuth.value,
        session_id: target.remoteSessionId,
        title: cleaned
      })
      return true
    } catch (error) {
      if (isCurrent(version)) {
        target.title = previous
        saveLocalHistory()
      }
      throw error
    }
  }

  const selectSession = async (id: string) => {
    const target = findSession(id)
    if (!target) return
    activeSessionId.value = target.id
    messages.value = target.messages || [makeMessage('assistant', t('ai.welcome'))]
    snapToLatest()
    historyOpen.value = false
    saveLocalHistory()
    await loadSessionMessagesFromRemote(target, false)
  }

  const startNewSession = async () => {
    const version = generation
    let remoteSessionId = ''
    try {
      remoteSessionId = await createRemoteSession()
    } catch {
      // 允许离线新建本地会话
    }
    if (!isCurrent(version)) return
    const session = makeSession({ remoteSessionId, messages: [makeMessage('assistant', t('ai.welcome'))] })
    sessions.value.unshift(session)
    activeSessionId.value = session.id
    messages.value = session.messages
    snapToLatest()
    historyOpen.value = false
    saveLocalHistory()
  }

  const requestDeleteSession = (sessionId: string) => {
    pendingDeleteSessionId.value = sessionId
    deleteConfirmVisible.value = true
    deleteConfirmLoading.value = false
    deleteConfirmError.value = ''
  }

  const cancelDeleteSession = () => {
    if (deleteConfirmLoading.value) return
    deleteConfirmVisible.value = false
    deleteConfirmError.value = ''
    pendingDeleteSessionId.value = ''
  }

  const deleteSessionConfirmed = async () => {
    if (deleteConfirmLoading.value) return
    const version = generation
    const sessionId = pendingDeleteSessionId.value
    const target = sessions.value.find((item) => item.id === sessionId)
    if (!target) {
      deleteConfirmVisible.value = false
      pendingDeleteSessionId.value = ''
      return
    }
    deleteConfirmLoading.value = true
    deleteConfirmError.value = ''
    try {
      if (target.remoteSessionId && !isTestAccountSession()) {
        await ensureInitReady()
        if (!isCurrent(version)) return
        await postJson(AI_BRIDGE_PATHS.sessionDelete, {
          token: token.value,
          blade_auth: bladeAuth.value,
          session_id: target.remoteSessionId
        })
      }
      if (!isCurrent(version)) return
      onBeforeDeleteSession?.(target)
      historyRequest++
      // await 期间 sessions 列表可能因远端同步重排，必须按 sessionId 重新定位下标
      const currentIdx = sessions.value.findIndex((item) => item.id === sessionId)
      const wasActive = sessionId === activeSessionId.value
      if (currentIdx >= 0) {
        sessions.value.splice(currentIdx, 1)
        if (remoteTotal.value > 0 && target.remoteSessionId) {
          remoteTotal.value = Math.max(0, remoteTotal.value - 1)
        }
      }
      if (searchResults.value) {
        searchResults.value = searchResults.value.filter((item) => item.id !== sessionId)
      }
      if (!sessions.value.length) {
        sessions.value = [makeSession({ messages: [makeMessage('assistant', t('ai.welcome'))] })]
      }
      if (wasActive || !findSession(activeSessionId.value)) {
        activeSessionId.value = sessions.value[0].id
        messages.value = sessions.value[0].messages
        snapToLatest()
      }
      saveLocalHistory()
      deleteConfirmVisible.value = false
      pendingDeleteSessionId.value = ''
    } catch (error) {
      if (isCurrent(version)) deleteConfirmError.value = tf('ai.error.remoteDeleteFailed', { msg: String(error) })
    } finally {
      if (isCurrent(version)) deleteConfirmLoading.value = false
    }
  }

  const ensureActiveSession = async (active: any) => {
    const version = generation
    let current = active
    if (!current) {
      await startNewSession()
      if (!isCurrent(version)) return null
      current = findSession(activeSessionId.value)
    }
    if (current && !current.remoteSessionId) {
      current.remoteSessionId = await createRemoteSession().catch(() => '')
    }
    return current
  }

  return {
    historyOpen,
    sessions,
    activeSessionId,
    remoteTotal,
    totalConversationCount,
    hasMoreRemote,
    loadingMoreHistory,
    searchQuery,
    searchingRemote,
    searchResults,
    deleteConfirmVisible,
    deleteConfirmLoading,
    deleteConfirmError,
    pendingDeleteSessionId,
    historyKey,
    findSession,
    saveLocalHistory,
    loadLocalHistory,
    invalidateSessions,
    syncMessagesToActiveSession,
    createRemoteSession,
    loadSessionMessagesFromRemote,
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
  }
}
