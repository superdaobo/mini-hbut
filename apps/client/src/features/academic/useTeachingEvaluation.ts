import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import { invokeNative, isNativeHostRuntime } from '../../platform/native'
import { openExternal } from '../../utils/external_link'
import { createAcademicRequests } from './academicRequests'
import { captureAcademicSession } from './academicSession'
import { evaluationLink, readEvaluation, type EvaluationTarget, type Survey } from './teachingEvaluation'

const errors = ['need_login', 'denied', 'unavailable', 'invalid_response', 'session_changed', 'not_found'] as const
type ErrorCode = typeof errors[number] | 'client_only'

function responseError(value: unknown): ErrorCode {
  const code = (value as { error_code?: unknown } | null)?.error_code
  return errors.find(error => error === code) ?? 'invalid_response'
}

export function useTeachingEvaluation(account: () => string) {
  const requests = createAcademicRequests<'read' | 'open'>(account)
  const items = shallowRef<Survey[]>([])
  const selected = shallowRef<Survey | null>(null)
  const targets = shallowRef<EvaluationTarget[]>([])
  const error = ref<ErrorCode | null>(null)
  const loading = ref(false)
  const opening = ref(false)
  const openFailed = ref(false)
  let waitingForReturn = false
  let leftApp = false

  function close() {
    requests.cancel('read')
    selected.value = null
    targets.value = []
    loading.value = false
    error.value = null
    openFailed.value = false
  }

  function reset() {
    requests.clear()
    close()
    items.value = []
    opening.value = false
    waitingForReturn = leftApp = false
  }

  function fail(reason: ErrorCode) {
    if (['need_login', 'session_changed', 'denied', 'not_found'].includes(reason)) reset()
    error.value = reason
  }

  async function refresh() {
    const studentId = account()
    const request = requests.begin('read')
    if (!request.current()) return fail(studentId ? 'session_changed' : 'need_login')
    if (!isNativeHostRuntime()) return fail('client_only')
    const id = selected.value?.id
    error.value = null
    loading.value = true
    targets.value = []
    if (!id) items.value = []
    try {
      const response = id
        ? await invokeNative('teaching_eval_form', { studentId, evalId: id })
        : await invokeNative('teaching_eval_list', { studentId })
      if (!request.current()) return
      const result = readEvaluation(response, id)
      if (!result) return fail(responseError(response))
      items.value = result.items
      if (id) {
        selected.value = result.items.find(item => item.id === id) ?? null
        targets.value = result.targets ?? []
      }
    } catch {
      if (request.current()) fail('unavailable')
    } finally {
      if (request.current()) loading.value = false
    }
  }

  function select(item: Survey) {
    if (!items.value.some(entry => entry.id === item.id)) return
    selected.value = item
    openFailed.value = false
    return refresh()
  }

  // 只有用户主动跳转，且窗口确实离开后才刷新。手机常连续触发 visibilitychange 和 focus。
  function leave() {
    if (waitingForReturn) leftApp = true
  }

  function resume() {
    if (!waitingForReturn || !leftApp || document.visibilityState === 'hidden') return
    waitingForReturn = leftApp = false
    void refresh()
  }

  function visibility() {
    if (document.visibilityState === 'hidden') leave()
    else resume()
  }

  async function openOfficial() {
    if (opening.value) return
    const request = requests.begin('open')
    if (!request.current()) {
      openFailed.value = true
      return
    }
    opening.value = waitingForReturn = true
    leftApp = openFailed.value = false
    try {
      const url = evaluationLink(selected.value ?? undefined)
      const opened = await openExternal(url)
      if (request.current()) openFailed.value = !opened
    } catch {
      if (request.current()) openFailed.value = true
    } finally {
      if (request.current()) {
        opening.value = false
        if (openFailed.value) waitingForReturn = leftApp = false
      }
    }
  }

  watch(account, (id, _, cleanup) => {
    reset()
    const session = captureAcademicSession(id)
    const invalidate = () => fail('session_changed')
    session.signal?.addEventListener('abort', invalidate, { once: true })
    cleanup(() => session.signal?.removeEventListener('abort', invalidate))
    void refresh()
  }, { immediate: true, flush: 'sync' })

  window.addEventListener('blur', leave)
  window.addEventListener('focus', resume)
  document.addEventListener('visibilitychange', visibility)
  onScopeDispose(() => {
    requests.dispose()
    window.removeEventListener('blur', leave)
    window.removeEventListener('focus', resume)
    document.removeEventListener('visibilitychange', visibility)
  })

  return { items, selected, targets, loading, error, opening, openFailed, select, close, refresh, openOfficial }
}
