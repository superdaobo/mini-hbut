import { ref, shallowRef } from 'vue'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { isTauriRuntime } from '../../platform/native'
import { accountAction } from '../account/accountApi'
import { useAuthStore } from '../../stores/auth'
import { getWechatSyncPolicy, onPrivacyChange, pendingWechatPause } from '../../utils/privacy_options'
import { flushWechatPause, submitWechatDecision } from './syncControl'

type Action = 'status' | 'preview' | 'confirm' | 'unlink' | 'resume'
export const canShare = () => getWechatSyncPolicy().cloudSyncEnabled && !pendingWechatPause()
const labels = { schedule: '课表', exams: '考试', grades: '成绩' }
type Scope = keyof typeof labels
type Reply = {
  ok: boolean
  reason?: string
  state: string
  scopes?: Scope[]
  student_mask?: string
  pairing_id?: string
  expires_at?: number
  link_id?: string
}
type View = {
  kind: 'previewed' | 'linked' | 'paused'
  id: string
  mask: string
  scopes: Scope[]
  range: string
  expires: number
  suffix: string
}

export function mainOnly() {
  try {
    return typeof window !== 'undefined' && window.self === window.top && isTauriRuntime() &&
      getCurrentWindow().label === 'main' && getCurrentWebview().label === 'main'
  } catch {
    return false
  }
}

function errorText(error: unknown) {
  const reason = error instanceof Error ? error.message
    : typeof error === 'object' && error ? (error as Reply).reason : error
  switch (reason) {
    case 'account_required':
    case 'invalid_session': return '请在主 App 重新登录并核验当前设备。'
    case 'wechat_not_configured': return '微信关联服务尚未配置。'
    case 'wechat_unavailable': return '微信服务暂不可用，请稍后再试。'
    case 'pair_expired': return '配对已过期，请回微信检查结果。'
    case 'invalid_pairing':
    case 'stale_pairing': return '找不到有效配对，请核对配对码、校园账号和设备。'
    case 'attempt_limit': return '尝试次数过多，请稍后重新检查。'
    case 'already_linked':
    case 'stale_link': return '关联已变化，请刷新状态。换绑前需先解除原关联。'
    default: return '无法确认结果，请检查网络并刷新状态。'
  }
}

function parse(reply: Reply, suffix: string): View {
  const { state, student_mask: mask, scopes, expires_at } = reply
  const id = state === 'previewed' ? reply.pairing_id : reply.link_id
  if ((state !== 'previewed' && state !== 'linked' && state !== 'paused') ||
      typeof id !== 'string' || !id || typeof mask !== 'string' || !/[*•…●]/.test(mask) ||
      !Array.isArray(scopes) || !scopes.length || new Set(scopes).size !== scopes.length ||
      !scopes.every(key => typeof key === 'string' && Object.prototype.hasOwnProperty.call(labels, key))) {
    throw new Error('invalid_response')
  }
  const expires = (expires_at || 0) * 1000
  if (state === 'previewed' && (!Number.isSafeInteger(expires_at) || expires <= Date.now())) {
    throw new Error('pair_expired')
  }
  return { kind: state, mask, id, scopes: [...scopes], range: scopes.map(key => labels[key]).join('、'), expires, suffix }
}

