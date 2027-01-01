import { computed, ref } from 'vue'
import { accountAction, currentAccount } from './accountApi'

export const environments = ['sandbox', 'live'] as const
export const scopes = ['openid', 'display_profile', 'profile_bio'] as const
type Environment = typeof environments[number]
type Scope = typeof scopes[number]
type Operation = 'rotate' | 'disable' | 'probe'
type Proposal = {
  name: string, description: string, operator: string, launch_url: string, callback: string
  purposes: Partial<Record<Scope, string>>
}
type Stats = { total: number, errors: number, categories?: Record<string, number> }
type App = {
  app_id: string, version: number, state: 'pending' | 'approved' | 'rejected' | 'disabled',
  reason: string, proposal: Proposal, live: Proposal | null, listed: boolean,
  sandbox_id: string, sandbox_callback: string, sandbox_ready: boolean, live_id: string,
  stats: Partial<Record<Environment, Stats>>,
  recent: { at: number, env: string, outcome: string }[],
  audit: { at: number, action: string, version: number }[]
}
type Result = { ok: boolean, reason?: string, apps?: App[], app?: App, secret?: string, probe?: { sample?: unknown } }

const text = (v: unknown) => typeof v === 'string' ? v.trim() : ''

export function proposal(source?: Proposal): Proposal {
  const purposes: Proposal['purposes'] = { openid: text(source?.purposes?.openid) }
  for (const key of scopes.slice(1)) {
    if (source?.purposes && key in source.purposes) purposes[key] = text(source.purposes[key])
  }
  return {
    name: text(source?.name), description: text(source?.description), operator: text(source?.operator),
    launch_url: text(source?.launch_url), callback: text(source?.callback), purposes
  }
}

