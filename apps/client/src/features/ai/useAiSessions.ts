/**
 * AI 助手会话管理组合式函数（本地历史缓存 + 远端会话拉取/合并/切换/新建/删除）。
 * 从 AiChatView.vue 抽离以降低单文件复杂度。
 */
import { computed, ref, type Ref } from 'vue'
import { isTestAccountSession } from '../../utils/test_account.js'
import { AI_BRIDGE_PATHS, makeMessage, makeSession } from './chat-model.js'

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
  isDebug?: boolean
}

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
    isDebug = false
  } = options

  const historyOpen = ref(false)
  const sessions = ref<any[]>([])
  const activeSessionId = ref('')
  const deleteConfirmVisible = ref(false)
  const deleteConfirmLoading = ref(false)
  const deleteConfirmError = ref('')
  const pendingDeleteSessionId = ref('')

  const historyKey = computed(() => `hbu_ai_history_v2_${getStudentId() || 'guest'}`)
  let owner = historyKey.value
  let generation = 0
  let historyRequest = 0
  let messageRequest = 0
  const remoteMessageLoadSeq = new Map<string, number>()
  const isCurrent = (version: number) => version === generation && owner === historyKey.value
  const invalidateSessions = () => {
    generation++
    historyRequest++
    owner = ''
    remoteMessageLoadSeq.clear()
    historyOpen.value = false
    deleteConfirmVisible.value = false
    deleteConfirmLoading.value = false
    deleteConfirmError.value = ''
    pendingDeleteSessionId.value = ''
  }

  const findSession = (id: string) => sessions.value.find((item) => item.id === id)

  const saveLocalHistory = () => {
    if (owner !== historyKey.value) return
    try {
      const active = findSession(activeSessionId.value)
      if (active) {
        active.messages = messages.value.slice(-200)
        active.updatedAt = Date.now()
        const firstUser = active.messages.find((m: any) => m.role === 'user' && m.content?.trim())
        if (firstUser) active.title = firstUser.content.trim().slice(0, 20)
        const latest = [...active.messages].reverse().find((m: any) => m.content?.trim())
        active.preview = latest?.content?.slice(0, 120) || active.preview
      }
      localStorage.setItem(
        historyKey.value,
        JSON.stringify({
          activeSessionId: activeSessionId.value,
          sessions: sessions.value.slice(0, 80)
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
    const valid = Array.isArray(parsed?.sessions)
      ? parsed.sessions.filter((item: unknown) => item && typeof item === 'object' && !Array.isArray(item))
      : []
    if (valid.length) {
      sessions.value = valid.slice(0, 80).map((item: any) => makeSession({
        ...item,
        messages: Array.isArray(item.messages)
          ? item.messages.slice(-200).map((message: any) => ({ ...message, runtimeStreaming: false }))
          : []
      }))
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

  const syncMessagesToActiveSession = () => {
    const active = findSession(activeSessionId.value)
    if (!active) return
    active.messages = messages.value
    active.updatedAt = Date.now()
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
        currentSession.messages = list.map((item: any) =>
          makeMessage(item.role === 'user' ? 'user' : 'assistant', item.content || '', {
            createdAt: Number(item.timestamp || Date.now())
          })
        )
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
      size: 50
    })
    if (!isCurrent(version) || request !== historyRequest) return
    const data = unwrapApiData(resp)
    const remoteSessions = Array.isArray(data?.sessions)
      ? data.sessions.filter((item: any) => typeof item?.session_id === 'string' && item.session_id.trim())
      : []

    // 首页结果不代表完整远程历史，保留没有出现在这一页的本地会话。
    const remoteIds = new Set(remoteSessions.map((item: any) => item.session_id).filter(Boolean))
    const localOnly = sessions.value.filter((item) => !remoteIds.has(item.remoteSessionId))
    const merged = remoteSessions.map((remoteItem: any) => {
      const existing = sessions.value.find((s) => s.remoteSessionId === remoteItem.session_id)
      // Preserve live Vue message references while an incremental response is being typed.
      if (existing?.messages?.some((message: any) => message.isStreaming)) return existing
      return makeSession({
        id: existing?.id || `remote_${remoteItem.session_id}`,
        remoteSessionId: remoteItem.session_id,
        title: remoteItem.title || existing?.title || t('ai.default.title'),
        preview: remoteItem.preview || existing?.preview || '',
        updatedAt: Number(remoteItem.updated_at || existing?.updatedAt || Date.now()),
        messages: existing?.messages,
        loaded: existing?.loaded || false
      })
    })

    sessions.value = [...merged, ...localOnly]
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
      .slice(0, 80)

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
      historyRequest++
      // await 期间 sessions 列表可能因远端同步重排，必须按 sessionId 重新定位下标
      const currentIdx = sessions.value.findIndex((item) => item.id === sessionId)
      const wasActive = sessionId === activeSessionId.value
      if (currentIdx >= 0) {
        sessions.value.splice(currentIdx, 1)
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
    selectSession,
    startNewSession,
    requestDeleteSession,
    cancelDeleteSession,
    deleteSessionConfirmed,
    ensureActiveSession
  }
}
