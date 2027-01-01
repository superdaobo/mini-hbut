import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope } from 'vue'
import { communityDisplay, authorName } from './utils/format'
import { createForumSession } from './composables/useForumSession'
import { useForumMe } from './composables/useForumMe'
import { useForumFeed } from './composables/useForumFeed'
import { useForumUserProfile } from './composables/useForumUserProfile'
import { useForumDetail } from './composables/useForumDetail'
import { readForumProfile } from '../../utils/forum_api'
import { getIdentityAccessToken } from '../../utils/identity_access_token'

vi.mock('../../utils/remote_config', () => ({
  fetchRemoteConfig: async () => ({ forum: { api_base: 'https://example.invalid/api/forum' } })
}))
vi.mock('../../utils/identity_access_token.js', () => ({ getIdentityAccessToken: vi.fn(async () => 'synthetic') }))
const owner = '0000000001'
const image = 'data:image/jpeg;base64,/9j/2Q=='
const display = { status: 'ok', nickname: '星星', avatar_url: image, bio: '简介' }
const neutral = { nickname: '', avatar_url: '', bio: '' }
const fetcher = vi.fn<typeof fetch>()
const body = (data: unknown) => new Response(JSON.stringify(data))
let scope = effectScope()
const props = { studentId: owner }

async function create() {
  const s = scope.run(() => createForumSession(props, vi.fn()))!
  await s.buildClient()
  return s
}
beforeEach(() => {
  scope = effectScope()
  props.studentId = owner
  vi.stubGlobal('fetch', fetcher.mockReset())
})
afterEach(() => { scope.stop(); vi.unstubAllGlobals() })

describe('论坛授权读取', () => {
  it('昵称头像和简介独立，仅接受授权 JPEG，作者行无简介', () => {
    const row = { student_id: owner, nickname: '旧名', bio: '历史管理备注', avatar_url: image }
    expect(communityDisplay(row)).toEqual(neutral)
    expect(communityDisplay({ ...row, display_v1: { status: 'ok', bio: '简介' } })).toEqual({ ...neutral, bio: '简介' })
    expect(communityDisplay({ author_display_v1: display }, true)).toEqual({ ...displayFields(), bio: '' })
    for (const avatar_url of ['https://example.invalid', 'data:image/svg+xml;base64,QQ==', 'data:image/jpeg;base64,QQ==']) {
      expect(communityDisplay({ display_v1: { ...display, avatar_url } }).avatar_url).toBe('')
    }
    for (const status of ['unavailable', 'neutral', 'unknown']) {
      expect(communityDisplay({ ...row, display_v1: { ...display, status } })).toEqual(neutral)
    }
  })

  it('旧登录保留业务字段，只认本人且获许可的展示资料', async () => {
    for (const [student_id, projection, name] of [
      [owner, display, '星星'], [owner, undefined, ''], ['other', display, '']
    ] as const) {
      const s = await create()
      vi.mocked(getIdentityAccessToken).mockResolvedValueOnce(null)
      fetcher.mockResolvedValueOnce(body({ token: 'synthetic', profile: {
        student_id, nickname: '旧名', bio: '旧备注', display_v1: projection
      } }))
      await s.client!.getToken()
      expect(s.profile.value.nickname).toBe(name)
      const sent = JSON.parse(String(fetcher.mock.lastCall?.[1]?.body))
      expect(sent).toMatchObject({ student_id: owner, nickname: '同学', avatar_url: '', bio: '' })
    }
  })

  it('清理跨账号旧展示与响应缓存，保留独立管理员凭据', () => {
    const map = new Map(['hbu_forum_profile:old', 'hbu_forum_token:old', 'hbu_forum_cache:old:base:feed',
      'hbu_forum_admin_secret:old', 'unrelated'].map(k => [k, 'synthetic']))
    vi.stubGlobal('localStorage', {
      get length() { return map.size }, key: (n: number) => [...map.keys()][n],
      removeItem: (k: string) => map.delete(k)
    })
    expect(readForumProfile(owner)).toEqual({ ...neutral, admin_secret: '' })
    expect([...map.keys()]).toEqual(['hbu_forum_admin_secret:old', 'unrelated'])
  })

  it('摘要按当前授权重新读取，旧版、失败和撤权不保留旧资料或改变归属', async () => {
    const session = await create()
    const m = useForumMe(session, { loadAdmin: vi.fn(), loadAdminPolls: vi.fn() })
    let projection: unknown = display
    fetcher.mockImplementation(async path => {
      if (!String(path).endsWith('/me/summary')) return body({ items: [] })
      if (projection === null) throw new Error('offline')
      return body({ profile: { student_id: owner, is_admin: true, nickname: owner, display_v1: projection } })
    })
    await m.loadMe()
    expect(session.profile.value).toMatchObject(displayFields())
    expect(m.isAdmin.value).toBe(true)
    for (projection of [undefined, { ...display, status: 'neutral' }, null]) {
      await m.loadMe()
      expect(session.profile.value).toMatchObject(neutral)
      expect(session.studentId).toBe(owner)
    }
    expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith('/me/summary'))).toHaveLength(4)
  })

  it('列表、详情和回复重新读取，失效后不使用缓存作者', async () => {
    const session = await create()
    const feed = useForumFeed(session, { loadMe: vi.fn() })
    const details = useForumDetail(session, {
      bookmarkedIds: computed(() => new Set<number>()), loadMe: vi.fn(),
      uploadFiles: vi.fn(), syncUploadQueueForScope: vi.fn()
    })
    const thread = { id: 1, author_student_id: owner, author_display_v1: display }
    fetcher.mockResolvedValueOnce(body({ items: [thread] }))
      .mockResolvedValueOnce(body({ thread, replies: [thread] }))
      .mockResolvedValueOnce(body({ thread: { id: 1, author_student_id: owner }, replies: [] }))
      .mockRejectedValue(new Error('offline'))
    await feed.loadThreads()
    expect(authorName(feed.displayThreads.value[0])).toBe(display.nickname)
    await details.openThread(thread)
    expect(authorName(details.threadDetail.value?.replies?.[0])).toBe(display.nickname)
    await details.openThread(thread)
    expect(authorName(details.currentThread.value)).toBe('同学')
    await details.openThread(thread)
    expect(authorName(details.currentThread.value)).toBe('同学')
    await feed.loadThreads()
    expect(feed.displayThreads.value).toEqual([])
  })

  it('用户主页并发切换后迟到的昵称不覆盖新主页，换号期间不再发请求', async () => {
    const s = await create()
    const page = useForumUserProfile(s, { displayThreads: computed(() => []) })
    let resolve!: (r: Response) => void
    const slow = new Promise<Response>(done => { resolve = done })
    fetcher.mockReturnValueOnce(slow).mockResolvedValueOnce(body({
      profile: { student_id: 'other', display_v1: { status: 'neutral' } }
    }))
    const first = page.openUserProfile(owner)
    await page.openUserProfile('other')
    resolve(body({ profile: { student_id: owner, display_v1: display } }))
    await first
    expect(page.viewedProfileInfo.value).toEqual({ student_id: 'other', ...neutral })
    props.studentId = 'new'
    await page.refreshUserProfile()
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(page.viewedProfileInfo.value).toMatchObject(neutral)
  })
})

function displayFields() {
  return { nickname: display.nickname, avatar_url: image, bio: display.bio }
}
