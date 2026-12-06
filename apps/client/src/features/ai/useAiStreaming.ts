/**
 * AI 助手流式消费与兜底回复组合式函数（SSE 增量缓冲、桥候选轮换、非流式回退与打字机输出）。
 * 从 AiChatView.vue 抽离以降低单文件复杂度。
 */
import { ref, type Ref } from 'vue'
import {
  AI_BRIDGE_CANDIDATES,
  AI_BRIDGE_PATHS,
  AI_RETRY_DELAYS_MS,
  appendDeepSeekChunk,
  compactDisplayText,
  isDeepSeekModel,
  isNoiseMessage,
  normalizeMathText,
  normalizeStreamIncrement,
  parseAiResponseText,
  parseStreamEvents,
  sanitizeStreamText
} from './chat-model.js'

export interface AiStreamingOptions {
  selectedModel: Ref<string>
  t: (key: string) => string
  tf: (key: string, params?: Record<string, unknown>) => string
  requestStreamOnce: (payload: Record<string, any>, hooks: Record<string, any>) => Promise<void>
  postJson: (path: string, body: Record<string, any>) => Promise<any>
  tryInvokeAiChat: (payload: Record<string, any>) => Promise<string>
  unwrapApiData: (payload: any) => any
  isNetworkFetchError: (error: unknown) => boolean
  isIllegalModelError: (error: unknown) => boolean
  rotateBridgeCandidate: () => void
  queueAutoScroll: () => void
  sleep: (ms: number) => Promise<void>
  isDebug?: boolean
}

