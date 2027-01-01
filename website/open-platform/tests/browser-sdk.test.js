import test from 'node:test'
import assert from 'node:assert/strict'
import { createMiniHbutClient } from '../src/browser.js'

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

function fakeDocument(state = 'visible') {
  const listeners = new Set()
  return {
    visibilityState: state,
    addEventListener: (_type, fn) => listeners.add(fn),
    removeEventListener: (_type, fn) => listeners.delete(fn),
    emit() { for (const fn of [...listeners]) fn() },
    listenerCount: () => listeners.size
  }
}

const nativeWindow = { location: { origin: 'https://app.example' } }

test('browser channel login/logout/session and URL validation', async () => {
  const calls = []
  let navigated
  const fetcher = async (path, init) => {
    calls.push([path, init.method])
    if (path === '/auth/login') return jsonResponse({ authorization_url: 'https://issuer.example/authorize?state=1' })
    if (path === '/auth/session' || path === '/auth/heartbeat') return jsonResponse({ authenticated: true, open_id: 'oid-1' })
    return jsonResponse({ authenticated: false })
  }
  const client = createMiniHbutClient({ fetcher, navigate: url => { navigated = url } })
  await client.login()
  assert.equal(navigated, 'https://issuer.example/authorize?state=1')
  assert.deepEqual(await client.getSession(), { authenticated: true, open_id: 'oid-1' })
  await client.logout()
  assert.deepEqual(calls, [['/auth/login', 'POST'], ['/auth/session', 'GET'], ['/auth/logout', 'POST']])
})

test('native bridge channel login/session/logout and origin check', async () => {
  const seen = []
  const bridge = {
    async send(request) {
      seen.push(request)
      assert.equal(request.protocol_version, 1)
      assert.equal(request.type, 'mini-hbut:container:auth')
      assert.ok(request.request_id)
      return { protocol_version: 1, type: 'mini-hbut:container:auth-result', request_id: request.request_id, ok: true, status: 200,
        data: { authenticated: request.action !== 'logout', action: request.action } }
    }
  }
  const win = { ...nativeWindow, miniHbutNative: bridge }
  const client = createMiniHbutClient({ windowObject: win, navigate: () => { throw new Error('must not navigate') } })
  assert.equal((await client.login()).action, 'login')
  assert.equal((await client.getSession()).action, 'session')
  assert.equal((await client.heartbeat()).action, 'heartbeat')
  assert.equal((await client.logout()).authenticated, false)
  assert.equal(seen.length, 4)

  const badOrigin = createMiniHbutClient({ windowObject: win, expectedOrigin: 'https://evil.example' })
  await assert.rejects(badOrigin.login(), /origin mismatch/)
})

test('concurrent getSession and heartbeat share single-flight promises', async () => {
  let release
  let requests = 0
  const gate = new Promise(resolve => { release = resolve })
  const fetcher = async () => { requests += 1; await gate; return jsonResponse({ authenticated: true }) }
  const client = createMiniHbutClient({ fetcher, documentObject: fakeDocument() })
  const sessions = Array.from({ length: 50 }, () => client.getSession())
  const beats = Array.from({ length: 20 }, () => client.heartbeat())
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(requests, 2)
  release()
  await Promise.all([...sessions, ...beats])
  assert.equal(requests, 2)
})

test('heartbeat pauses while hidden, fires immediately on visible and stops on invalid threshold', async () => {
  const doc = fakeDocument('hidden')
  const invalid = []
  let calls = 0
  const client = createMiniHbutClient({
    documentObject: doc,
    heartbeatIntervalMs: 20,
    heartbeatMaxFailures: 2,
    onSessionInvalid: error => invalid.push(error),
    fetcher: async path => {
      if (path === '/auth/session') return jsonResponse({ authenticated: true })
      calls += 1
      throw Object.assign(new Error('down'), { status: 503 })
    },
    autoHeartbeat: true
  })
  assert.equal((await client.getSession()).authenticated, true)
  await new Promise(resolve => setTimeout(resolve, 70))
  assert.equal(calls, 0)
  doc.visibilityState = 'visible'
  doc.emit()
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.ok(calls >= 2)
  assert.equal(invalid.length, 1)
  const stoppedCalls = calls
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(stoppedCalls, calls)
  assert.equal(doc.listenerCount(), 0)
  client.destroy()
})

test('bridge timeout rejects and logout clears timers/listeners', async () => {
  const doc = fakeDocument('visible')
  let resolveLate
  const bridge = {
    send(request) {
      if (request.action === 'login') return new Promise(resolve => { resolveLate = resolve })
      return Promise.resolve({ protocol_version: 1, type: 'mini-hbut:container:auth-result', request_id: request.request_id, ok: true, status: 200, data: {} })
    }
  }
  const win = { ...nativeWindow, miniHbutNative: bridge }
  const client = createMiniHbutClient({ windowObject: win, documentObject: doc, bridgeTimeoutMs: 30, heartbeatIntervalMs: 10, autoHeartbeat: true })
  await assert.rejects(client.login(), error => error.code === 'BRIDGE_TIMEOUT')
  resolveLate({ protocol_version: 1, type: 'mini-hbut:container:auth-result', request_id: 'stale', ok: true, status: 200, data: { authenticated: true } })
  await client.logout()
  assert.equal(doc.listenerCount(), 0)
  client.destroy()
})

test('bounded backoff polling pauses in background tab', async () => {
  const doc = fakeDocument('hidden')
  let calls = 0
  const client = createMiniHbutClient({
    documentObject: doc,
    pollIntervalMs: [10, 20, 30],
    fetcher: async () => { calls += 1; return jsonResponse({ authenticated: true }) }
  })
  const pending = client.pollLogin({ timeoutMs: 200 })
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(calls, 0)
  doc.visibilityState = 'visible'
  doc.emit()
  assert.equal((await pending).authenticated, true)
  assert.equal(calls, 1)
  client.destroy()
})
