/**
 * AI 助手多会话并发流式消费组合式函数：
 * - 按 sessionKey 独立管理 AbortController 与增量缓冲，支持 Codex 式多会话后台真并行；
 * - 收到 text_done 立即通知界面解锁输入，后台继续无缝收齐 16kHz PCM 语音并挂出 WAV 播放条；
 * - 兼容非流式兜底与打字机输出。
 */
import { ref, type Ref } from 'vue'
import { buildWavFromPcmChunks, revokeAudioUrl } from './aiAudio'
import { UnconfirmedAiDelivery } from './aiBridge'
import {
  AI_BRIDGE_PATHS,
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
  isIllegalModelError: (error: unknown) => boolean
  queueAutoScroll: () => void
  isDebug?: boolean
}

export interface StreamRunCallbacks {
  sessionKey?: string
  onSession?: (sid: string) => void
  onTextDone?: () => void
  onAudioReady?: () => void
}

interface ActiveRunHandle {
  epoch: number
  controller: AbortController | null
  typingRafId: number
  typingResolve: (() => void) | null
  textFinished: boolean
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
    isIllegalModelError,
    queueAutoScroll,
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

  /** 当前正在后台生成文字的会话 ID 列表（供侧边栏脉冲呼吸点与输入区停止态使用） */
  const runningSessionIds = ref<string[]>([])
  const activeRuns = new Map<string, ActiveRunHandle>()
  let runSeq = 0
  let globalAbortEpoch = 0

  const syncRunningList = () => {
    const activeKeys: string[] = []
    for (const [key, handle] of activeRuns.entries()) {
      if (!handle.textFinished) activeKeys.push(key)
    }
    runningSessionIds.value = activeKeys
    streamStats.value.active = activeKeys.length > 0
  }

  const isSessionRunning = (sessionKey: string) => {
    const handle = activeRuns.get(sessionKey)
    return Boolean(handle && !handle.textFinished)
  }

  /** 在异步准备/长文本上传前即刻占位，阻止双击重发与抢占竞态 */
  const reserveSessionRun = (sessionKey: string) => {
    abortSessionStream(sessionKey)
    const epoch = ++runSeq
    activeRuns.set(sessionKey, {
      epoch,
      controller: null,
      typingRafId: 0,
      typingResolve: null,
      textFinished: false
    })
    syncRunningList()
    return epoch
  }

  const isRunCurrent = (sessionKey: string, epoch: number) =>
    activeRuns.get(sessionKey)?.epoch === epoch

  const releaseSessionRun = (sessionKey: string, epoch?: number) => {
    const current = activeRuns.get(sessionKey)
    if (!current) return
    if (typeof epoch === 'number' && current.epoch !== epoch) return
    activeRuns.delete(sessionKey)
    syncRunningList()
  }

  const resetStreamStats = () => {
    streamStats.value = {
      active: runningSessionIds.value.length > 0,
      raw: 0,
      delta: 0,
      progress: 0,
      fallback: false,
      lastEvent: '-'
    }
  }

  const abortSessionStream = (sessionKey: string) => {
    const handle = activeRuns.get(sessionKey)
    if (!handle) return
    activeRuns.delete(sessionKey)
    if (handle.controller) {
      try {
        handle.controller.abort()
      } catch {
        // ignore abort errors
      }
      handle.controller = null
    }
    if (handle.typingRafId) {
      window.cancelAnimationFrame(handle.typingRafId)
      handle.typingRafId = 0
    }
    if (handle.typingResolve) {
      const resolve = handle.typingResolve
      handle.typingResolve = null
      resolve()
    }
    syncRunningList()
  }

  const abortActiveStream = () => {
    globalAbortEpoch += 1
    runSeq += 1
    for (const key of Array.from(activeRuns.keys())) {
      abortSessionStream(key)
    }
    syncRunningList()
  }

