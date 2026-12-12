import { onScopeDispose, ref } from 'vue'

/** 一个 iframe 文档只保留一个启动定时器。切换、加载失败、退出后，旧探测不再改变新页面。 */
export function useModuleDocument() {
  const loading = ref(false)
  const loadError = ref('')
  const loadHint = ref('')
  const externalOpenUrl = ref('')
  let generation = 0
  let active = false
  let disposed = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function cancelTimer() {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }

  function capture() {
    const current = generation
    return () => !disposed && generation === current
  }

  function begin(enabled: boolean) {
    cancelTimer()
    generation += 1
    active = enabled && !disposed
    loading.value = active
    loadError.value = ''
    loadHint.value = ''
    externalOpenUrl.value = ''
  }

  function afterDelay(ms: number, action: () => void) {
    cancelTimer()
    if (!active) return
    const current = capture()
    timer = setTimeout(() => {
      if (!current()) return
      timer = undefined
      action()
    }, ms)
  }

  // 受信任的尺寸消息和 onload 都能结束等待。固定视口的模块无需发送高度。
  function visible() {
    if (!active) return false
    cancelTimer()
    loading.value = false
    loadHint.value = ''
    return true
  }

  function fail(message: string, external = '') {
    if (!active) return
    begin(false)
    loadError.value = message
    externalOpenUrl.value = external
  }

  onScopeDispose(() => {
    disposed = true
    active = false
    cancelTimer()
  })

  return { loading, loadError, loadHint, externalOpenUrl, capture, begin, afterDelay, visible, fail }
}