// 一个实例仅服务当前挂载的主窗口。切号、离开页面或重新核验都会使之前的异步结果失效。
export function createWechatLink() {
  const view = shallowRef<View>()
  const busy = ref(false)
  const ready = ref(false)
  const hint = ref('')
  const code = ref('')
  const removing = ref(false)
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  let unsubscribe: (() => void) | undefined

  function reset() {
    generation++
    unsubscribe?.()
    unsubscribe = undefined
    clearTimeout(timer)
    clearTimeout(timeout)
    busy.value = ready.value = removing.value = false
    code.value = hint.value = ''
    view.value = undefined
  }

  function expire() {
    reset()
    hint.value = errorText('pair_expired')
  }

  async function send(action: Action, payload: Record<string, unknown>, suffix = '') {
    if (busy.value) return
    reset()
    if (!mainOnly()) {
      hint.value = '请在已登录的 Mini-HBUT 主窗口操作。'
      return
    }
    const auth = useAuthStore()
    const owner = auth.verifiedStudentId
    if (!owner) {
      hint.value = errorText('account_required')
      return
    }
    busy.value = true
    const ticket = generation
    const granting = action === 'resume' || (action === 'confirm' && payload.agree === true)
    const valid = () => ticket === generation && owner === auth.verifiedStudentId && (!granting || canShare())
    unsubscribe = onPrivacyChange('cloudSync', () => {
      reset()
      hint.value = '账号或云同步设置已变化，请刷新状态。'
    })
    timeout = setTimeout(() => {
      if (generation === ticket) {
        reset()
        hint.value = errorText('timeout')
      }
    }, 15000)
    try {
      // 暂停核验和状态读取共用忙碌锁、超时及账号快照。
      if (action === 'status' && pendingWechatPause()) {
        const paused = await flushWechatPause()
        if (!valid() || !paused || pendingWechatPause()) return
      }
      const reply = action === 'confirm' || action === 'resume'
        ? await submitWechatDecision<Reply>(owner, action, payload, valid)
        : await accountAction<Reply>('wechat/' + action, payload)
      if (!valid() || (action === 'status' && pendingWechatPause())) return
      if (reply.ok !== true) throw reply
      if (action === 'preview') {
        const next = parse(reply, suffix)
        if (next.kind !== 'previewed') throw new Error('invalid_response')
        view.value = next
        timer = setTimeout(expire, next.expires - Date.now())
      } else if (action === 'confirm' && reply.state === 'denied' && payload.agree === false) {
        hint.value = '已拒绝本次关联，请回微信检查结果。'
        ready.value = true
      } else if (reply.state === 'unlinked' && (action === 'status' || action === 'unlink')) {
        ready.value = true
        if (action === 'unlink') hint.value = '已解除关联。'
      } else if ((action === 'status' || action === 'resume' || (action === 'confirm' && payload.agree === true)) &&
          (reply.state === 'linked' || reply.state === 'paused')) {
        view.value = parse(reply, '')
        if (action === 'confirm') hint.value = '已关联，请回微信检查结果。'
        if (action === 'resume') hint.value = '请回微信重新验证并查看授权状态。'
      } else {
        throw new Error('invalid_response')
      }
    } catch (error) {
      if (valid()) hint.value = errorText(error)
    } finally {
      if (ticket === generation) {
        clearTimeout(timeout)
        busy.value = false
      }
    }
  }

  function preview() {
    if (!ready.value || busy.value) return
    const value = code.value.trim()
    if (!/^\d{1,32}$/.test(value)) {
      hint.value = '请输入微信小程序显示的完整数字码。'
      return
    }
    return send('preview', { pairing_code: value }, value.slice(-4))
  }

  async function scan(read: () => Promise<string | null>) {
    if (!ready.value || busy.value || !mainOnly()) return
    const ticket = ++generation
    busy.value = true
    code.value = hint.value = ''
    try {
      const value = await read()
      if (ticket !== generation || value === null) return
      // 仅接收配对串，不跳转、不转发网址、深链或其它二维码内容。
      if (!/^[A-Za-z0-9_.~-]{1,256}$/.test(value)) {
        hint.value = '未识别到配对二维码，请改用数字码。'
        return
      }
      busy.value = false
      await send('preview', { pairing_code: value }, value.slice(-4))
    } catch {
      if (ticket === generation) hint.value = '无法扫码，请检查相机权限或改用数字码。'
    } finally {
      if (ticket === generation) busy.value = false
    }
  }

  function decide(agree: boolean) {
    const current = view.value
    if (current?.kind !== 'previewed' || typeof agree !== 'boolean') return
    if (current.expires <= Date.now()) return expire()
    if (agree && !canShare()) {
      hint.value = '请先开启云同步，并核对待处理的暂停操作。'
      return
    }
    return send('confirm', { pairing_id: current.id, scopes: current.scopes, agree })
  }

  function resume() {
    const current = view.value
    if (current?.kind !== 'paused' || !canShare()) return
    return send('resume', { link_id: current.id })
  }

  function unlink() {
    const current = view.value
    if (!removing.value || !current || current.kind === 'previewed') return
    return send('unlink', { link_id: current.id })
  }

  return { busy, ready, view, hint, code, removing, reset, refresh: () => send('status', {}), preview, scan, decide, unlink, resume }
}
