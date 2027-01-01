import { getIdentityAccessToken } from '../../utils/identity_access_token'
import { fetchRemoteConfig } from '../../utils/remote_config'
import { buildForumApiBases } from '../../utils/forum_api'
import { isViewAllowed } from '../../config/app_store_policy'
import { currentAccount } from './accountApi'
import { publicNickname } from '../forum/utils/format'

type Action = 'preview' | 'confirm' | 'cancel'
export type Candidate = { nickname: string, id: string, expires: number }
export type ImportResult = { status: string, candidate?: Candidate }
export type ImportCall = (action: Action, id?: string) => Promise<ImportResult>

const failures: Record<string, string> = {
  preview_expired: 'expired', version_conflict: 'conflict', import_denied: 'denied',
  import_disabled: 'unavailable', profile_unavailable: 'unavailable',
  invalid_import_request: 'invalidRequest'
}

// 仅使用当前 Identity 会话。每个步骤先核对本人，预览凭据不跨端点，写请求绝不重放。
export function communityImport(owner: string, active: () => boolean): ImportCall {
  let endpoint = ''
  const assertCurrent = () => {
    if (!owner || !active() || currentAccount() !== owner ||
        !isViewAllowed('forum', { isLoggedIn: true, isDemoSession: false })) throw new Error('denied')
  }

  return async (action, id) => {
    if (!['preview', 'confirm', 'cancel'].includes(action)) throw new Error('invalidRequest')
    assertCurrent()
    const config = await fetchRemoteConfig()
    const base = buildForumApiBases(config.forum, config.backend)[0]
    if (!base || (action !== 'preview' && (!id || endpoint !== base))) throw new Error('unavailable')
    const url = new URL(base)
    if (url.username || url.password || url.search || url.hash ||
        (url.protocol !== 'https:' && !(import.meta.env.DEV && url.protocol === 'http:' &&
          ['127.0.0.1', 'localhost'].includes(url.hostname)))) throw new Error('unavailable')
    assertCurrent()
    const token = await getIdentityAccessToken()
    if (!token) throw new Error('denied')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15_000)
    const request = async (post: boolean) => {
      assertCurrent()
      const path = post ? '/me/profile/v1/import/' + action : '/me/summary'
      const response = await fetch(base + path, {
        method: post ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: post ? JSON.stringify(action === 'preview' ? {} : { preview_id: id }) : undefined,
        signal: controller.signal, cache: 'no-store', credentials: 'omit', redirect: 'error'
      })
      const result = await response.json().catch(() => null)
      assertCurrent()
      if (!response.ok || !result || result.error || result.ok === false) {
        if ([401, 403].includes(response.status) || result?.error) throw new Error('denied')
        if ([404, 405, 503].includes(response.status)) throw new Error('unavailable')
        if (response.status === 422) throw new Error('invalidRequest')
        const detail = result?.detail
        throw new Error(typeof detail === 'string' && Object.prototype.hasOwnProperty.call(failures, detail) ? failures[detail] : 'uncertain')
      }
      return result
    }
    try {
      const summary = await request(false)
      if (summary.profile?.student_id !== owner) throw new Error('denied')
      const started = Date.now()
      const result = await request(true)
      if (action === 'preview') {
        if (result.status === 'no_candidate') return { status: 'noCandidate' }
        if (result.status === 'already_set') return { status: 'alreadySet' }
        const nickname = publicNickname(result.nickname, owner, result.student_name)
        const seconds = result.expires_in
        if (result.status !== 'preview' || !nickname || typeof result.preview_id !== 'string' ||
            !result.preview_id.trim() || !Number.isInteger(seconds) || seconds < 1 || seconds > 300) {
          throw new Error('unavailable')
        }
        endpoint = base
        return { status: 'preview', candidate: { nickname, id: result.preview_id, expires: started + seconds * 1000 } }
      }
      if (action === 'cancel' && result.status === 'cancelled') return { status: 'cancelled' }
      if (action !== 'confirm' || result.status !== 'confirmed') throw new Error('uncertain')
      // 确认已经生效。即使摘要重读失败，也要回到本人资料重新核对，不能再次确认。
      const refreshed = await request(false).catch(() => null)
      if (refreshed?.profile?.student_id !== owner) throw new Error('uncertain')
      return { status: 'imported' }
    } finally {
      clearTimeout(timer)
    }
  }
}
