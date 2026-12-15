// 学习通「作业 / 考试」只查不做清单（P4-B，#1343）
//
// 硬边界：这里只取「有哪些、什么时候截止/开考」，**不提供任何作答/提交/交卷入口**。
// 唯一动作是「打开学习通官方页」（应用内 WebView，已自动登录）。
//
// 一次聚合，作业与考试两个视图。点击后才解析临时跳转地址。
import { ref, type Ref } from 'vue'
import { t } from '../../../utils/app_i18n'
import { beginDeadlineUpdate } from '../../../utils/study_deadlines'
import type { ChaoxingHubCore } from './useChaoxingHubCore'

/** 一条待办（作业或考试） */
export interface ChaoxingTaskItem {
  id: string
  name: string
  course: string
  course_id: string
  clazz_id: string
  cpi: string
  semester: string
  /** work / exam */
  event_type: string
  deadline_ms: number | null
  deadline_text: string
  question_num: number | null
  avg_finish_rate: number | null
  finished: boolean
}

/** 清单统计 */
export interface ChaoxingTaskStats {
  pending_work: number
  pending_exam: number
  overdue: number
  due_within_3d: number
  finished_work: number
}

export interface ChaoxingTaskNearest {
  name: string
  course: string
  deadline_text: string
}

interface TaskSection {
  success: boolean
  items: ChaoxingTaskItem[]
  stats?: Partial<ChaoxingTaskStats>
  nearest?: ChaoxingTaskNearest | null
  failed_courses?: number
  cache_stale?: boolean
  cache_age_seconds?: number
}

const validSection = (value: unknown, kind: 'work' | 'exam'): value is TaskSection => {
  if (!value || typeof value !== 'object') return false
  const section = value as Partial<TaskSection>
  return section.success === true && Array.isArray(section.items) &&
    section.items.every((item) => item?.event_type === kind && typeof item.id === 'string' && typeof item.name === 'string')
}

const emptyStats = (): ChaoxingTaskStats => ({
  pending_work: 0,
  pending_exam: 0,
  overdue: 0,
  due_within_3d: 0,
  finished_work: 0
})

export interface ChaoxingTasksApi {
  works: Ref<ChaoxingTaskItem[]>
  exams: Ref<ChaoxingTaskItem[]>
  workStats: Ref<ChaoxingTaskStats>
  examStats: Ref<ChaoxingTaskStats>
  nearestWork: Ref<ChaoxingTaskNearest | null>
  nearestExam: Ref<ChaoxingTaskNearest | null>
  tasksLoading: Ref<boolean>
  tasksError: Ref<string>
  tasksStale: Ref<boolean>
  tasksLoaded: Ref<boolean>
  loadTasks: (options?: { force?: boolean }) => Promise<void>
  disposeTasks: () => void
  openWorkList: () => void
  openExamList: () => void
  resolveTaskUrl: (item: ChaoxingTaskItem) => Promise<string>
}