export function useAiStreaming(options: AiStreamingOptions) {
  const {
    selectedModel,
    t,
    tf,
    requestStreamOnce,
    postJson,
    tryInvokeAiChat,
    unwrapApiData,
    isNetworkFetchError,
    isIllegalModelError,
    rotateBridgeCandidate,
    queueAutoScroll,
    sleep,
    isDebug = false
  } = options

  const streamStats = ref({
    active: false,
    raw: 0,
    delta: 0,
    progress: 0,
    fallback: false,
    lastEvent: '-'
  })

  const resetStreamStats = () => {
    streamStats.value = {
      active: false,
      raw: 0,
      delta: 0,
      progress: 0,
      fallback: false,
      lastEvent: '-'
    }
  }

  const streamChatResponse = async (
    payload: Record<string, any>,
    assistantMsg: any,
    onSession: (sid: string) => void = () => {}
  ) => {
    const deepSeekMode = isDeepSeekModel(payload.model)
    let doneReceived = false
    let receivedAnyPayload = false
    let deltaBuffer = ''
    let flushTimer = 0
    const flushIntervalMs = 22

    const flushDeltaNow = () => {
      if (!deltaBuffer) return
      assistantMsg.content += deltaBuffer
      assistantMsg.progress = ''
      deltaBuffer = ''
      queueAutoScroll()
    }

    const scheduleDeltaFlush = () => {
      if (flushTimer) return
      flushTimer = window.setTimeout(() => {
        flushTimer = 0
        flushDeltaNow()
        if (!doneReceived && deltaBuffer) {
          scheduleDeltaFlush()
        }
      }, flushIntervalMs)
    }

    const enqueueDelta = (text: string) => {
      if (!text) return
      deltaBuffer += text
      if (doneReceived) {
        flushDeltaNow()
      } else {
        scheduleDeltaFlush()
      }
    }

    const enqueueDeltaSmart = (text: string) => {
      const incoming = String(text || '')
      if (!incoming) return
      const currentSnapshot = `${assistantMsg.content}${deltaBuffer}`
      const delta = normalizeStreamIncrement(currentSnapshot, incoming)
      if (!delta) return
      enqueueDelta(delta)
    }

    streamStats.value.active = true
    streamStats.value.lastEvent = 'connect'
    assistantMsg.modelUsed = payload.model
    assistantMsg.thinkStreamMode = false
    assistantMsg.streamCarry = ''
    if (deepSeekMode) {
      assistantMsg.showThinking = true
    }
    const streamAttempts = Math.max(1, AI_BRIDGE_CANDIDATES.length)
    let lastStreamError: unknown = null
    for (let attempt = 0; attempt < streamAttempts; attempt += 1) {
      const controller = new AbortController()
      try {
        await requestStreamOnce(payload, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream'
          },
          body: JSON.stringify(payload),
          openWhenHidden: true,
          signal: controller.signal,
          async onopen(response: Response) {
            if (!response.ok) {
              throw new Error(tf('ai.error.streamFailed', { status: response.status }))
            }
          },
          onmessage(event: { data?: string }) {
            const rawCount = String(event.data || '')
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean).length
            streamStats.value.raw += Math.max(1, rawCount)
            const parsedItems = parseStreamEvents(event.data)
            if (!parsedItems.length) return
            for (const parsed of parsedItems) {
              if (parsed.event === 'done') {
                streamStats.value.lastEvent = 'done'
                doneReceived = true
                flushDeltaNow()
                controller.abort()
                return
              }
              if (parsed.event === 'session') {
                streamStats.value.lastEvent = 'session'
                const sid = String(parsed.session_id || '').trim()
                if (sid) onSession(sid)
                continue
              }
              if (parsed.event === 'delta') {
                receivedAnyPayload = true
                streamStats.value.delta += 1
                streamStats.value.lastEvent = 'delta'
                const text = sanitizeStreamText(String(parsed.delta || ''))
                if (text) {
                  if (deepSeekMode) {
                    appendDeepSeekChunk(assistantMsg, text, enqueueDeltaSmart)
                  } else {
                    enqueueDeltaSmart(text)
                  }
                }
                continue
              }
              if (parsed.event === 'thinking') {
                receivedAnyPayload = true
                streamStats.value.lastEvent = 'thinking'
                const text = sanitizeStreamText(String(parsed.delta || ''))
                if (text) {
                  if (deepSeekMode) {
                    const delta = normalizeStreamIncrement(assistantMsg.thinking, text)
                    if (delta) {
                      assistantMsg.thinking += delta
                    }
                    assistantMsg.showThinking = true
                  } else {
                    enqueueDeltaSmart(text)
                  }
                }
                continue
              }
              if (parsed.event === 'progress') {
                receivedAnyPayload = true
                streamStats.value.progress += 1
                streamStats.value.lastEvent = 'progress'
                const text = String(parsed.message || '')
                assistantMsg.progress = text
                continue
              }
              if (parsed.event === 'replace') {
                receivedAnyPayload = true
                streamStats.value.lastEvent = 'replace'
                const text = sanitizeStreamText(String(parsed.content || ''))
                if (text) {
                  doneReceived = false
                  deltaBuffer = ''
                  assistantMsg.content = compactDisplayText(text)
                  assistantMsg.thinking = ''
                  assistantMsg.progress = ''
                  queueAutoScroll()
                }
                continue
              }
              if (parsed.event === 'error') {
                streamStats.value.lastEvent = 'error'
                const streamError = new Error(String(parsed.message || t('ai.error.streamError'))) as Error & {
                  modelKeyword?: boolean
                }
                // 后端在 error 事件上标注 model_keyword，前端据此直接轮换模型
                streamError.modelKeyword = Boolean(parsed.model_keyword || parsed.modelKeyword)
                throw streamError
              }
            }
          },
          onclose() {
            if (!doneReceived && receivedAnyPayload) {
              doneReceived = true
              flushDeltaNow()
              return
            }
            if (!doneReceived) {
              throw new Error(t('ai.error.streamClosed'))
            }
          },
          onerror(error: unknown) {
            if (doneReceived) return
            throw error
          }
        })
        lastStreamError = null
        break
      } catch (error) {
        lastStreamError = error
        const aborted = String(error || '').toLowerCase().includes('abort')
        if (doneReceived || aborted) {
          lastStreamError = null
          break
        }
        const canRetry = isNetworkFetchError(error) && !receivedAnyPayload && attempt < streamAttempts - 1
        if (!canRetry) {
          throw error
        }
        rotateBridgeCandidate()
        const retryDelay = AI_RETRY_DELAYS_MS[Math.min(attempt + 1, AI_RETRY_DELAYS_MS.length - 1)] || 200
        await sleep(retryDelay)
      }
    }
    if (lastStreamError) {
      throw lastStreamError
    }
    if (flushTimer) {
      window.clearTimeout(flushTimer)
      flushTimer = 0
    }
    flushDeltaNow()
    assistantMsg.streamCarry = ''
    streamStats.value.active = false
  }

  const fallbackChatRequest = async (payload: Record<string, any>) => {
    const normalizedPayload = {
      token: payload?.token || '',
      bladeAuth: payload?.bladeAuth || payload?.blade_auth || '',
      question: payload?.question || '',
      user_attachment: payload?.user_attachment || '',
      model: payload?.model || selectedModel.value,
      session_id: payload?.session_id || ''
    }
    try {
      const response = await postJson(AI_BRIDGE_PATHS.chat, {
        token: normalizedPayload.token,
        blade_auth: normalizedPayload.bladeAuth,
        question: normalizedPayload.question,
        user_attachment: normalizedPayload.user_attachment || '',
        model: normalizedPayload.model,
        session_id: normalizedPayload.session_id || ''
      })
      const data = unwrapApiData(response)
      const parsed = normalizeMathText(parseAiResponseText(data?.data ?? data))
      if (isNoiseMessage(parsed)) return ''
      // 非流式兜底同样会把上游 200 软错误（如「模型不可用」）当文本返回，
      // 按错误抛出而不是展示成假答案。
      if (isIllegalModelError(parsed)) throw new Error(parsed)
      return parsed
    } catch (error) {
      if (isDebug) {
        console.debug('[AI] bridge fallbackChat failed, fallback to invoke:', error)
      }
      const invokeText = await tryInvokeAiChat(normalizedPayload).catch(() => '')
      const parsedInvoke = normalizeMathText(parseAiResponseText(invokeText))
      if (parsedInvoke && !isNoiseMessage(parsedInvoke)) {
        return parsedInvoke
      }
      throw error
    }
  }

  const appendTextWithTyping = async (assistantMsg: any, text: string) => {
    const normalized = normalizeMathText(String(text || ''))
    if (!normalized) return
    await new Promise((resolve) => {
      let cursor = 0
      const step = normalized.length > 300 ? 8 : 6
      const tick = () => {
        if (cursor >= normalized.length) {
          queueAutoScroll()
          resolve(true)
          return
        }
        assistantMsg.content += normalized.slice(cursor, cursor + step)
        cursor += step
        queueAutoScroll()
        window.requestAnimationFrame(tick)
      }
      window.requestAnimationFrame(tick)
    })
  }

  return {
    streamStats,
    resetStreamStats,
    streamChatResponse,
    fallbackChatRequest,
    appendTextWithTyping
  }
}
