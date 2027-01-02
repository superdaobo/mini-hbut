import { ref } from 'vue'
import { readFailureNotice, requireSuccess, verifyForRead } from './accountApi'

type Scope = { scope: string, purpose: string, fields: string[] }
export type Grant = {
  app_id: string, name: string, operator: string, scopes: Scope[],
  approved_at: number, last_used_at: number | null, expires_at: number | null, revision: number
}

const timestamp = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 8640000000000
const nonempty = (s: unknown) => typeof s === 'string' && !!s.trim()

function valid(g: Grant) {
  return g && [g.app_id, g.name, g.operator].every(nonempty) &&
    Number.isSafeInteger(g.revision) && g.revision >= 0 && timestamp(g.approved_at) &&
    (g.last_used_at === null || timestamp(g.last_used_at)) &&
    (g.expires_at === null || timestamp(g.expires_at)) &&
    Array.isArray(g.scopes) && g.scopes.length > 0 && g.scopes.every(s =>
      s && nonempty(s.scope) && nonempty(s.purpose) && Array.isArray(s.fields) && s.fields.every(nonempty))
}

export function useGrants() {
  const grants = ref<Grant[]>()
  const target = ref<Grant>()
  const notice = ref('')
  const busy = ref(false)

  async function refresh(verify = false) {
    if (busy.value) return
    busy.value = true
    notice.value = ''
    grants.value = target.value = undefined
    try {
      if (verify === true) await verifyForRead()
      const { grants: items } = await requireSuccess('grants/list', {})
      if (!Array.isArray(items) || !items.every(valid) ||
          new Set(items.map(g => g.app_id)).size !== items.length) throw new Error('bad_response')
      grants.value = items
    } catch (error) {
      notice.value = readFailureNotice(error)
    } finally {
      busy.value = false
    }
  }

  async function revoke() {
    if (busy.value || !target.value || !grants.value?.includes(target.value)) return
    const { app_id, revision } = target.value
    busy.value = true
    notice.value = ''
    try {
      const result = await requireSuccess('grants/revoke', { app_id, revision })
      if (result.revoked !== true) throw new Error('bad_response')
      grants.value = grants.value.filter(g => g.app_id !== app_id)
      notice.value = 'revoked'
    } catch {
      // 回包丢失或授权版本变化时不重放，重新读取并由本人再次选择。
      grants.value = undefined
      notice.value = 'revokeError'
    } finally {
      target.value = undefined
      busy.value = false
    }
  }
  return { grants, target, notice, busy, refresh, revoke }
}