export const useChaoxingTasks = (core: ChaoxingHubCore): ChaoxingTasksApi => {
  const works = ref<ChaoxingTaskItem[]>([])
  const exams = ref<ChaoxingTaskItem[]>([])
  const workStats = ref<ChaoxingTaskStats>(emptyStats())
  const examStats = ref<ChaoxingTaskStats>(emptyStats())
  const nearestWork = ref<ChaoxingTaskNearest | null>(null)
  const nearestExam = ref<ChaoxingTaskNearest | null>(null)
  const tasksLoading = ref(false)
  const tasksError = ref('')
  const tasksLoaded = ref(false)
  const tasksStale = ref(false)
  let sequence = 0
  let complete = false
  let staleRefreshTimer: ReturnType<typeof setTimeout> | null = null

  const clearStaleRefreshTimer = () => {
    if (staleRefreshTimer === null) return
    clearTimeout(staleRefreshTimer)
    staleRefreshTimer = null
  }

  const loadTasks = async ({ force = false } = {}) => {
    if (core.mutable.disposed || tasksLoading.value) return
    const request = ++sequence
    const owner = core.studentId
    const publish = beginDeadlineUpdate(owner, core.demo)
    const current = () => !core.mutable.disposed && request === sequence && owner === core.studentId
    clearStaleRefreshTimer()
    tasksLoading.value = true
    tasksError.value = ''
    try {
      const batch: { success?: boolean; works?: unknown; exams?: unknown } | null = await core.cxInvoke('chaoxing_fetch_tasks_all_courses', { force })
      if (!current()) return
      if (batch?.success !== true || !validSection(batch.works, 'work') || !validSection(batch.exams, 'exam')) {
        throw new Error('invalid task list')
      }
      const { works: workRes, exams: examRes } = batch
      publish(workRes, examRes)
      const partial = (workRes.failed_courses ?? 0) > 0 || (examRes.failed_courses ?? 0) > 0
      if (partial && complete) {
        tasksError.value = t('chaoxing.tasks.retained')
        return
      }

      // 两栏必须来自同一个有效响应。只有首次加载没有完整快照时，才展示部分数据。
      works.value = workRes.items
      exams.value = examRes.items
      workStats.value = { ...emptyStats(), ...workRes.stats, pending_work: works.value.length }
      examStats.value = { ...emptyStats(), ...examRes.stats, pending_exam: exams.value.length }
      nearestWork.value = workRes.nearest ?? null
      nearestExam.value = examRes.nearest ?? null
      complete = !partial
      tasksLoaded.value = true
      tasksStale.value = Boolean(workRes.cache_stale || examRes.cache_stale)
      if (partial) tasksError.value = t('chaoxing.tasks.partial')
      if (tasksStale.value && !force) {
        staleRefreshTimer = setTimeout(() => {
          staleRefreshTimer = null
          if (current()) void loadTasks({ force: true })
        }, 600)
      }
    } catch {
      if (current()) tasksError.value = t(complete ? 'chaoxing.tasks.retained' : 'chaoxing.tasks.unavailable')
    } finally {
      if (current()) tasksLoading.value = false
    }
  }

  const disposeTasks = () => {
    sequence++
    clearStaleRefreshTimer()
    complete = false
    tasksLoading.value = false
    tasksLoaded.value = false
    tasksStale.value = false
    tasksError.value = ''
    works.value = []
    exams.value = []
    workStats.value = emptyStats()
    examStats.value = emptyStats()
    nearestWork.value = null
    nearestExam.value = null
  }

  const openWorkList = () => {
    core.push({ level: 'workList' })
    if (!tasksLoaded.value) void loadTasks()
  }

  const openExamList = () => {
    core.push({ level: 'examList' })
    if (!tasksLoaded.value) void loadTasks()
  }

  /**
   * 点击「打开学习通」时**实时**取直达链接。
   *
   * `enc` 是短时票据，聚合列表里的 URL 可能已过期；这里只对**单门课**重新拉一次待办，
   * 失败就回落到课程列表首页（不阻塞打开）。
   */
  const resolveTaskUrl = async (item: ChaoxingTaskItem): Promise<string> => {
    if (core.mutable.disposed) return ''
    const request = sequence
    try {
      const res = await core.cxInvoke('chaoxing_resolve_task_url', {
        courseId: item.course_id,
        clazzId: item.clazz_id,
        cpi: item.cpi || '',
        name: item.course || '',
        semester: item.semester || '',
        taskId: item.id,
        eventType: item.event_type
      })
      if (core.mutable.disposed || request !== sequence) return ''
      if (res?.success && typeof res.url === 'string') return res.url
    } catch {
      // 静默：回落到课程列表
    }
    return ''
  }

  return {
    works,
    exams,
    workStats,
    examStats,
    nearestWork,
    nearestExam,
    tasksLoading,
    tasksError,
    tasksLoaded,
    tasksStale,
    loadTasks,
    disposeTasks,
    openWorkList,
    openExamList,
    resolveTaskUrl
  }
}
