import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeMessage, makeSession } from './chat-model.js'

describe('AI chat IDs', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('generates distinct IDs with 128-bit random suffixes for new messages and sessions', () => {
    const messages = [makeMessage('user', 'first message'), makeMessage('user', 'second message')]
    const sessions = [makeSession(), makeSession()]

    for (const message of messages) expect(message.id).toMatch(/^msg_\d+_[0-9a-f]{32}$/)
    for (const session of sessions) expect(session.id).toMatch(/^local_\d+_[0-9a-f]{32}$/)
    expect(messages[0].id).not.toBe(messages[1].id)
    expect(sessions[0].id).not.toBe(sessions[1].id)
  })

  it('preserves cached message and session IDs and the associated remote session ID', () => {
    const message = { id: 'msg_1796540000000_abcdef', role: 'user', content: 'cached message' }
    const session = makeSession({
      id: 'local_1796540000000_fedcba',
      remoteSessionId: 'existing-session',
      messages: [message],
    })

    expect(session.id).toBe('local_1796540000000_fedcba')
    expect(session.remoteSessionId).toBe('existing-session')
    expect(session.messages[0]).toMatchObject(message)
  })

  it('falls back safely without throwing when Web Crypto getRandomValues is unavailable', () => {
    vi.stubGlobal('crypto', {})
    const first = makeMessage('user', 'fallback 1')
    const second = makeMessage('user', 'fallback 2')
    const session = makeSession()

    expect(first.id).toMatch(/^msg_\d+_[0-9a-f]+$/)
    expect(second.id).toMatch(/^msg_\d+_[0-9a-f]+$/)
    expect(session.id).toMatch(/^local_\d+_[0-9a-f]+$/)
    expect(first.id).not.toBe(second.id)
  })
})