  const streamChatResponse = async (
    payload: Record<string, any>,
    assistantMsg: any,
    callbacksOrOnSession: StreamRunCallbacks | ((sid: string) => void) = {}
  ) => {
    const callbacks: StreamRunCallbacks =
      typeof callbacksOrOnSession === 'function'
        ? { onSession: callbacksOrOnSession }
        : callbacksOrOnSession
    const sessionKey = callbacks.sessionKey || '__default__'
    // 同一会话重发时先终止该会话旧流，不影响其他并行会话
    abortSessionStream(sessionKey)

    const epoch = ++runSeq
    const controller = new AbortController()
    const handle: ActiveRunHandle = {
      epoch,
      controller,
      typingRafId: 0,
      typingResolve: null,
      textFinished: false
    }
    activeRuns.set(sessionKey, handle)
    syncRunningList()

    const deepSeekMode = isDeepSeekModel(payload.model)
    const audioChunks: string[] = []
    const startedAt = Date.now()
    let thinkingStartedAt = 0
    let doneReceived = false
    let textDoneFired = false
    let receivedAnyPayload = false
    let deltaBuffer = ''
    let flushTimer = 0
    const flushIntervalMs = 20

    const isStale = () => activeRuns.get(sessionKey)?.epoch !== epoch

    const clearFlushTimer = () => {
      if (flushTimer) {
        window.clearTimeout(flushTimer)
        flushTimer = 0
      }
    }

    const flushDeltaNow = () => {
      if (!deltaBuffer || isStale()) return
      assistantMsg.content += deltaBuffer
      assistantMsg.progress = ''
      deltaBuffer = ''
      queueAutoScroll()
    }

    const scheduleDeltaFlush = () => {
      if (flushTimer || isStale()) return
      flushTimer = window.setTimeout(() => {
        flushTimer = 0
        if (isStale()) {
          deltaBuffer = ''
          return
        }
        flushDeltaNow()
        if (!textDoneFired && deltaBuffer && !isStale()) {
          scheduleDeltaFlush()
        }
      }, flushIntervalMs)
    }

    const enqueueDelta = (text: string) => {
      if (!text || isStale()) return
      deltaBuffer += text
      if (textDoneFired || doneReceived) {
        flushDeltaNow()
      } else {
        scheduleDeltaFlush()
      }
    }

    const enqueueDeltaSmart = (text: string) => {
      const incoming = String(text || '')
      if (!incoming || isStale()) return
      const currentSnapshot = `${assistantMsg.content}${deltaBuffer}`
      const delta = normalizeStreamIncrement(currentSnapshot, incoming)
      if (!delta) return
      enqueueDelta(delta)
    }

    const markTextComplete = () => {
      if (textDoneFired || isStale()) return
      textDoneFired = true
      handle.textFinished = true
      clearFlushTimer()
      flushDeltaNow()
      if (thinkingStartedAt && !assistantMsg.thinkingDurationMs) {
        assistantMsg.thinkingDurationMs = Math.max(1000, Date.now() - thinkingStartedAt)
      }
      assistantMsg.elapsedMs = Math.max(100, Date.now() - startedAt)
      if (deepSeekMode && assistantMsg.thinking) {
        // 思考结束后柔和自动折叠，呈现 Codex 风格“已思考 X 秒 ▾”
        assistantMsg.showThinking = false
      }
      syncRunningList()
      callbacks.onTextDone?.()
    }

    const finalizeAudio = () => {
      assistantMsg.audioCollecting = false
      if (!audioChunks.length) return
      const wav = buildWavFromPcmChunks(audioChunks)
      if (!wav) return
      if (assistantMsg.audioUrl) revokeAudioUrl(assistantMsg.audioUrl)
      assistantMsg.audioUrl = wav.url
      assistantMsg.audioDurationSec = wav.durationSec
      callbacks.onAudioReady?.()
    }

    streamStats.value.lastEvent = 'connect'
    assistantMsg.modelUsed = payload.model
    assistantMsg.networkMode = payload.network_mode === 'web' ? 'web' : 'direct'
    assistantMsg.thinkStreamMode = false
    assistantMsg.streamCarry = ''
    assistantMsg.thinkingDurationMs = 0
    assistantMsg.elapsedMs = 0
    assistantMsg.audioCollecting = Boolean(payload.enable_audio ?? true)
    if (deepSeekMode) {
      assistantMsg.showThinking = true
    }

    let failed = false
    try {
      await requestStreamOnce(payload, {
        signal: controller.signal,
        async onopen(response: Response) {
          if (!response.ok) {
            throw new Error(tf('ai.error.streamFailed', { status: response.status }))
          }
        },
        onmessage(event: { data?: string }) {
          if (isStale()) {
            controller.abort()
            return
          }
          const rawCount = String(event.data || '')
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean).length
          streamStats.value.raw += Math.max(1, rawCount)
          const parsedItems = parseStreamEvents(event.data)
          if (!parsedItems.length) return
          for (const parsed of parsedItems) {
            if (parsed.event === 'audio') {
              if (parsed.hex) audioChunks.push(String(parsed.hex))
              continue
            }
            if (parsed.event === 'text_done') {
              streamStats.value.lastEvent = 'text_done'
              markTextComplete()
              continue
            }
            if (parsed.event === 'done') {
              streamStats.value.lastEvent = 'done'
              doneReceived = true
              markTextComplete()
              controller.abort()
              return
            }
            if (parsed.event === 'session') {
              streamStats.value.lastEvent = 'session'
              const sid = String(parsed.session_id || '').trim()
              if (sid) callbacks.onSession?.(sid)
              continue
            }
            if (parsed.event === 'delta') {
              receivedAnyPayload = true
              streamStats.value.delta += 1
              streamStats.value.lastEvent = 'delta'
              if (thinkingStartedAt && !assistantMsg.thinkingDurationMs) {
                assistantMsg.thinkingDurationMs = Math.max(1000, Date.now() - thinkingStartedAt)
              }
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
              if (!thinkingStartedAt) thinkingStartedAt = Date.now()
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
              assistantMsg.progress = String(parsed.message || '')
              continue
            }
            if (parsed.event === 'replace') {
              receivedAnyPayload = true
              streamStats.value.lastEvent = 'replace'
              const text = sanitizeStreamText(String(parsed.content || ''))
              if (text) {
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
              streamError.modelKeyword = Boolean(parsed.model_keyword || parsed.modelKeyword)
              throw streamError
            }
          }
        },
        onclose() {
          if (!doneReceived && (receivedAnyPayload || textDoneFired) && !isStale()) {
            doneReceived = true
            markTextComplete()
            return
          }
          if (!doneReceived && !isStale()) {
            throw new Error(t('ai.error.streamClosed'))
          }
        }
      })
    } catch (error) {
      if (doneReceived || textDoneFired || isStale() || controller.signal.aborted) {
        markTextComplete()
        return { aborted: isStale() || (controller.signal.aborted && !doneReceived && !textDoneFired) }
      }
      failed = true
      throw error
    } finally {
      clearFlushTimer()
      if (!failed && !isStale()) {
        flushDeltaNow()
        finalizeAudio()
      } else {
        deltaBuffer = ''
        assistantMsg.audioCollecting = false
      }
      assistantMsg.streamCarry = ''
      if (activeRuns.get(sessionKey)?.epoch === epoch) {
        activeRuns.delete(sessionKey)
      }
      syncRunningList()
    }
    return { aborted: isStale() }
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
    const abortEpoch = globalAbortEpoch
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
      if (isIllegalModelError(parsed)) throw new Error(parsed)
      return parsed
    } catch (error) {
      if (abortEpoch !== globalAbortEpoch || error instanceof UnconfirmedAiDelivery) throw error
      if (isDebug) {
        console.debug('[AI] bridge fallback failed, using native command')
      }
      const invokeText = await tryInvokeAiChat(normalizedPayload).catch(() => '')
      const parsedInvoke = normalizeMathText(parseAiResponseText(invokeText))
      if (parsedInvoke && !isNoiseMessage(parsedInvoke)) {
        return parsedInvoke
      }
      throw error
    }
  }

  const appendTextWithTyping = async (assistantMsg: any, text: string, sessionKey = '__default__') => {
    const normalized = normalizeMathText(String(text || ''))
    if (!normalized) return
    const epoch = ++runSeq
    const handle: ActiveRunHandle = {
      epoch,
      controller: null,
      typingRafId: 0,
      typingResolve: null,
      textFinished: false
    }
    activeRuns.set(sessionKey, handle)
    syncRunningList()
    await new Promise<void>((resolve) => {
      let cursor = 0
      const step = normalized.length > 300 ? 10 : 6
      const finish = () => {
        handle.typingRafId = 0
        if (handle.typingResolve === finish) handle.typingResolve = null
        if (activeRuns.get(sessionKey)?.epoch === epoch) {
          activeRuns.delete(sessionKey)
        }
        syncRunningList()
        resolve()
      }
      handle.typingResolve = finish
      const tick = () => {
        if (activeRuns.get(sessionKey)?.epoch !== epoch || cursor >= normalized.length) {
          if (activeRuns.get(sessionKey)?.epoch === epoch) queueAutoScroll()
          finish()
          return
        }
        assistantMsg.content += normalized.slice(cursor, cursor + step)
        cursor += step
        queueAutoScroll()
        handle.typingRafId = window.requestAnimationFrame(tick)
      }
      handle.typingRafId = window.requestAnimationFrame(tick)
    })
  }

  return {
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
  }
}
