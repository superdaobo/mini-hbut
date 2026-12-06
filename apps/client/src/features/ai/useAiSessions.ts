/**
 * AI 助手会话管理组合式函数（本地历史缓存 + 远端会话拉取/合并/切换/新建/删除）。
 * 从 AiChatView.vue 抽离以降低单文件复杂度。
 */
import { computed, ref, type Ref } from 'vue'
import { isTestAccountSession } from '../../utils/test_account.js'
import { AI_BRIDGE_PATHS, DEFAULT_WELCOME, makeMessage, makeSession } from './chat-model.js'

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

  const findSession = (id: string) => sessions.value.find((item) => item.id === id)

  const saveLocalHistory = () => {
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
    let parsed: any = null
    try {
      parsed = JSON.parse(localStorage.getItem(historyKey.value) || 'null')
    } catch {
      parsed = null
    }
    if (parsed && Array.isArray(parsed.sessions) && parsed.sessions.length) {
      sessions.value = parsed.sessions.map((item: any) => makeSession(item))
      activeSessionId.value = parsed.activeSessionId || sessions.value[0].id
      const active = findSession(activeSessionId.value) || sessions.value[0]
      activeSessionId.value = active.id
      messages.value = active.messages || [makeMessage('assistant', t('ai.welcome'))]
      return
    }
    const session = makeSession()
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
    await ensureInitReady()
    const resp = await postJson(AI_BRIDGE_PATHS.sessionNew, {
      token: token.value,
      blade_auth: bladeAuth.value
    })
    const data = unwrapApiData(resp)
    const sessionId = data?.session_id || resp?.session_id
    if (!sessionId) {
      throw new Error(t('ai.error.noSessionId'))
    }
    return sessionId
  }

  const loadSessionMessagesFromRemote = async (session: any, force = false) => {
    if (!session?.remoteSessionId) return
    if (session.loaded && !force) return
    await ensureInitReady()
    try {
      const resp = await postJson(AI_BRIDGE_PATHS.sessionMessages, {
        token: token.value,
        blade_auth: bladeAuth.value,
        session_id: session.remoteSessionId
      })
      const data = unwrapApiData(resp)
      const list = data?.messages || []
      if (Array.isArray(list) && list.length) {
        session.messages = list.map((item: any) =>
          makeMessage(item.role === 'user' ? 'user' : 'assistant', item.content || '', {
            createdAt: Number(item.timestamp || Date.now())
          })
        )
        session.loaded = true
        const latest = [...session.messages].reverse().find((m: any) => m.content?.trim())
        if (latest) {
          session.preview = latest.content.slice(0, 120)
        }
      }
      if (session.id === activeSessionId.value) {
        messages.value = session.messages
        snapToLatest()
      }
      saveLocalHistory()
    } catch (error) {
      if (isDebug) {
        console.debug('[AI] failed to load session messages:', error)
      }
    }
  }

  const syncRemoteHistory = async () => {
    if (isTestAccountSession()) return
    await ensureInitReady()
    const resp = await postJson(AI_BRIDGE_PATHS.sessionHistory, {
      token: token.value,
      blade_auth: bladeAuth.value,
      current: 1,
      size: 50
    })
    const data = unwrapApiData(resp)
    const remoteSessions = Array.isArray(data?.sessions) ? data.sessions : []

    // 首页结果不代表完整远程历史，保留没有出现在这一页的本地会话。
    const remoteIds = new Set(remoteSessions.map((item: any) => item.session_id).filter(Boolean))
    const localOnly = sessions.value.filter((item) => !remoteIds.has(item.remoteSessionId))
    const merged = remoteSessions.map((remoteItem: any) => {
      const existing = sessions.value.find((s) => s.remoteSessionId === remoteItem.session_id)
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
      const remoteSessionId = await createRemoteSession().catch(() => '')
      sessions.value = [makeSession({ remoteSessionId })]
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
    messages.value = target.messages || [makeMessage('assistant', DEFAULT_WELCOME)]
    snapToLatest()
    historyOpen.value = false
    saveLocalHistory()
    await loadSessionMessagesFromRemote(target, false)
  }

  const startNewSession = async () => {
    let remoteSessionId = ''
    try {
      remoteSessionId = await createRemoteSession()
    } catch {
      // 允许离线新建本地会话
    }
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
    const sessionId = pendingDeleteSessionId.value
    const idx = sessions.value.findIndex((item) => item.id === sessionId)
    if (idx < 0) {
      deleteConfirmVisible.value = false
      pendingDeleteSessionId.value = ''
      return
    }
    deleteConfirmLoading.value = true
    deleteConfirmError.value = ''
    const target = sessions.value[idx]
    try {
      if (target.remoteSessionId) {
        await ensureInitReady()
        await postJson(AI_BRIDGE_PATHS.sessionDelete, {
          token: token.value,
          blade_auth: bladeAuth.value,
          session_id: target.remoteSessionId
        })
      }
    } catch (error) {
      deleteConfirmError.value = tf('ai.error.remoteDeleteFailed', { msg: String(error) })
      deleteConfirmLoading.value = false
      return
    }
    const wasActive = sessions.value[idx].id === activeSessionId.value
    sessions.value.splice(idx, 1)
    if (!sessions.value.length) {
      sessions.value = [makeSession()]
    }
    if (wasActive) {
      activeSessionId.value = sessions.value[0].id
      messages.value = sessions.value[0].messages
      snapToLatest()
    }
    saveLocalHistory()
    deleteConfirmLoading.value = false
    deleteConfirmVisible.value = false
    pendingDeleteSessionId.value = ''
  }

  const ensureActiveSession = async (active: any) => {
    let current = active
    if (!current) {
      await startNewSession()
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
