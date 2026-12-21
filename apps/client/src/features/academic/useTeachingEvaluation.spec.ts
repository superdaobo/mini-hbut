import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { invokeNative, isTauriRuntime } from '../../platform/native'
import { openExternal } from '../../utils/external_link'
import { setAcademicAccount } from './academicSession'
import { OFFICIAL_EVAL_URL } from './teachingEvaluation'
import { useTeachingEvaluation } from './useTeachingEvaluation'

vi.mock('../../platform/native', () => {
  const isTauri = vi.fn()
  return {
    invokeNative: vi.fn(),
    isTauriRuntime: isTauri,
    isNativeHostRuntime: () => isTauri()
  }
})
vi.mock('../../utils/external_link', () => ({ openExternal: vi.fn() }))

const survey = { id: '72', title: '示例', has_finished: 0, questionnaire_status: 0, is_stop_send: 0 }
const list = { success: true, protocol_ready: true, items: [survey] }
const form = { ...list, detail: { eval_id: '72', targets: [{ submit_status: 0 }] } }
const call = vi.mocked(invokeNative)
const open = vi.mocked(openExternal)
const sid = ref('a')
let scope = effectScope()
const create = () => scope.run(() => useTeachingEvaluation(() => sid.value))!
const flush = async () => { await Promise.resolve(); await Promise.resolve() }

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(isTauriRuntime).mockReturnValue(true)
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
  scope = effectScope()
  sid.value = 'a'
  setAcademicAccount('a')
})
afterEach(() => {
  scope.stop()
  setAcademicAccount('')
  vi.unstubAllGlobals()
})

describe('学生评教会话', () => {
  it('切换账号或返回后不显示旧请求数据', async () => {
    let release!: (value: unknown) => void
    call.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
      .mockResolvedValueOnce({ ...list, items: [] })
    const page = create()
    expect(call).toHaveBeenCalledWith('teaching_eval_list', { studentId: 'a' })
    setAcademicAccount('b')
    sid.value = 'b'
    release(list)
    await flush()
    expect(page.items.value).toEqual([])
    expect(page.loading.value).toBe(false)
    call.mockResolvedValueOnce(list)
    await page.refresh()
    expect(page.items.value).toEqual([survey])
    call.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    const task = page.select(survey)
    expect(call).toHaveBeenLastCalledWith('teaching_eval_form', { studentId: 'b', evalId: '72' })
    page.close()
    release(form)
    await task
    expect(page.selected.value).toBeNull()
    expect(page.targets.value).toEqual([])
    expect(page.loading.value).toBe(false)
  })

  it('新请求先完成不被覆盖，退出后清空问卷和明细', async () => {
    let release!: (value: unknown) => void
    call.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
      .mockResolvedValueOnce(list).mockResolvedValueOnce(form)
    const page = create()
    await page.refresh()
    await page.select(survey)
    release({ ...list, items: [] })
    await flush()
    expect(page.targets.value).toEqual([{ submit_status: 0 }])
    setAcademicAccount('')
    expect(page.selected.value).toBeNull()
    expect(page.items.value).toEqual([])
    expect(page.targets.value).toEqual([])
  })

  it('登录失效、格式异常和原生异常不会呈现为暂无任务或透传异常正文', async () => {
    call.mockResolvedValueOnce(list).mockResolvedValueOnce({ success: false, error_code: 'need_login' })
      .mockResolvedValueOnce({ ...list, protocol_ready: false }).mockRejectedValueOnce(new Error('private'))
    const page = create()
    await flush()
    await page.select(survey)
    expect(page.error.value).toBe('need_login')
    expect(page.items.value).toEqual([])
    expect(page.selected.value).toBeNull()
    await page.refresh()
    expect(page.error.value).toBe('invalid_response')
    await page.refresh()
    expect(page.error.value).toBe('unavailable')
  })

  it('只有离开官网再返回时刷新一次，状态只取自重新查询，绝无提交命令', async () => {
    open.mockResolvedValue(true)
    call.mockResolvedValueOnce(list).mockResolvedValueOnce(form)
      .mockResolvedValueOnce({ ...form, items: [{ ...survey, has_finished: 1 }], detail: { eval_id: '72', targets: [{ submit_status: 2 }] } })
    const page = create()
    await flush()
    await page.select(survey)
    await page.openOfficial()
    expect(open.mock.calls[0][0]).toContain('questionnaireId=72')
    expect(page.selected.value?.has_finished).toBe(0)
    window.dispatchEvent(new Event('focus'))
    expect(call).toHaveBeenCalledTimes(2)
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    await flush()
    expect(page.selected.value?.has_finished).toBe(1)
    expect(call.mock.calls.map(([name]) => name)).toEqual(['teaching_eval_list', 'teaching_eval_form', 'teaching_eval_form'])
    scope.stop()
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))
    expect(call).toHaveBeenCalledTimes(3)
  })

  it('浏览器或服务器不可用仍提供官方入口，打开失败不伪造结果', async () => {
    vi.mocked(isTauriRuntime).mockReturnValue(false)
    open.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('private'))
    const page = create()
    expect(page.error.value).toBe('client_only')
    await page.openOfficial()
    expect(open).toHaveBeenCalledWith(OFFICIAL_EVAL_URL)
    expect(page.openFailed.value).toBe(true)
    await page.openOfficial()
    expect(page.openFailed.value).toBe(true)
    expect(call).not.toHaveBeenCalled()
  })
})
