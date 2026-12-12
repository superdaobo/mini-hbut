import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { AI_BRIDGE_PATHS as paths } from './chat-model.js'
import { useAiSessions } from './useAiSessions'

const demo = vi.hoisted(() => vi.fn())
vi.mock('../../platform/native', () => ({ isTauriRuntime: () => true }))
vi.mock('../../utils/test_account.js', () => ({ isTestAccountSession: demo }))
vi.mock('../../utils/markdown.js', () => ({ renderMarkdown: String }))

const pending = () => {
  let resolve!: (value: unknown) => void
  const promise = new Promise<unknown>(accept => { resolve = accept })
  return { promise, resolve }
}

const fixtures = () => {
  const id = ref('a')
  const messages = ref<any[]>([])
  const postJson = vi.fn()
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key),
    setItem: (key: string, value: string) => store.set(key, value)
  })
  const session = useAiSessions({
    getStudentId: () => id.value, token: ref(''), bladeAuth: ref(''), messages,
    t: String, tf: String, ensureInitReady: async () => {}, postJson, unwrapApiData: value => value,
    snapToLatest: vi.fn()
  })
  const seed = (label = 'test') => {
    store.set(session.historyKey.value, JSON.stringify({
      activeSessionId: 'shared',
      sessions: [null, {
        id: 'shared', remoteSessionId: 'remote', title: label, loaded: true,
        messages: [{ role: 'assistant', content: label, runtimeStreaming: true, isStreaming: true }]
      }]
    }))
    session.loadLocalHistory()
  }
  seed()
  return { id, messages, postJson, store, session, seed }
}

describe('assistant history ownership', () => {
  beforeEach(() => demo.mockReturnValue(false))
  afterEach(() => vi.unstubAllGlobals())

  it('recovers a partial local record without resuming an interrupted typing indicator', () => {
    const { messages, session } = fixtures()
    expect(session.sessions.value).toHaveLength(1)
    expect(messages.value[0]).toMatchObject({ content: 'test', isStreaming: false, runtimeStreaming: false })
  })

  it.each(['history', 'messages', 'create', 'delete'])('drops a late %s result even for reused session IDs', async action => {
    const { id, messages, postJson, store, session, seed } = fixtures()
    const deferred = pending()
    postJson.mockReturnValueOnce(deferred.promise)
    const operation = () => {
      if (action === 'history') return session.syncRemoteHistory()
      if (action === 'messages') return session.loadSessionMessagesFromRemote(session.sessions.value[0], true)
      if (action === 'create') return session.startNewSession()
      session.requestDeleteSession('shared')
      return session.deleteSessionConfirmed()
    }
    const result = operation()
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledTimes(1))
    id.value = 'b'
    seed('second')
    const before = store.get(session.historyKey.value)
    deferred.resolve({
      session_id: 'new', sessions: [{ session_id: 'foreign' }],
      messages: [{ role: 'assistant', content: 'obsolete' }]
    })
    await result
    expect(session.sessions.value.map(item => item.id)).toEqual(['shared'])
    expect(messages.value[0].content).toBe('second')
    expect(store.get(session.historyKey.value)).toBe(before)
    expect(session.deleteConfirmVisible.value).toBe(false)
  })

  it('does not overwrite the newer reply when an earlier read finishes out of order', async () => {
    const { session, postJson, messages } = fixtures()
    const first = pending()
    const third = pending()
    const load = () => session.loadSessionMessagesFromRemote(session.sessions.value[0], true)
    postJson.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ messages: [{ content: 'second' }] })
      .mockReturnValueOnce(third.promise)
    const a = load()
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledTimes(1))
    await load()
    const c = load()
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledTimes(3))
    first.resolve({ messages: [{ content: 'first' }] })
    await a
    expect(messages.value[0].content).toBe('second')
    third.resolve({ messages: [{ content: 'third' }] })
    await c
    expect(messages.value[0].content).toBe('third')
  })

  it('does not reinsert a deleted conversation from an older history page or delete twice', async () => {
    const { session, postJson } = fixtures()
    const first = pending()
    postJson.mockReturnValueOnce(first.promise).mockResolvedValueOnce({})
    const page = session.syncRemoteHistory()
    await vi.waitFor(() => expect(postJson).toHaveBeenCalledTimes(1))
    session.requestDeleteSession('shared')
    await Promise.all([session.deleteSessionConfirmed(), session.deleteSessionConfirmed()])
    first.resolve({ sessions: [{ session_id: 'remote' }] })
    await page
    expect(postJson.mock.calls.map(call => call[0])).toEqual([paths.sessionHistory, paths.sessionDelete])
    expect(session.findSession('shared')).toBeUndefined()
    expect(session.sessions.value[0].remoteSessionId).toBe('')
  })

  it('leaves a live message reactive and attached while history is merged', async () => {
    const { session, messages, postJson } = fixtures()
    const live = messages.value[0]
    live.isStreaming = true
    postJson.mockResolvedValueOnce({ sessions: [null, { session_id: 'remote' }] })
    await session.syncRemoteHistory()
    live.content = 'new delta'
    expect(messages.value[0].content).toBe('new delta')
  })

  it('prevents history writes after disposal and skips remote data in demo mode', async () => {
    const { session, postJson, store } = fixtures()
    demo.mockReturnValue(true)
    await session.syncRemoteHistory()
    await session.loadSessionMessagesFromRemote(session.sessions.value[0], true)
    session.requestDeleteSession('shared')
    await session.deleteSessionConfirmed()
    expect(postJson).not.toHaveBeenCalled()
    session.invalidateSessions()
    store.clear()
    session.saveLocalHistory()
    expect(store.size).toBe(0)
  })
})
