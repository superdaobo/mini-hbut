import { onScopeDispose, watch } from 'vue'
import { useAuthStore } from '../../stores/auth'
import { acknowledgeWechatPause, pendingWechatPause } from '../../utils/privacy_options'
import { accountAction } from '../account/accountApi'

type Reply = { ok: boolean; state?: string; link_id?: string; reason?: string }
const active = new Map<string, Promise<boolean>>()
const tails = new Map<string, Promise<void>>()
const uncertain = new Set<string>()

// 按账号等待原生调用真正结束。面板超时、切号或卸载都不能让暂停越过在途授权。
async function ordered<T>(owner: string, task: () => Promise<T>): Promise<T> {
  const previous = tails.get(owner)
  let release!: () => void
  const tail = new Promise<void>(resolve => { release = resolve })
  tails.set(owner, tail)
  try {
    if (previous) await previous
    return await task()
  } finally {
    release()
    if (tails.get(owner) === tail) tails.delete(owner)
  }
}

export function submitWechatDecision<T extends Reply>(
  owner: string, action: 'confirm' | 'resume', payload: Record<string, unknown>, valid: () => boolean
) {
  return ordered(owner, async () => {
    if (!owner || useAuthStore().verifiedStudentId !== owner || !valid()) throw new Error('account_changed')
    const granting = action === 'resume' || payload.agree === true
    try {
      const reply = await accountAction<T>('wechat/' + action, payload)
      const denied = reply?.ok === false && typeof reply.reason === 'string' && reply.reason.length > 0
      const linked = reply?.ok === true && reply.state === 'linked' &&
        typeof reply.link_id === 'string' && reply.link_id && (action !== 'resume' || reply.link_id === payload.link_id)
      if (granting && !denied && !linked) uncertain.add(owner)
      return reply
    } catch (error) {
      // 传输异常不代表写入失败。随后读到旧的未关联或暂停状态也不能直接销账。
      if (granting) uncertain.add(owner)
      throw error
    }
  })
}

// 暂停属于本人授权管理。离线保留意图，只能在同账号核验通过后重试，不上传教务数据。
async function flush(pending: NonNullable<ReturnType<typeof pendingWechatPause>>) {
  const current = () => {
    const next = pendingWechatPause()
    return useAuthStore().verifiedStudentId === pending.studentId &&
      next?.studentId === pending.studentId && next.marker === pending.marker
  }
  if (!current()) return false
  try {
    const status = await accountAction<Reply>('wechat/status', {})
    if (status.ok !== true || !current()) return false
    if (status.state === 'linked' && typeof status.link_id === 'string' && status.link_id) {
      const reply = await accountAction<Reply>('wechat/pause', { link_id: status.link_id })
      if (!current() || reply.ok !== true || reply.state !== 'paused' || reply.link_id !== status.link_id) return false
      uncertain.delete(pending.studentId)
    } else if (uncertain.has(pending.studentId) || (status.state !== 'unlinked' && status.state !== 'paused')) {
      return false
    }
    return acknowledgeWechatPause(pending)
  } catch {
    return false
  }
}

export function flushWechatPause() {
  const pending = pendingWechatPause()
  if (!pending) return Promise.resolve(true)
  const key = pending.studentId + ':' + pending.marker
  const previous = active.get(key)
  if (previous) return previous
  const run = ordered(pending.studentId, () => flush(pending)).finally(() => active.delete(key))
  active.set(key, run)
  return run
}

export function useWechatPause() {
  const auth = useAuthStore()
  const retry = () => {
    if (document.visibilityState !== 'hidden' && pendingWechatPause()) void flushWechatPause()
  }
  watch([() => auth.verifiedStudentId, () => pendingWechatPause()?.marker], retry, { immediate: true })
  window.addEventListener('online', retry)
  document.addEventListener('visibilitychange', retry)
  onScopeDispose(() => {
    window.removeEventListener('online', retry)
    document.removeEventListener('visibilitychange', retry)
  })
}