function address(value: string, sandbox = false) {
  if (!/^https?:\/\/[^/?#]+/i.test(value) || /[?#\\\s]/.test(value) || value.split('/')[2].includes('@')) return null
  try {
    const url = new URL(value)
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    return url.protocol === 'https:' || (sandbox && loopback) ? url : null
  } catch {
    return null
  }
}

export function applicationError(form: Proposal) {
  const data = proposal(form)
  if (!data.name || !data.operator || !data.description || !data.launch_url || !data.callback) return 'required'
  if (Object.values(data.purposes).some(value => !value)) return 'purposeRequired'
  const launch = address(data.launch_url)
  return launch && launch.origin === address(data.callback)?.origin ? '' : 'urlError'
}

// 按公开字段构造列表和详情，不把整个响应（尤其是轮换响应）放进响应式状态。
function readApp(app: App): App {
  if (!text(app?.app_id) || !Number.isSafeInteger(app.version) || app.version < 0 ||
      !['pending', 'approved', 'rejected', 'disabled'].includes(app.state) || !app.proposal) {
    throw new Error('invalid_app')
  }
  const stats: App['stats'] = {}
  for (const env of environments) {
    const row = app.stats?.[env]
    if (!row || !Number.isSafeInteger(row.total) || row.total < 0) continue
    // 旧响应只给总数，新版按失败原因计数。仅消费已定义的分类，避免直接展示上游原文。
    const errors: unknown = row.errors
    if (typeof errors === 'number' && Number.isSafeInteger(errors) && errors >= 0) {
      stats[env] = { total: row.total, errors }
    } else if (errors && typeof errors === 'object' && !Array.isArray(errors)) {
      const categories: Record<string, number> = {}
      for (const [reason, count] of Object.entries(errors)) {
        if (!Number.isSafeInteger(count) || count < 1) continue
        const key = ['invalid_client', 'invalid_scope', 'invalid_callback', 'access_denied',
          'invalid_grant', 'unavailable'].includes(reason) ? reason : 'other'
        categories[key] = (categories[key] || 0) + count
      }
      stats[env] = { total: row.total, errors: Object.values(categories).reduce((a, b) => a + b, 0), categories }
    }
  }
  return {
    app_id: app.app_id, version: app.version, state: app.state, reason: text(app.reason),
    proposal: proposal(app.proposal), live: app.live ? proposal(app.live) : null,
    sandbox_id: text(app.sandbox_id), sandbox_callback: text(app.sandbox_callback),
    sandbox_ready: app.sandbox_ready === true, live_id: text(app.live_id), listed: app.listed === true,
    stats,
    recent: (app.recent ?? []).map(({ at, env, outcome }) => ({ at, env, outcome })),
    audit: (app.audit ?? []).map(({ at, action, version }) => ({ at, action, version }))
  }
}

export function useDeveloper(showOnce: (value: string) => void, clearSensitive: () => void) {
  const owner = currentAccount()
  const apps = ref<App[]>()
  const selected = ref('')
  const app = computed(() => apps.value?.find(item => item.app_id === selected.value))
  const editing = ref(false)
  const draft = ref(proposal())
  const operation = ref<Operation>()
  const env = ref<Environment>('sandbox')
  const callback = ref('')
  const requested = ref<Scope[]>(['openid'])
  const sample = ref('')
  const busy = ref(false)
  const needsRefresh = ref(false)
  const notice = ref('')
  let epoch = 0
  let disposed = false
  const current = () => !disposed && !!owner && currentAccount() === owner

  function cancel() {
    clearSensitive()
    sample.value = ''
    operation.value = undefined
    editing.value = false
    callback.value = ''
    requested.value = ['openid']
    if (!needsRefresh.value) notice.value = ''
  }

  function suspend() {
    // 切后台时使在途轮换、探测响应作废，即使稍后切回也不能再次显示。
    if (operation.value) {
      if (busy.value) {
        ++epoch
        busy.value = false
        needsRefresh.value = true
        notice.value = 'uncertain'
      }
      cancel()
    } else {
      clearSensitive()
      sample.value = ''
    }
  }

  function dispose() {
    disposed = true
    ++epoch
    cancel()
    apps.value = undefined
    draft.value = proposal()
    selected.value = ''
  }

  async function send(action: 'list' | 'create' | 'submit' | Operation, body: Record<string, unknown> = {}) {
    if (busy.value || !current() || (needsRefresh.value && action !== 'list')) return
    const target = app.value
    const scoped = action !== 'list' && action !== 'create'
    if (scoped && !target) return
    const identity = scoped && target ? { app_id: target.app_id, version: target.version } : {}
    const request = ++epoch
    const valid = () => request === epoch && current()
    busy.value = true
    notice.value = ''
    sample.value = ''
    try {
      const result = await accountAction<Result>('developer/action', { action, ...identity, ...body })
      if (!valid()) return
      if (result?.ok === false) {
        if (result.reason === 'version_conflict' || result.reason === 'stale_version') {
          needsRefresh.value = true
          notice.value = 'conflict'
          cancel()
        } else {
          notice.value = action === 'probe' ? 'probeFailed' : action === 'list' ? 'loadFailed' : 'rejectedAction'
        }
        return
      }
      if (result?.ok !== true) throw new Error('invalid_result')
      if (action === 'list') {
        if (!Array.isArray(result.apps)) throw new Error('invalid_apps')
        const rows = result.apps.map(readApp)
        if (new Set(rows.map(item => item.app_id)).size !== rows.length) throw new Error('duplicate')
        apps.value = rows
        if (!app.value) selected.value = ''
        needsRefresh.value = false
        cancel()
        return
      }
      if (action === 'probe') {
        // 只展示合成样例，拒绝回显输入或携带凭据的异常回包。
        const value = JSON.stringify(result.probe?.sample, null, 2)
        if (!value || value.includes(JSON.stringify(body.secret).slice(1, -1)) ||
            /"(?:secret|client_secret|access_token|refresh_token|password)"\s*:/i.test(value)) {
          throw new Error('invalid_sample')
        }
        cancel()
        sample.value = value
        return
      }
      if (action === 'rotate' && !text(result.secret)) throw new Error('missing_secret')
      if (result.app) {
        const updated = readApp(result.app)
        if (scoped && updated.app_id !== target?.app_id) throw new Error('wrong_app')
        apps.value = [updated, ...(apps.value ?? []).filter(item => item.app_id !== updated.app_id)]
        selected.value = updated.app_id
      } else if (action === 'create' || action === 'submit') {
        throw new Error('missing_app')
      } else {
        // 若写响应只返回操作结果，刷新后才能使用新的版本号。
        needsRefresh.value = true
      }
      cancel()
      notice.value = needsRefresh.value ? 'refreshAfter' : action === 'disable' ? 'stopped' :
        action === 'rotate' ? 'rotated' : 'submitted'
      if (action === 'rotate') showOnce(result.secret!)
    } catch {
      if (!valid()) return
      if (action === 'list' || action === 'probe') {
        notice.value = action === 'list' ? 'loadFailed' : 'probeFailed'
      } else {
        needsRefresh.value = true
        notice.value = 'uncertain'
        cancel()
      }
    } finally {
      if (valid()) busy.value = false
    }
  }

  function refresh() {
    if (busy.value) return
    cancel()
    needsRefresh.value = true
    return send('list')
  }

  function choose(id = '') {
    if (busy.value) return
    cancel()
    selected.value = id
  }

  function edit() {
    if (busy.value || needsRefresh.value || !apps.value) return
    cancel()
    draft.value = proposal(app.value?.proposal)
    editing.value = true
  }

  function submit() {
    if (!editing.value || busy.value) return
    const problem = applicationError(draft.value)
    if (problem) { notice.value = problem; return }
    return send(app.value ? 'submit' : 'create', proposal(draft.value))
  }

  function begin(action: Operation, environment: Environment) {
    if (!app.value || busy.value || needsRefresh.value) return
    if (action === 'probe' && (environment !== 'sandbox' || !app.value.sandbox_ready)) return
    cancel()
    operation.value = action
    env.value = environment
    callback.value = app.value.sandbox_callback
  }

  function confirm(secret = '') {
    const action = operation.value
    if (!action || busy.value || !app.value) return
    if (action === 'disable') return send(action, { env: env.value })
    const url = callback.value.trim()
    if (action === 'rotate') {
      if (env.value === 'sandbox' && url) {
        if (!address(url, true)) { notice.value = 'sandboxUrl'; return }
        return send(action, { env: 'sandbox', sandbox_callback: url })
      }
      return send(action, { env: env.value })
    }
    if (!secret.trim() || !address(url, true) || !requested.value.includes('openid')) {
      notice.value = 'probeInput'
      return
    }
    return send('probe', { secret, callback: url, scopes: [...requested.value] })
  }

  return { owner, apps, app, editing, draft, operation, env, callback, requested, sample, busy, needsRefresh,
    notice, refresh, choose, edit, submit, begin, confirm, cancel, suspend, dispose }
}
