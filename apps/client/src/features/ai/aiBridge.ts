import { fetchEventSource, type FetchEventSourceInit } from '@microsoft/fetch-event-source'
import { t, tf } from '../../utils/app_i18n'
import { bridgeFetch } from '../../utils/bridge_auth'
import { isTestAccountSession } from '../../utils/test_account.js'
import {
  AI_BRIDGE_CANDIDATES,
  AI_BRIDGE_PATHS as paths,
  AI_POST_TIMEOUT_MS,
  AI_PROBE_TIMEOUT_MS,
  AI_RETRY_DELAYS_MS
} from './chat-model.js'

const probeLifetime = 8_000
const reads = new Set([paths.sessionHistory, paths.sessionMessages])
const endpoints = new Set(Object.values(paths).filter(path => path !== paths.health && path !== paths.stream))

/** A write may have reached the service. Do not silently repeat it via another host or native command. */
export class UnconfirmedAiDelivery extends Error {
  constructor() {
    super(t('ai.error.unconfirmed'))
  }
}

const parseResponse = async (response: Response, readOnly: boolean) => {
  const failed = tf('ai.error.requestFailed', { status: response.status })
  const json = await response.json().catch(() => null)
  if (!readOnly && (response.status >= 500 || (response.ok && (!json || typeof json !== 'object')))) {
    throw new UnconfirmedAiDelivery()
  }
  if (!json || typeof json !== 'object') throw new Error(failed)
  if (!response.ok || json.success === false) {
    const detail = json.error?.message || json.error_description || json.message || json.msg
    throw new Error(typeof detail === 'string' && detail.trim() ? detail.trim() : failed)
  }
  return json
}

const aborted = () => new DOMException('Assistant view closed', 'AbortError')

/** Each visible account owns its own probes, active requests and short-lived health result. */
export const createAiBridge = () => {
  let activeBridgeIndex = 0
  let lastSuccess = -Infinity
  let probing: Promise<string> | null = null
  let disposed = false
  const controllers = new Set<AbortController>()

  const assertActive = () => {
    if (disposed) throw aborted()
    if (isTestAccountSession()) throw new Error(t('ai.error.demoDisabled'))
  }

  const run = async <T>(
    timeoutMs: number,
    operation: (signal: AbortSignal) => Promise<T>,
    parent?: AbortSignal | null
  ) => {
    assertActive()
    if (parent?.aborted) throw aborted()
    const controller = new AbortController()
    const cancel = () => controller.abort()
    controllers.add(controller)
    parent?.addEventListener('abort', cancel, { once: true })
    const timer = timeoutMs > 0 ? setTimeout(cancel, timeoutMs) : undefined
    try {
      const value = await operation(controller.signal)
      assertActive()
      if (controller.signal.aborted) throw aborted()
      return value
    } finally {
      clearTimeout(timer)
      parent?.removeEventListener('abort', cancel)
      controllers.delete(controller)
    }
  }

  const probe = async () => {
    let lastError: unknown
    for (let i = 0; i < AI_BRIDGE_CANDIDATES.length; i++) {
      assertActive()
      const index = (activeBridgeIndex + i) % AI_BRIDGE_CANDIDATES.length
      const base = AI_BRIDGE_CANDIDATES[index]
      try {
        const response = await run(AI_PROBE_TIMEOUT_MS, signal =>
          bridgeFetch(base + paths.health, { method: 'HEAD', signal, redirect: 'error' }))
        if (!response.ok) throw new Error('health ' + response.status)
        activeBridgeIndex = index
        lastSuccess = performance.now()
        return base
      } catch (error) {
        lastError = error
      }
    }
    assertActive()
    throw new Error(tf('ai.error.serviceUnavailable', { msg: String(lastError) }))
  }

  const ensureBase = async () => {
    assertActive()
    if (performance.now() - lastSuccess < probeLifetime) return AI_BRIDGE_CANDIDATES[activeBridgeIndex]
    if (!probing) probing = probe().finally(() => { probing = null })
    return probing
  }

  const invalidate = (base: string) => {
    if (base !== AI_BRIDGE_CANDIDATES[activeBridgeIndex]) return
    lastSuccess = -Infinity
    activeBridgeIndex = (activeBridgeIndex + 1) % AI_BRIDGE_CANDIDATES.length
  }

  const postJson = async (path: string, body: Record<string, unknown>) => {
    if (!endpoints.has(path)) throw new Error(t('ai.error.requestFailedGeneric'))
    const readOnly = reads.has(path)
    const encoded = JSON.stringify(body)
    for (let attempt = 0; ; attempt++) {
      const base = await ensureBase()
      let responseReceived = false
      try {
        return await run(AI_POST_TIMEOUT_MS, async signal => {
          const response = await bridgeFetch(base + path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: encoded,
            readOnly,
            signal,
            redirect: 'error'
          })
          responseReceived = true
          return parseResponse(response, readOnly)
        })
      } catch (error) {
        assertActive()
        if (responseReceived) throw error
        invalidate(base)
        if (!readOnly) throw new UnconfirmedAiDelivery()
        if (attempt + 1 >= AI_RETRY_DELAYS_MS.length) throw error
        await new Promise(resolve => setTimeout(resolve, AI_RETRY_DELAYS_MS[attempt + 1]))
      }
    }
  }

  const requestStreamOnce = async (payload: Record<string, unknown>, hooks: FetchEventSourceInit) => {
    const base = await ensureBase()
    const url = base + paths.stream
    let dispatched = false
    let rejected = false
    try {
      await run(0, signal => fetchEventSource(url, {
        ...hooks,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify(payload),
        signal,
        openWhenHidden: true,
        // The library otherwise uses window.fetch directly and reconnects POST on error.
        fetch: async (_, init) => {
          assertActive()
          dispatched = true
          const response = await bridgeFetch(url, { ...init, redirect: 'error' })
          rejected = !response.ok && response.status < 500
          if (response.status >= 500) throw new UnconfirmedAiDelivery()
          return response
        },
        onerror(error) { throw error }
      }), hooks.signal)
    } catch (error) {
      if (disposed || hooks.signal?.aborted) return
      if (dispatched && !rejected && (error instanceof TypeError || error instanceof DOMException)) {
        invalidate(base)
        throw new UnconfirmedAiDelivery()
      }
      throw error
    }
  }

  const dispose = () => {
    disposed = true
    for (const controller of controllers) controller.abort()
    controllers.clear()
  }
  return { postJson, requestStreamOnce, dispose, assertActive, get disposed() { return disposed } }
}
