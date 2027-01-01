import { onScopeDispose, watch } from 'vue'
import { useAuthStore } from '../../stores/auth'
import { acknowledgeWechatPause, pendingWechatPause } from '../../utils/privacy_options'
import { accountAction } from '../account/accountApi'

type Reply = { ok: boolean; state?: string; link_id?: string }
const active = new Map<string, Promise<boolean>>()

// 暂停属于本人授权管理。离线保留意图，只能在同账号核验通过后重试，不上传教务数据。
async function flush() {
  const pending = pendingWechatPause()
  if (!pending) return true
  const current = () => useAuthStore().verifiedStudentId === pending.studentId &&
    pendingWechatPause()?.marker === pending.marker
  if (!current()) return false
  try {
    const status = await accountAction<Reply>('wechat/status', {})
    if (!status.ok || !current()) return false
    if (status.state === 'linked' && status.link_id) {
      const reply = await accountAction<Reply>('wechat/pause', { link_id: status.link_id })
      if (!current() || !reply.ok || reply.state !== 'paused' || reply.link_id !== status.link_id) return false
    } else if (status.state !== 'unlinked' && status.state !== 'paused') return false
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
  const run = flush().finally(() => active.delete(key))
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
