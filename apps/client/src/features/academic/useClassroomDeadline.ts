import { onScopeDispose, watch } from 'vue'
import { remainingClassroomTime } from '../../utils/classroom_snapshot'

/**
 * 只给实际显示的查询安排一次失效回调。页面休眠可能冻结计时器，回到前台时复核。
 * 搜索已关闭、未查询或演示数据传入 null。失效只撤回空闲判断，不发请求。
 */
export function useClassroomDeadline(
  timestamp: () => number | null,
  expire: (reason: 'offline' | 'expired') => void
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const clear = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }
  const offline = () => {
    clear()
    if (timestamp() !== null) expire('offline')
  }
  const recheck = () => {
    clear()
    const at = timestamp()
    if (at === null) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return offline()
    const remaining = remainingClassroomTime(at, Date.now())
    if (!remaining) return expire('expired')
    timer = setTimeout(recheck, remaining)
  }

  watch(timestamp, recheck, { immediate: true, flush: 'sync' })
  if (typeof window !== 'undefined') window.addEventListener('offline', offline)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', recheck)
  onScopeDispose(() => {
    clear()
    if (typeof window !== 'undefined') window.removeEventListener('offline', offline)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', recheck)
  })
}
