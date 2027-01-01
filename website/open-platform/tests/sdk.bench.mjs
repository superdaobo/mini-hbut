import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { createMiniHbutClient } from '../src/browser.js'

function jsonResponse(body) {
  return { ok: true, status: 200, json: async () => body }
}

let sessionRequests = 0
let release
const gate = new Promise(resolve => { release = resolve })
const fetcher = async () => { sessionRequests += 1; await gate; return jsonResponse({ authenticated: true }) }
const client = createMiniHbutClient({ fetcher })
const start = performance.now()
const batch = Promise.all(Array.from({ length: 50 }, () => client.getSession()))
await new Promise(resolve => setTimeout(resolve, 10))
assert.equal(sessionRequests, 1, '50 concurrent getSession calls must produce 1 HTTP request')
release()
await batch
const dedupeMs = performance.now() - start
client.destroy()

let hiddenBeats = 0
const hiddenDoc = { visibilityState: 'hidden', addEventListener() {}, removeEventListener() {} }
const hiddenClient = createMiniHbutClient({
  documentObject: hiddenDoc,
  heartbeatIntervalMs: 20,
  autoHeartbeat: true,
  fetcher: async path => {
    if (path === '/auth/heartbeat') hiddenBeats += 1
    return jsonResponse({ authenticated: true })
  }
})
assert.equal((await hiddenClient.init()).status, 'authenticated')
// 观测 300ms（等效 15 个心跳周期）验证后台 0 次心跳，保持 CI 快速非阻塞。
await new Promise(resolve => setTimeout(resolve, 300))
assert.equal(hiddenBeats, 0, 'hidden page must emit zero heartbeat requests')
hiddenClient.destroy()

console.log(JSON.stringify({
  concurrentGetSessionCalls: 50,
  httpRequests: sessionRequests,
  dedupeMs: Number(dedupeMs.toFixed(2)),
  hiddenObservationMs: 300,
  hiddenHeartbeatRequests: hiddenBeats,
  passed: true
}))
