import { computed, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { deferred } from '../../../testing/deferred'
import { normalizeCourse } from '../utils/normalize'
import type { ChaoxingStackFrame } from '../types'
import { useChaoxingCourseNav } from './useChaoxingCourseNav'
import type { ChaoxingHubCore } from './useChaoxingHubCore'

vi.mock('../../../utils/toast', () => ({ showToast: vi.fn() }))

const course = (clazz: string) => normalizeCourse({ course_id: 'same', clazz_id: clazz, name: '课程' })
const outline = {
  success: true,
  task_total: 6,
  task_passed: 2,
  progress_text: '已完成 2 / 6',
  sections: [{ id: 'chapter', tasks: [{ id: '1', completed: false }] }]
}
const hub = (cxInvoke: ReturnType<typeof vi.fn>) => {
  const stack = ref<ChaoxingStackFrame[]>([{ level: 'list' }])
  const core = {
    mutable: { disposed: false }, cxInvoke, stack,
    current: computed(() => stack.value[stack.value.length - 1]),
    pageLoading: ref(false),
    push: (frame: ChaoxingStackFrame) => stack.value.push(frame)
  } as unknown as ChaoxingHubCore
  return { core, ...useChaoxingCourseNav(core) }
}

describe('课程大纲与完成统计', () => {
  it('从大纲复用准确统计，点刷新仍只发一个请求', async () => {
    const invoke = vi.fn().mockResolvedValue(outline)
    const { openCourse, core } = hub(invoke)
    await openCourse(course('a'))
    await openCourse(course('a'), { force: true })
    expect(invoke.mock.calls.map(([name]) => name)).toEqual(['chaoxing_fetch_course_outline', 'chaoxing_fetch_course_outline'])
    expect(core.stack.value).toHaveLength(2)
    expect(core.current.value.progress?.progress_text).toBe('已完成 2 / 6')
  })

  it('先点的课程后返回时，不会把当前班级换回去', async () => {
    const first = deferred()
    const invoke = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(outline)
    const { openCourse, core } = hub(invoke)
    const old = openCourse(course('a'))
    await openCourse(course('b'))
    first.resolve(outline)
    await old
    expect(core.current.value.course?.clazzId).toBe('b')
    expect(core.pageLoading.value).toBe(false)
  })

  it('请求期间打开考试清单，不跳回旧课程', async () => {
    const first = deferred()
    const invoke = vi.fn().mockReturnValue(first.promise)
    const { openCourse, core } = hub(invoke)
    const old = openCourse(course('a'))
    core.push({ level: 'examList' })
    first.resolve(outline)
    await old
    expect(core.current.value.level).toBe('examList')
    expect(core.pageLoading.value).toBe(false)
  })
})
