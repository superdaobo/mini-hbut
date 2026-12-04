/**
 * Issue #1361：教师端学习通「作业 / 考试 / 签到」WebView 承载前端单元测试。
 *
 * 覆盖核心不变量：
 *   1. `fetchTeacherChaoxingWebviewUrl` 每次实时向后端请求最新 `enc`，绝不缓存、绝不 singleflight 复用；
 *   2. URL 强校验：仅放行 `mooc2-ans.chaoxing.com/mooc2-ans/(work/list|exam/test)` 且必带 `ut=t` 与合法 `enc`；
 *   3. `chaoxingCourseWebviewReady` 要求三元组（courseId + classId + cpi）齐全；
 *   4. 组合函数错误映射（缺参 / 会话过期 / 篡改 ut=s 防御）与连续打开不复用旧票据；
 *   5. 视图契约：复用 `ChaoxingEmbedFrame`、非桌面端友好降级、签到官方端提示、零写路径、三语 i18n 完整对齐。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const bridgeMocks = vi.hoisted(() => ({
  bridgePost: vi.fn(),
  invoke: vi.fn()
}))

vi.mock('../../../utils/axios_adapter/bridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../utils/axios_adapter/bridge')>()
  return {
    ...actual,
    hasTauri: false,
    bridgePost: bridgeMocks.bridgePost,
    invoke: bridgeMocks.invoke
  }
})

import { ensureLocaleMessages, messages } from '../../../utils/app_i18n'
import {
  fetchTeacherChaoxingWebviewUrl,
  teacherFetchInFlightCount
} from '../api/teacherApi'
import {
  chaoxingCourseWebviewReady,
  clearTeacherChaoxingSnapshots,
  isValidTeacherChaoxingWebviewUrl,
  useTeacherChaoxingAnalytics,
  type TeacherChaoxingCourse
} from './useTeacherChaoxingAnalytics'

const SAMPLE_COURSE: TeacherChaoxingCourse = {
  key: '267998043|157018968|446042523',
  courseId: '267998043',
  courseName: '计算机制图与表达-1',
  classId: '157018968',
  className: '25建筑学1',
  role: '1',
  cpi: '446042523',
  studentCount: 61
}

const COURSE_WITHOUT_CLASS: TeacherChaoxingCourse = {
  ...SAMPLE_COURSE,
  key: '267998043||446042523',
  classId: '',
  className: ''
}

const makeWorkUrl = (enc: string) =>
  `https://mooc2-ans.chaoxing.com/mooc2-ans/work/list?courseid=267998043&clazzid=157018968&cpi=446042523&enc=${enc}&ut=t`

const makeExamUrl = (enc: string) =>
  `https://mooc2-ans.chaoxing.com/mooc2-ans/exam/test?courseid=267998043&clazzid=157018968&cpi=446042523&enc=${enc}&ut=t`

describe('teacher Chaoxing WebView URL 实时换取与零缓存契约（#1361）', () => {
  beforeEach(() => {
    bridgeMocks.bridgePost.mockReset()
    bridgeMocks.invoke.mockReset()
    clearTeacherChaoxingSnapshots()
  })

  it('连续两次调用必须分别实时请求后端并拿到不同一次性 enc，绝不复用', async () => {
    const enc1 = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const enc2 = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    bridgeMocks.bridgePost
      .mockResolvedValueOnce({
        success: true,
        data: {
          url: makeWorkUrl(enc1),
          target: 'work',
          courseId: '267998043',
          clazzId: '157018968',
          cpi: '446042523',
          oneTimeTicket: true
        }
      })
      .mockResolvedValueOnce({
        success: true,
        data: {
          url: makeWorkUrl(enc2),
          target: 'work',
          courseId: '267998043',
          clazzId: '157018968',
          cpi: '446042523',
          oneTimeTicket: true
        }
      })

    const params = {
      target: 'work' as const,
      courseid: '267998043',
      clazzid: '157018968',
      cpi: '446042523'
    }
    const first = await fetchTeacherChaoxingWebviewUrl(params)
    const second = await fetchTeacherChaoxingWebviewUrl(params)

    expect(bridgeMocks.bridgePost).toHaveBeenCalledTimes(2)
    expect(bridgeMocks.bridgePost).toHaveBeenNthCalledWith(
      1,
      '/v2/teacher/chaoxing-webview-url',
      params
    )
    expect(first.status).toBe('ready')
    expect(second.status).toBe('ready')
    expect(first.data?.url).toBe(makeWorkUrl(enc1))
    expect(second.data?.url).toBe(makeWorkUrl(enc2))
    expect(first.data?.url).not.toBe(second.data?.url)
  })

  it('并发两次调用绕过 singleflight，各自独立换取一次性 enc', async () => {
    const enc1 = '11111111111111111111111111111111'
    const enc2 = '22222222222222222222222222222222'
    bridgeMocks.bridgePost
      .mockResolvedValueOnce({
        success: true,
        data: { url: makeExamUrl(enc1), target: 'exam', oneTimeTicket: true }
      })
      .mockResolvedValueOnce({
        success: true,
        data: { url: makeExamUrl(enc2), target: 'exam', oneTimeTicket: true }
      })

    const params = {
      target: 'exam' as const,
      courseid: '267998043',
      clazzid: '157018968',
      cpi: '446042523'
    }
    const p1 = fetchTeacherChaoxingWebviewUrl(params)
    const p2 = fetchTeacherChaoxingWebviewUrl(params)
    // 不进入 singleflight 复用表
    expect(teacherFetchInFlightCount()).toBe(0)

    const [r1, r2] = await Promise.all([p1, p2])
    expect(bridgeMocks.bridgePost).toHaveBeenCalledTimes(2)
    expect(r1.data?.url).toBe(makeExamUrl(enc1))
    expect(r2.data?.url).toBe(makeExamUrl(enc2))
  })
})

describe('教师端 WebView 参数就绪与 URL 强校验', () => {
  it('chaoxingCourseWebviewReady 要求 courseId + classId + cpi 三元组齐全', () => {
    expect(chaoxingCourseWebviewReady(SAMPLE_COURSE)).toBe(true)
    expect(chaoxingCourseWebviewReady(COURSE_WITHOUT_CLASS)).toBe(false)
    expect(chaoxingCourseWebviewReady({ ...SAMPLE_COURSE, courseId: '' })).toBe(false)
    expect(chaoxingCourseWebviewReady({ ...SAMPLE_COURSE, cpi: '' })).toBe(false)
  })

  it('isValidTeacherChaoxingWebviewUrl 放行合法 ut=t 地址并拒绝伪造/学生/写路径', () => {
    const enc = '0123456789abcdef0123456789abcdef'
    expect(isValidTeacherChaoxingWebviewUrl(makeWorkUrl(enc), 'work')).toBe(true)
    expect(isValidTeacherChaoxingWebviewUrl(makeExamUrl(enc), 'exam')).toBe(true)

    // 路径与目标不匹配
    expect(isValidTeacherChaoxingWebviewUrl(makeWorkUrl(enc), 'exam')).toBe(false)
    expect(isValidTeacherChaoxingWebviewUrl(makeExamUrl(enc), 'work')).toBe(false)

    // 缺 ut=t 或误传学生 ut=s
    expect(
      isValidTeacherChaoxingWebviewUrl(makeWorkUrl(enc).replace('ut=t', 'ut=s'), 'work')
    ).toBe(false)
    expect(
      isValidTeacherChaoxingWebviewUrl(makeWorkUrl(enc).replace('&ut=t', ''), 'work')
    ).toBe(false)

    // 缺 enc 或非法 enc
    expect(
      isValidTeacherChaoxingWebviewUrl(makeWorkUrl('short'), 'work')
    ).toBe(false)

    // 拒绝非 https、伪造域名、签到页与写路径
    expect(
      isValidTeacherChaoxingWebviewUrl(makeWorkUrl(enc).replace('https://', 'http://'), 'work')
    ).toBe(false)
    expect(
      isValidTeacherChaoxingWebviewUrl(
        `https://mooc2-ans.chaoxing.com.evil.com/mooc2-ans/work/list?courseid=1&clazzid=2&cpi=3&enc=${enc}&ut=t`,
        'work'
      )
    ).toBe(false)
    expect(
      isValidTeacherChaoxingWebviewUrl(
        `https://mobilelearn.chaoxing.com/page/sign/signStatistics?courseId=1&classId=2&ut=t`,
        'work'
      )
    ).toBe(false)
    expect(
      isValidTeacherChaoxingWebviewUrl(
        `https://mooc2-ans.chaoxing.com/mooc2-ans/work/submit?courseid=1&clazzid=2&cpi=3&enc=${enc}&ut=t`,
        'work'
      )
    ).toBe(false)
  })
})

describe('useTeacherChaoxingAnalytics().resolveCourseWebviewUrl 行为校验', () => {
  beforeEach(() => {
    bridgeMocks.bridgePost.mockReset()
    clearTeacherChaoxingSnapshots()
  })

  it('缺少 classId 时直接返回缺参错误且不发请求', async () => {
    const composable = useTeacherChaoxingAnalytics({ accountId: () => 'T1001' })
    const res = await composable.resolveCourseWebviewUrl(COURSE_WITHOUT_CLASS, 'work')
    expect(res).toEqual({ ok: false, errorKey: 'teacher.chaoxing.web.missingParams' })
    expect(composable.webviewErrorKey.value).toBe('teacher.chaoxing.web.missingParams')
    expect(bridgeMocks.bridgePost).not.toHaveBeenCalled()
  })

  it('会话过期错误映射为 teacher.error.expired', async () => {
    bridgeMocks.bridgePost.mockResolvedValueOnce({
      success: false,
      error: '学习通会话已过期，请重新登录后重试'
    })
    const composable = useTeacherChaoxingAnalytics({ accountId: () => 'T1001' })
    const res = await composable.resolveCourseWebviewUrl(SAMPLE_COURSE, 'exam')
    expect(res).toEqual({ ok: false, errorKey: 'teacher.error.expired' })
    expect(composable.webviewErrorKey.value).toBe('teacher.error.expired')
    expect(composable.webviewOpeningTarget.value).toBeNull()
  })

  it('防御校验拒绝后端异常返回的 ut=s 链接', async () => {
    bridgeMocks.bridgePost.mockResolvedValueOnce({
      success: true,
      data: {
        url: makeWorkUrl('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa').replace('ut=t', 'ut=s'),
        target: 'work',
        oneTimeTicket: true
      }
    })
    const composable = useTeacherChaoxingAnalytics({ accountId: () => 'T1001' })
    const res = await composable.resolveCourseWebviewUrl(SAMPLE_COURSE, 'work')
    expect(res.ok).toBe(false)
    expect(composable.webviewErrorKey.value).toBe('teacher.error.unknown')
  })

  it('连续两次打开同一课程作业均实时请求并返回最新 URL', async () => {
    const url1 = makeWorkUrl('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
    const url2 = makeWorkUrl('cccccccccccccccccccccccccccccccc')
    bridgeMocks.bridgePost
      .mockResolvedValueOnce({ success: true, data: { url: url1, target: 'work' } })
      .mockResolvedValueOnce({ success: true, data: { url: url2, target: 'work' } })

    const composable = useTeacherChaoxingAnalytics({ accountId: () => 'T1001' })
    const first = await composable.resolveCourseWebviewUrl(SAMPLE_COURSE, 'work')
    const second = await composable.resolveCourseWebviewUrl(SAMPLE_COURSE, 'work')

    expect(first).toEqual({ ok: true, url: url1 })
    expect(second).toEqual({ ok: true, url: url2 })
    expect(bridgeMocks.bridgePost).toHaveBeenCalledTimes(2)
  })
})

describe('视图边界契约与三语 i18n 一致性（#1361）', () => {
  const viewPath = path.join(
    process.cwd(),
    'src/features/teacher/views/TeacherChaoxingAnalyticsView.vue'
  )

  it('TeacherChaoxingAnalyticsView 具备作业/考试 WebView 入口、非桌面降级、签到说明且零写路径', () => {
    const source = readFileSync(viewPath, 'utf8')
    expect(source).toContain('ChaoxingEmbedFrame')
    expect(source).toContain(':use-mobile-ua="false"')
    expect(source).toContain("openCourseWebview('work')")
    expect(source).toContain("openCourseWebview('exam')")
    expect(source).toContain('openSignNotice')
    expect(source).toContain('isTauriDesktopRuntime()')
    expect(source).toContain('teacher.chaoxing.signNotice.summary')
    expect(source).toContain('teacher.chaoxing.fallback.desc')

    // 严禁任何作业提交 / 批改 / 签到发起原生写调用
    for (const forbidden of [
      'chaoxing_checkin_submit',
      'signStatistics',
      'preSign',
      'pptSign',
      '/work/submit',
      '/exam/submit'
    ]) {
      expect(source).not.toContain(forbidden)
    }
  })

  it('三语字典均包含完整的 #1361 教师端 WebView 与签到提示文案', async () => {
    await ensureLocaleMessages('en')
    await ensureLocaleMessages('ja')

    const requiredKeys = [
      'teacher.chaoxing.fallback.desc',
      'teacher.chaoxing.fallback.openWeb',
      'teacher.chaoxing.fallback.title',
      'teacher.chaoxing.signNotice.detail',
      'teacher.chaoxing.signNotice.summary',
      'teacher.chaoxing.signNotice.title',
      'teacher.chaoxing.web.close',
      'teacher.chaoxing.web.exam',
      'teacher.chaoxing.web.examShort',
      'teacher.chaoxing.web.hint',
      'teacher.chaoxing.web.missingParams',
      'teacher.chaoxing.web.nonDesktopHint',
      'teacher.chaoxing.web.openOfficial',
      'teacher.chaoxing.web.opening',
      'teacher.chaoxing.web.signGuide',
      'teacher.chaoxing.web.ticketHint',
      'teacher.chaoxing.web.title',
      'teacher.chaoxing.web.work',
      'teacher.chaoxing.web.workShort'
    ]

    for (const key of requiredKeys) {
      expect(messages['zh-CN'][key], `zh-CN 缺失 ${key}`).toBeTruthy()
      expect(messages.en[key], `en 缺失 ${key}`).toBeTruthy()
      expect(messages.ja[key], `ja 缺失 ${key}`).toBeTruthy()
    }
    expect(messages['zh-CN']['teacher.chaoxing.signNotice.summary']).toBe(
      '教师端签到统计需在学习通官方端查看'
    )
  })
})
