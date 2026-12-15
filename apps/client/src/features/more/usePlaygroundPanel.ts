import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import { isOfficialPanel, readPanelPoints, type PanelSnapshot } from './panelPoints'

interface PanelContext {
  account: () => string
  source: () => string
  apiBase: () => string
  record: (status: PanelSnapshot['status'], account: string) => void
}

/** 旧面板在缺少网址学号时不会请求积分。复用客户端已确认的会话与目录，保持网址不含个人信息。 */
export function usePlaygroundPanel(context: PanelContext) {
  const local = ref(false)
  const snapshot = shallowRef<PanelSnapshot | null>(null)
  let requested = false
  let generation = 0
  let pending: Promise<PanelSnapshot | null> | null = null

  function invalidate() {
    generation++
    snapshot.value = null
    pending = null
  }

  function reset() {
    invalidate()
    requested = false
    local.value = false
  }

  function read() {
    if (pending) return pending
    const account = context.account()
    const source = context.source()
    const epoch = generation
    const current = () => epoch === generation && context.account() === account && context.source() === source
    pending = readPanelPoints(context.apiBase(), account, current)
      .catch((): PanelSnapshot => ({ status: 'network_error' }))
      .then(value => {
        if (!current() || !value) return null
        if (local.value) snapshot.value = value
        context.record(value.status, account)
        return value
      })
      .finally(() => { if (generation === epoch) pending = null })
    return pending
  }

  function refresh() {
    if (!local.value || pending) return
    snapshot.value = null
    void read()
  }

  // 新面板在首个尺寸消息前同步发起积分请求，且主动声明协议。旧版只上报尺寸。
  function useLocalPanel(origin: string, protocol: unknown): boolean {
    if (local.value || requested || protocol === 'host' || !isOfficialPanel(context.source(), origin)) return false
    local.value = true
    refresh()
    return true
  }

  function request() {
    requested = true
    return read()
  }

  watch(context.source, reset, { flush: 'sync' })
  watch(context.account, () => {
    invalidate()
    refresh()
  }, { flush: 'sync' })
  onScopeDispose(reset)
  return { local, snapshot, useLocalPanel, request, refresh, reset, reading: () => !!pending }
}
