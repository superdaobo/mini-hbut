<script setup lang="ts">
/**
 * 课表页面入口（编排层）。
 * 原巨型单文件（约 4900 行）已按职责拆分至 src/features/schedule/**：
 *  - composables：数据加载 / 学期周次 / 布局派生 / 课程编辑 / 导入导出 / 云同步 / 弹层状态
 *  - components：顶部导航 / 抽屉 / 课表网格 / 详情 / 添加编辑 / 管理 / 周选择器 / 确认框 / 横幅
 *  - utils：颜色分配 / 布局合并 / 日历事件 / 导入导出 / 学期派生 / 弹窗存储 等纯函数
 * 本文件仅保留：props/emits 契约、composable 组合、事件接线、Widget 深链接与生命周期编排。
 */
import { computed, defineAsyncComponent, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, useTemplateRef, watch } from 'vue'
import { captureAcademicSession } from '../features/academic/academicSession'
defineOptions({ name: 'ScheduleView' })
import {
  clearScheduleLock,
  consumeScheduleSwitchPending,
  isAutoScheduleLockReason,
  readScheduleLock,
  readScheduleLockDetail,
  warmupScheduleForStudent,
  writeScheduleLock
} from '../utils/schedule_prefetch.js'
import { CLOUD_SYNC_UPDATED_EVENT } from '../utils/cloud_sync.js'
import { getScheduleInvalidationRevision } from '../utils/schedule_invalidation'
import { pushDebugLog } from '../utils/debug_logger'
import { formatRelativeTime } from '../utils/time.js'

import { useAuthStore } from '../stores/auth'
import { isTeacherRole } from '../config/role_capabilities.js'
// 教师班级/教室课表按需懒加载，避免学生端及官网演示冷切周视图课表时同步拉取教师端代码
const TeacherClassScheduleView = defineAsyncComponent(
  () => import('../features/teacher/views/TeacherClassScheduleView.vue')
)
const TeacherRoomScheduleView = defineAsyncComponent(
  () => import('../features/teacher/views/TeacherRoomScheduleView.vue')
)
import { useConfirmDialog } from '../features/schedule/composables/useConfirmDialog'
import { useScheduleMenu } from '../features/schedule/composables/useScheduleMenu'
import { useScheduleSemester } from '../features/schedule/composables/useScheduleSemester'
import { useScheduleData } from '../features/schedule/composables/useScheduleData'
import { useScheduleSessionRecovery } from '../features/schedule/composables/useScheduleSessionRecovery'
import { useScheduleTarget } from '../features/schedule/composables/useScheduleTarget'
import { useScheduleGrid } from '../features/schedule/composables/useScheduleGrid'
import { useScheduleDetail } from '../features/schedule/composables/useScheduleDetail'
import { useScheduleEditor } from '../features/schedule/composables/useScheduleEditor'
import { useScheduleIO } from '../features/schedule/composables/useScheduleIO'
import { useScheduleImport } from '../features/schedule/composables/useScheduleImport'
import { useScheduleSync } from '../features/schedule/composables/useScheduleSync'
import { useScheduleTermStart } from '../features/schedule/composables/useScheduleTermStart'
// #833 Wave2：个人日程（数据层 + 统一「添加安排」编辑器）
import { useScheduleEventData } from '../features/schedule/composables/useScheduleEventData'
// 考试叠加层：教务考试安排只读叠加到课表（与「考试安排」页共享数据与缓存）
import { useScheduleExamData } from '../features/schedule/composables/useScheduleExamData'
import { useScheduleEvents } from '../features/schedule/composables/useScheduleEvents'
// #1029：日程 CRUD 后把「今日日程」同步到桌面小组件
import { writeTodayEventsToWidget } from '../utils/widget_bridge'
import { formatLocalDate } from '../utils/widget_snapshot'
// #838：日程详情 / 编辑 / 删除交互闭环
import { useScheduleEventDetail } from '../features/schedule/composables/useScheduleEventDetail'
import { useI18n } from '../utils/app_i18n'
import { deriveSemesterByDate, readStoredSemester } from '../features/schedule/utils/semester'
import { semesterIsNewer } from '../utils/semester.js'

import ScheduleTopbar from '../features/schedule/components/ScheduleTopbar.vue'
import ScheduleDrawer from '../features/schedule/components/ScheduleDrawer.vue'
import ScheduleBanners from '../features/schedule/components/ScheduleBanners.vue'
import ScheduleGrid from '../features/schedule/components/ScheduleGrid.vue'
import ScheduleCourseDetail from '../features/schedule/components/ScheduleCourseDetail.vue'
// #836：统一「添加安排」弹窗（课程 | 日程）。旧的 ScheduleAddCourseDialog 不再挂载，
// 其课程字段区已抽为 ScheduleCourseForm.vue 被新弹窗复用。
import ScheduleAddArrangementDialog from '../features/schedule/components/ScheduleAddArrangementDialog.vue'
// #838：日程详情 surface（与课程详情业务类型分离）
import ScheduleEventDetail from '../features/schedule/components/ScheduleEventDetail.vue'
// 考试详情（只读：课程 / 时间 / 考场 / 座位号）
import ScheduleExamDetail from '../features/schedule/components/ScheduleExamDetail.vue'
import ScheduleCourseImportDialog from '../features/schedule/components/ScheduleCourseImportDialog.vue'
import ScheduleManageCoursesDialog from '../features/schedule/components/ScheduleManageCoursesDialog.vue'
import ScheduleWeekPicker from '../features/schedule/components/ScheduleWeekPicker.vue'
import ScheduleConfirmDialog from '../features/schedule/components/ScheduleConfirmDialog.vue'

const props = defineProps({
  studentId: { type: String, default: '' },
  widgetDate: { type: String, default: '' },
  widgetPeriod: { type: Number, default: 0 },
})

const emit = defineEmits(['back', 'logout', 'widget-deeplink-consumed', 'open-exams', 'open-grade-distribution'])

// ============ 组合式状态（按依赖顺序实例化） ============
const confirmDialog = useConfirmDialog()
const menu = useScheduleMenu()
const semesterApi = useScheduleSemester({
  // 惰性求值：运行时各弹层状态均已就绪
  isAnyOverlayOpen: () => anyOverlayOpen.value,
})
const data = useScheduleData(props, emit, { semester: semesterApi })
const grid = useScheduleGrid({
  data,
  semester: semesterApi,
  menu,
  // #1116：冲突显示偏好变化时，computed 依赖该 getter 即时重算
  conflictDisplay: () => menu.scheduleConflictDisplayMode.value,
})
const detail = useScheduleDetail({ data, semester: semesterApi })
const editor = useScheduleEditor({ props, data, semester: semesterApi, detail, menu, confirmDialog })
// #833 Wave2：当前周个人日程数据层（按 weekDates 区间拉取；含切周竞态令牌与失败降级）
const eventData = useScheduleEventData({ props, semester: semesterApi })
// #750：开学日期驱动学期切换（时间应选学期判定/自动切换/横幅/回前台重探）
const termStart = useScheduleTermStart({ props, data, semester: semesterApi })
// 考试叠加层：与「考试安排」页同接口同缓存 key（exams:{学号}:{学期}），
// 按学期同步、切周本地过滤；失败静默降级，不影响课表可用性。
const examData = useScheduleExamData({
  props,
  semester: semesterApi,
  resolveCurrentSemester: () => termStart.resolveTimeDrivenSemester().target
})
// #833 Wave2：日程草稿与 CRUD；变更成功后重拉当前周日程，保证网格即时同步
const events = useScheduleEvents({
  props,
  semester: semesterApi,
  data,
  confirmDialog,
  onChanged: () => {
    // #1029：日程增删改后重拉当前周日程，并把「今日日程」同步到桌面小组件。
    void eventData.refreshWeekEvents().then(() => {
      const today = formatLocalDate(new Date())
      void writeTodayEventsToWidget(
        (eventData.weekEvents.value || []).filter((event) => event.date === today)
      )
    })
  }
})

// #1029：日程数据加载/切周后也同步一次，覆盖「日程是旧版本添加的、没有走 CRUD 回调」
// 的场景，保证打开 App 后桌面就能看到当天日程。
watch(
  () => eventData.weekEvents.value,
  (list) => {
    const today = formatLocalDate(new Date())
    void writeTodayEventsToWidget((list || []).filter((event) => event.date === today))
  },
  { deep: false }
)

/**
 * 当前周全部课程（教务 + 自定义），扁平化后供日程冲突提示与详情共用。
 * 逐日取网格数据再补回 weekday，避免合并结果丢失星期字段导致漏判。
 */
const allWeekCourses = computed(() => {
  const list: any[] = []
  for (let day = 1; day <= 7; day += 1) {
    const dayCourses = grid.getCoursesForDay(day)
    if (!Array.isArray(dayCourses)) continue
    for (const course of dayCourses) {
      list.push({ ...course, weekday: Number(course?.weekday) || day })
    }
  }
  return list
})

// #838：日程详情编排（冲突复用同一 conflictsOf；删除确认由 useScheduleEvents 内部发起，此处不重复确认）
const eventDetail = useScheduleEventDetail({
  props,
  eventData,
  events,
  confirmDialog,
  getWeekCourses: () => allWeekCourses.value,
  onEdit: () => {
    // 详情已回填草稿并关闭，这里只负责把统一编辑器以「编辑日程」态打开
    arrangementMode.value = 'editEvent'
    arrangementInitialTab.value = 'event'
    showArrangement.value = true
  }
})
// 考试详情（只读 surface）：点考试卡或列顶/列底 indicator 时打开
const showExamDetail = ref(false)

// goal-22：课表 Tab 的教师三档（学生身份恒为 'mine' 且不显示 Tab）
const authStore = useAuthStore()
const isTeacherUser = computed(() => isTeacherRole(authStore.role))
const teacherScheduleScope = ref('mine')
const teacherScopeOptions = computed(() =>
  isTeacherUser.value
    ? [
        { id: 'mine', labelKey: 'teacher.schedule.scope.mine' },
        { id: 'class', labelKey: 'teacher.schedule.scope.class' },
        { id: 'room', labelKey: 'teacher.schedule.scope.room' }
      ]
    : []
)
const onTeacherScopeChange = (id: string) => {
  teacherScheduleScope.value = id
}
const selectedExam = ref<any>(null)

const handleOpenExamDetail = (raw: any) => {
  if (!raw) return
  selectedExam.value = raw
  showExamDetail.value = true
}

const closeExamDetail = () => {
  showExamDetail.value = false
  selectedExam.value = null
}

/** 考试详情 →「查看全部考试」：关闭详情并交给顶层导航到考试安排页 */
const handleOpenAllExams = () => {
  closeExamDetail()
  emit('open-exams')
}

const io = useScheduleIO({ props, data, semester: semesterApi, editor, confirmDialog })
// #815：AI 课表导入（Parser / Merge / Conflict / Colors / Commit 编排）
const importApi = useScheduleImport({ props, data, semester: semesterApi, editor })
const sync = useScheduleSync({
  props,
  data,
  semester: semesterApi,
  editor,
  confirmDialog,
  onPersonalEventsChanged: () => eventData.refreshWeekEvents()
})

// #836：统一「添加安排」弹窗状态
// mode: add（创建，可切 课程|日程）/ editCourse（编辑课程，类型锁定）/ editEvent（编辑日程，类型锁定）
const showArrangement = ref(false)
const arrangementMode = ref('add')
const arrangementInitialTab = ref('course')
// #857：父层打开抽屉/弹窗时递增，让 Grid 丢弃尚未二次确认的虚线选择框。
const gridSelectionResetNonce = ref(0)

// 任一弹层打开时禁用周次滑动/键盘切换（与原始 shouldIgnoreWeekSwipe 一致）
// #742：学期徽章/提示弹窗 UI 已移除，其状态不再参与门控
const anyOverlayOpen = computed(() => {
  return (
    menu.showMenu.value ||
    detail.showDetail.value ||
    eventDetail.showEventDetail.value ||
    showExamDetail.value ||
    showArrangement.value ||
    editor.showAddCourse.value ||
    editor.showManageCourses.value ||
    editor.showWeekPicker.value ||
    importApi.showImportDialog.value ||
    confirmDialog.showConfirmDialog.value
  )
})

watch(anyOverlayOpen, (open) => {
  if (open) gridSelectionResetNonce.value += 1
})

// 课程侧提交成功后 useScheduleEditor 会把 showAddCourse 置回 false，
// 这里同步关闭统一弹窗，避免残留一个空壳遮罩。
watch(
  () => editor.showAddCourse.value,
  (open) => {
    if (!open) showArrangement.value = false
  }
)

// ============ 顶层解构（模板自动解包） ============
// 学期周次
const {
  semester,
  semesterDraft,
  currentWeek,
  weekOfToday,
  selectedWeek,
  totalWeeks,

  vacationNotice,
  weekDates,
  currentMonth,
  semesterWeekOptions,
  weekTransitionName,
  jumpToCurrentWeek,
} = semesterApi
// 菜单/样式
const {
  showMenu,
  scheduleCourseCardStyle,
  scheduleViewMode,
  scheduleConflictDisplayMode,
  courseCardRefreshNonce,
  styleOptions,
  viewModeOptions,
  conflictDisplayOptions,
  toggleMenu,
  setScheduleCourseCardStyle,
  setScheduleViewMode,
  setScheduleConflictDisplayMode,
} = menu
// 数据
const {
  loading,
  errorMsg,
  offline,
  offlineHint,
  sessionExpired,
  syncTime,
  initialFetchDone,
  semesterOptions,
  semesterLoading,
  semesterError,
  loadingManageCourses,
  manageCoursesError,
  managedCourseGroups,
  manageExpandedSemesters,
} = data
// 详情
const { showDetail, selectedCourse, detailActionError } = detail
// #1321：课程详情教师快捷跳转给分记录 —— 先关闭详情弹窗，再把 payload 转发给父层
const handleOpenGradeDistribution = (payload: { teacher: string }) => {
  showDetail.value = false
  emit('open-grade-distribution', payload)
}
// 编辑
const {
  courseDialogSemester,
  addCourseForm,
  addCourseError,
  addingCourse,
  courseSpanOptions,
  addWeeksCountText,
  showManageCourses,
  showWeekPicker,
} = editor
// 日程（#833 Wave2）
const { eventDraft, eventError, savingEvent, deletingEvent } = events
// 日程详情（#838）
const { showEventDetail, selectedEvent, detailConflicts, detailError } = eventDetail
// 导入导出
const {
  exporting,
  exportingMode,
  exportUrl,
  exportError,
  exportCopied,
  customCourseExporting,
  customCourseImporting,
  customCourseExportLocation,
} = io
// 云同步
const {
  syncUploading,
  syncDownloading,
  syncStatusText,
  syncUploadCooldownText,
  syncDownloadCooldownText,
} = sync
// 确认对话框
const {
  showConfirmDialog,
  confirmDialogTitle,
  confirmDialogLines,
  confirmDialogConfirmText,
  confirmDialogCancelText,
  confirmDialogDanger,
} = confirmDialog

// ============ 展示派生 ============
// #788 i18n：响应式 t + locale；离线横幅文案 computed 内读 locale.value
// 建立响应式依赖，语言切换后横幅即时刷新
const { locale, t } = useI18n()

const examNotice = computed(() => {
  void locale.value
  if (isTeacherUser.value || !props.studentId || scheduleViewMode.value === 'events') return ''
  switch (examData.examStatus.value) {
    case 'loading': return t('exam.loading')
    case 'missing': return t('exam.title') + ' · ' + t('common.offline.noCache')
    case 'failed': return t('exam.error.fetchFailed')
    case 'offline': return t('exam.title') + ' · ' + t('schedule.view.offline')
    default: return ''
  }
})

const offlineBannerText = computed(() => {
  // 读 locale.value 建立响应式依赖（t() 本身非响应式）
  void locale.value
  if (offlineHint.value) return offlineHint.value
  if (syncTime.value) {
    return t('schedule.view.offlineUpdatedAt').replace('{t}', formatRelativeTime(syncTime.value))
  }
  return t('schedule.view.offline')
})

// ============ 入口级交互接线 ============
const handleToggleMenu = () => {
  toggleMenu()
  if (!showMenu.value) {
    exportCopied.value = false
  }
}

const closeMenu = () => {
  showMenu.value = false
  exportCopied.value = false
}

/**
 * #836/#857：打开统一「添加安排」。
 *
 * 抽屉入口保持原行为：默认课程。
 * 网格二次确认入口会同时预填两份草稿：
 * - Course：星期 / 开始节次 / 双节跨度；
 * - Event：真实日期 / 开始时间 / 结束时间。
 * 这样创建态切 Course ↔ Event 时，两边预填不会丢失。
 */
const openAddArrangement = (payload: any = {}) => {
  showMenu.value = false
  if (payload?.source === 'grid') {
    const coursePrefill = {
      weekday: Number(payload?.weekday),
      period: Number(payload?.period),
      djs: Number(payload?.djs)
    }
    // 统一走课程入口的登录/学期校验，并让 showAddCourse 成为统一弹窗的生命周期控制位。
    editor.openAddCourseDialog(coursePrefill)
    if (!editor.showAddCourse.value) return

    events.resetEventDraft({
      date: payload?.date,
      startTime: payload?.startTime,
      endTime: payload?.endTime
    })
    events.editingEventId.value = ''
    arrangementMode.value = 'add'
    arrangementInitialTab.value = payload?.type === 'event' ? 'event' : 'course'
    showArrangement.value = true
    return
  }
  if (payload?.type === 'event') {
    events.resetEventDraft({
      date: payload?.date,
      startTime: payload?.startTime,
      endTime: payload?.endTime
    })
    events.editingEventId.value = ''
    arrangementMode.value = 'add'
    arrangementInitialTab.value = 'event'
    showArrangement.value = true
    return
  }
  arrangementInitialTab.value = 'course'
  arrangementMode.value = 'add'
  // 旧 ScheduleAddCourseDialog 已不再挂载，其 showAddCourse 仅作为内部控制位：
  // 登录/学期校验不通过时它保持 false，统一弹窗因此不会打开。
  editor.openAddCourseDialog()
  showArrangement.value = editor.showAddCourse.value
}

/** 关闭统一弹窗；课程侧同时清掉 useScheduleEditor 的弹窗状态（必要时会重开管理弹窗） */
const closeArrangement = () => {
  showArrangement.value = false
  events.editingEventId.value = ''
  if (editor.showAddCourse.value) editor.closeAddCourseDialog()
  // arrangementMode / arrangementInitialTab 不在此复位：它们由各打开路径（openAddArrangement /
  // openCourseEditor / 日程编辑）在打开前显式设置，关闭时复位反而会让重开路径读到过期状态。
}

/**
 * 统一「编辑课程」入口（课程详情 / 管理课程共用）。
 *
 * 可见性只认 showArrangement，而 useScheduleEditor 只翻内部标志 showAddCourse：
 * - openEditCourseDialog 会先关掉课程详情，再经 nextTick 把 showAddCourse 置真；
 * 因此必须等一拍后把标志同步给 showArrangement，否则用户看到「详情没了、编辑也没开」。
 * - showAddCourse 还参与 anyOverlayOpen 门控，漏同步会把周次滑动/键盘切换一起锁死。
 */
const openCourseEditor = async (
  course: any,
  dialogOptions: { reopenDetail?: boolean; reopenManage?: boolean } = {}
) => {
  if (!editor.hasValidLoginSession()) {
    await editor.promptLoginRequired()
    return
  }
  // 编辑态类型锁定：弹窗标题、提交按钮、冲突提示都依赖它，必须先于弹窗打开
  arrangementMode.value = 'editCourse'
  arrangementInitialTab.value = 'course'
  editor.openEditCourseDialog(course, dialogOptions)
  await nextTick()
  showArrangement.value = editor.showAddCourse.value
  if (!showArrangement.value) {
    // 归一化失败 / 非自定义课程会让 composable 静默早退：复位编辑态，避免残留 mode 影响下次打开
    arrangementMode.value = 'add'
    pushDebugLog('Schedule', '#1086 openCourseEditor failed to open editor', 'warn', {
      courseId: String(course?.id || course?.source_id || '')
    })
  }
}

/** 管理课程弹窗 → 修改：走同一入口，提交后回到管理列表 */
const handleEditManagedCourse = (course: any) => openCourseEditor(course, { reopenManage: true })

/** #857：同一虚线时间块二次确认后，进入统一「添加安排」。 */
const handleConfirmBlankSelection = (selection: any) => {
  if (!selection) return
  const defaultType = scheduleViewMode.value === 'events' ? 'event' : 'course'
  openAddArrangement({
    source: 'grid',
    type: defaultType,
    date: selection.date,
    startTime: selection.startTime,
    endTime: selection.endTime,
    weekday: selection.dayIndex,
    period: selection.startPeriod,
    djs: selection.span
  })
}

/** 网格日程卡点击 → 打开日程详情（#838） */
const handleOpenEventDetail = (raw: any) => {
  eventDetail.openEventDetail(raw)
}

/** 日程提交成功后关闭弹窗；刷新由 useScheduleEvents 的 onChanged 回调负责 */
const handleSubmitEvent = async () => {
  const ok = await events.submitEvent()
  if (ok) {
    closeArrangement()
  }
}

const handleDeleteEvent = async () => {
  const ok = await events.deleteEvent(events.editingEventId.value)
  if (ok) {
    closeArrangement()
  }
}

/** 日程冲突提示（只 warning，不阻止提交）；编辑课程态不参与 */
const arrangementConflicts = computed(() => {
  if (!showArrangement.value || arrangementMode.value === 'editCourse') return []
  return events.conflictsOf(events.eventDraft.value, {
    courses: allWeekCourses.value,
    events: eventData.weekEvents.value,
    excludeEventId: events.editingEventId.value
  })
})

const handleSemesterChange = () => {
  gridSelectionResetNonce.value += 1
  // #750：手动切换 = 会话内临时行为（manual-select 锁，重启后以时间驱动为准）
  termStart.clearNoticeIfMatches(semesterDraft.value)
  void data.onSemesterChange()
}

// ============ 数据 watchers（入口级） ============
watch(
  () => props.studentId,
  async (nextSid, prevSid) => {
    sync.refreshCloudSyncCooldown()
    const next = String(nextSid || '').trim()
    const prev = String(prevSid || '').trim()
    if (!next || next === prev) return
    const targetSemester = String(
      semester.value || semesterDraft.value || readStoredSemester() || deriveSemesterByDate()
    ).trim()
    if (targetSemester) {
      const hasRenderSnapshot = data.applyStoredScheduleRenderSnapshot(targetSemester, { markBoot: false })
      const hasInstantCache = hasRenderSnapshot || data.applyCachedScheduleImmediately(targetSemester)
      if (hasInstantCache) {
        initialFetchDone.value = true
        errorMsg.value = ''
      }
    }
    void data.fetchSchedule(targetSemester)
  }
)

watch([semesterApi.selectedWeek, semesterApi.semester, () => props.studentId], menu.restoreViewMode, { flush: 'sync' })
const scheduleTarget = useScheduleTarget({
  props, semester: semesterApi, grid,
  timetable: useTemplateRef<{ body: HTMLElement | null }>('timetable'),
  enterPersonalSchedule: () => {
    teacherScheduleScope.value = 'mine'
    menu.revealTargetWeek()
  },
  consume: () => emit('widget-deeplink-consumed')
})

// ============ 生命周期 ============
// #1445：将后台真源重验 revalidating 一并纳入在途态，防止重验未返回时过早消费恢复任务。
const scheduleRequestPending = computed(() => loading.value || data.revalidating.value)
const sessionRecovery = useScheduleSessionRecovery({
  loading: scheduleRequestPending,
  isOnline: () => authStore.sessionVerified,
  needsRefresh: (wasOffline) =>
    offline.value ||
    sessionExpired.value ||
    data.revalidatePendingOnline.value ||
    (wasOffline && !!errorMsg.value && data.scheduleData.value.length === 0),
  refresh: data.handleSessionOnline
})

const handleScheduleSessionOnline = (event: Event) => {
  const eventStudentId = (event as CustomEvent<{ studentId?: string }>).detail?.studentId
  if (!props.studentId || (eventStudentId && eventStudentId !== props.studentId)) return
  sessionRecovery.notifyOnline()
  void examData.syncExams()
}

const handleScheduleForegroundDateSync = () => {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  semesterApi.refreshTodayDate()
  void examData.syncExams()
}

// #1445：将全局事件监听收敛到对称的 attach / detach，确保 KeepAlive 停用与卸载时彻底解绑，
// 避免非活跃或旧账号课表实例继续响应 hbu-session-online / visibilitychange / 云同步等全局事件。
const detachScheduleGlobalListeners = () => {
  window.removeEventListener('keydown', semesterApi.handleWeekKeydown)
  window.removeEventListener('focus', handleScheduleForegroundDateSync)
  window.removeEventListener(CLOUD_SYNC_UPDATED_EVENT, sync.handleCloudSyncUpdated)
  window.removeEventListener('hbu-session-online', handleScheduleSessionOnline)
  window.removeEventListener('hbu-notify-snapshot-updated', examData.handleExamSnapshot)
  window.removeEventListener('hbu-exam-cache-updated', examData.handleExamCache)
  window.removeEventListener('online', examData.handleConnectivity)
  window.removeEventListener('offline', examData.handleConnectivity)
  window.removeEventListener('hbu-session-logout', data.handleSessionLogout)
  document.removeEventListener('visibilitychange', handleScheduleForegroundDateSync)
  document.removeEventListener('visibilitychange', sync.handleScheduleVisibilityChange)
  document.removeEventListener('visibilitychange', termStart.handleForegroundVisibility)
}

const attachScheduleGlobalListeners = () => {
  detachScheduleGlobalListeners()
  window.addEventListener('keydown', semesterApi.handleWeekKeydown)
  window.addEventListener('focus', handleScheduleForegroundDateSync)
  window.addEventListener(CLOUD_SYNC_UPDATED_EVENT, sync.handleCloudSyncUpdated)
  window.addEventListener('hbu-session-online', handleScheduleSessionOnline)
  window.addEventListener('hbu-notify-snapshot-updated', examData.handleExamSnapshot)
  window.addEventListener('hbu-exam-cache-updated', examData.handleExamCache)
  window.addEventListener('online', examData.handleConnectivity)
  window.addEventListener('offline', examData.handleConnectivity)
  window.addEventListener('hbu-session-logout', data.handleSessionLogout)
  document.addEventListener('visibilitychange', handleScheduleForegroundDateSync)
  document.addEventListener('visibilitychange', sync.handleScheduleVisibilityChange)
  // #750：回前台轻量重探（提前窗口内检查新学期发布状态，60s 节流）
  document.addEventListener('visibilitychange', termStart.handleForegroundVisibility)
}

let startupDisposed = false
onMounted(async () => {
  scheduleTarget.activate()
  const startupAccount = props.studentId
  const session = captureAcademicSession(startupAccount)
  const current = () => !startupDisposed && startupAccount === props.studentId && session.current()
  attachScheduleGlobalListeners()
  sync.refreshCloudSyncCooldown()
  sync.ensureCloudSyncCooldownTimer()
  void data.fetchSemesterOptions()

  // #750：时间驱动应选学期——学期开学日(start_date) <= 今天+3天 的最近一个；
  // 本地无开学日数据时回退 deriveSemesterByDate() 月份推算（仅作 lock 比较基准，不用于自动切换）。
  const timeDriven = termStart.resolveTimeDrivenSemester()

  // 下次进入自动切换：后台检测到新学期并已确认有课表数据时生效。
  // #750：后台 pending 若早于时间驱动应选学期（后端 current 尚未推进）→ 丢弃，避免回跳旧学期。
  const switchSemester = consumeScheduleSwitchPending(props.studentId)
  if (switchSemester) {
    const pendingStale =
      !!timeDriven.target &&
      timeDriven.target !== switchSemester &&
      !semesterIsNewer(switchSemester, timeDriven.target)
    if (pendingStale) {
      pushDebugLog(
        'Schedule',
        `#750 pending semester(${switchSemester}) from background is older than time-driven target(${timeDriven.target}), dropping to avoid rollback`,
        'warn'
      )
    } else {
      writeScheduleLock(props.studentId, switchSemester, 'pending-switch')
      semester.value = switchSemester
      semesterDraft.value = switchSemester
    }
  }

  // #750：lock 清理规则（替代原「lock ≠ deriveSemesterByDate() 即清」）：
  // - manual-select：会话内临时行为，启动一律清除（重启后以时间驱动应选学期为准）；
  // - auto 锁 == target：保留（term-start/pending-switch 等时间驱动锁定不被误清）；
  // - auto 锁早于 target（时间推进）：清理并重探；
  // - auto 锁晚于 target（本地开学日数据滞后）：保留，避免误清后台已确认的新学期。
  const lockDetail = readScheduleLockDetail(props.studentId) as {
    semester?: string
    reason?: string
  } | null
  if (lockDetail?.semester) {
    const lockIsManual = !isAutoScheduleLockReason(lockDetail.reason)
    const lockNewerThanTarget = timeDriven.target
      ? semesterIsNewer(lockDetail.semester, timeDriven.target)
      : true
    const shouldClearLock =
      lockIsManual ||
      (!!timeDriven.target && lockDetail.semester !== timeDriven.target && !lockNewerThanTarget)
    if (shouldClearLock) {
      const cleared = clearScheduleLock(props.studentId)
      if (cleared) {
        pushDebugLog(
          'Schedule',
          lockIsManual
            ? `#750 manual lock(${lockDetail.semester}) is session-scoped, cleared at startup`
            : `#750 auto lock(${lockDetail.semester}) is older than time-driven target(${timeDriven.target}), cleared and re-probed`,
          'warn'
        )
      }
    }
  }

  // 仅当存在“显式锁定学期”时才走秒开锁定路径；
  // 旧版本可能只留下了 hbu_schedule_meta，不能把它当作锁定依据。
  const lockedSemester = String(readScheduleLock(props.studentId) || '').trim()
  const startupSemester = String(
    semester.value || semesterDraft.value || readStoredSemester() || deriveSemesterByDate()
  ).trim()
  const startupRenderSnapshot = data.initialRenderSnapshotApplied ||
    (startupSemester ? data.applyStoredScheduleRenderSnapshot(startupSemester, { markBoot: false }) : false)
  const startupCached = startupRenderSnapshot || (startupSemester ? data.applyCachedScheduleImmediately(startupSemester) : false)
  if (startupCached) {
    initialFetchDone.value = true
    errorMsg.value = ''
  }
  if (lockedSemester) {
    semesterDraft.value = lockedSemester
    // 渲染快照已包含自定义课程。锁定学期仅由 fetchSchedule 在应用教务数据后读取一次。
    const hasInstantCache = (startupCached && startupSemester === lockedSemester) ||
      data.applyCachedScheduleImmediately(lockedSemester)
    if (hasInstantCache) {
      // 有缓存时先秒开，再后台刷新，避免每次进入“空白等待”。
      void data.fetchSchedule(lockedSemester)
    } else {
      await data.fetchSchedule(lockedSemester)
    }
  } else if (props.studentId) {
    const probeAndRefresh = async () => {
      const initialSelection = semester.value
      const warmed = await warmupScheduleForStudent(props.studentId, {
        forceProbe: true,
        reason: 'first-enter',
        // #750：传入时间驱动应选学期——探测命中且有课表 → term-start 锁定；
        // picked 早于 target（窗口内新学期未发布）→ 不写锁，等待发布后自动切。
        targetSemester: timeDriven.target || ''
      }) as {
        success?: boolean
        semester?: string
        payload?: any
      }
      if (!current() || (initialSelection && semester.value !== initialSelection)) return
      if (warmed?.success && warmed?.semester) {
        semesterDraft.value = warmed.semester
        // #750：回跳保护路径返回 payload=null（保持锁定学期语义），回落 fetchSchedule 取数
        if (!data.applySchedulePayload(warmed.payload, warmed.semester)) {
          await data.fetchSchedule(warmed.semester)
        } else {
          await data.loadCustomCourses(semester.value || warmed.semester)
        }
      } else {
        await data.fetchSchedule()
      }
    }
    // 首次进入且无锁定学期：允许一次性等待，探测最近有课表的学期并锁定。
    if (startupCached) {
      void probeAndRefresh()
    } else {
      await probeAndRefresh()
    }
  } else {
    if (!startupCached) {
      await data.fetchSchedule()
    }
  }
  // #750：时间驱动学期决策（异步，不阻塞首屏）：进入提前窗口 → 探测新学期发布状态，
  // 已发布自动切换（term-start 锁定），未发布保持旧学期 + 顶部横幅提示。
  if (current()) void termStart.ensureTimeDrivenSemester('startup')
  // #742：学期徽章/提示弹窗 UI 已移除，原 popup 状态机会让 anyOverlayOpen 永久为真
  // 从而禁用滑动与键盘切换周次；清理后不再弹任何学期提示。
})

let scheduleDeactivated = false
let lastConsumedInvalidationRevision = getScheduleInvalidationRevision(props.studentId)

const isManualLogoutFlagSet = () => {
  try {
    return localStorage.getItem('hbu_manual_logout') === 'true'
  } catch {
    return false
  }
}

// #1450：仅在仍归属当前登录会话且非手动登出时允许落盘首屏快照，防止 KeepAlive 停用态卸载回写已清数据
const shouldPersistScheduleSnapshot = () => {
  const sid = String(props.studentId || '').trim()
  if (!sid || isManualLogoutFlagSet()) return false
  return authStore.isLoggedIn && String(authStore.studentId || '').trim() === sid
}

// #1450：停用课表时关闭全部局部及 Teleport 到 body 的弹层，防止遮罩残留到其他页面
const closeScheduleOverlays = () => {
  menu.showMenu.value = false
  detail.showDetail.value = false
  eventDetail.closeEventDetail()
  showExamDetail.value = false
  showArrangement.value = false
  if (editor.showAddCourse.value) editor.closeAddCourseDialog()
  if (editor.showManageCourses.value) editor.closeManageCoursesDialog()
  editor.showWeekPicker.value = false
  if (importApi.showImportDialog.value) importApi.closeImportDialog()
  if (confirmDialog.showConfirmDialog.value) confirmDialog.closeConfirmDialog()
}

onActivated(() => {
  scheduleTarget.activate()
  examData.activate()
  scheduleDeactivated = false
  // #1445：KeepAlive 切回课表时恢复全部全局监听与冷却计时器，并补读停用期间的云同步、选退课失效与会话恢复
  semesterApi.refreshTodayDate()
  attachScheduleGlobalListeners()
  sync.refreshCloudSyncCooldown()
  sync.ensureCloudSyncCooldownTimer()
  sync.syncPendingCloudDownloadIfNeeded()
  const latestInvalidation = getScheduleInvalidationRevision(props.studentId)
  if (latestInvalidation > lastConsumedInvalidationRevision) {
    lastConsumedInvalidationRevision = latestInvalidation
    void data.fetchSchedule(semester.value || semesterDraft.value || '', { forceRemote: true })
  } else {
    sessionRecovery.activate()
  }
})

onDeactivated(() => {
  scheduleDeactivated = true
  examData.deactivate()
  sessionRecovery.deactivate()
  closeScheduleOverlays()
  // #1445：停用课表时落盘快照并解绑全部全局监听/计时器，杜绝后台串扰
  if (shouldPersistScheduleSnapshot()) {
    data.persistScheduleRenderSnapshot('component-deactivated')
  }
  detachScheduleGlobalListeners()
  sync.clearCloudSyncCooldownTimer()
  scheduleTarget.deactivate()
  menu.restoreViewMode()
})

onBeforeUnmount(() => {
  startupDisposed = true
  examData.deactivate()
  data.invalidateInFlightRequests()
  if (!scheduleDeactivated && shouldPersistScheduleSnapshot()) {
    data.persistScheduleRenderSnapshot('component-unmount')
  }
  closeScheduleOverlays()
  detachScheduleGlobalListeners()
  sync.clearCloudSyncCooldownTimer()
  scheduleTarget.deactivate()
})
</script>

<template>
  <div
    class="schedule-view"
    @touchstart.passive="semesterApi.handleTouchStart"
    @touchmove.passive="semesterApi.handleTouchMove"
    @touchend.passive="semesterApi.handleTouchEnd"
    @touchcancel.passive="semesterApi.handleTouchEnd"
  >
    <!-- 头部导航 -->
    <ScheduleTopbar
      v-if="teacherScheduleScope === 'mine'"
      :menu-open="showMenu"
      :semester="semester"
      :selected-week="selectedWeek"
      :total-weeks="totalWeeks"
      @update:selected-week="selectedWeek = $event"
      @toggle-menu="handleToggleMenu"
    />

    <!-- goal-22：教师三档（我的课表 / 班级课表 / 教室课表）——学生身份不渲染 -->
    <div v-if="teacherScopeOptions.length > 1" class="teacher-scope-tabs">
      <button
        v-for="opt in teacherScopeOptions"
        :key="opt.id"
        type="button"
        class="teacher-scope-tab"
        :class="{ 'teacher-scope-tab--active': teacherScheduleScope === opt.id }"
        :aria-pressed="teacherScheduleScope === opt.id"
        @click="onTeacherScopeChange(opt.id)"
      >
        {{ t(opt.labelKey) }}
      </button>
    </div>

    <!-- 班级 / 教室档：复用独立页（embedded 模式，不渲染页头） -->
    <TeacherClassScheduleView
      v-if="teacherScheduleScope === 'class'"
      embedded
      @back="teacherScheduleScope = 'mine'"
    />
    <TeacherRoomScheduleView
      v-else-if="teacherScheduleScope === 'room'"
      embedded
      @back="teacherScheduleScope = 'mine'"
    />

    <!-- 抽屉：学期/样式/课程管理/同步/导出 -->
    <ScheduleDrawer
        v-if="teacherScheduleScope === 'mine'"
      :show-menu="showMenu"
      :semester-options="semesterOptions"
      :semester-draft="semesterDraft"
      :semester-loading="semesterLoading"
      :loading="loading"
      :semester-error="semesterError"
      :schedule-course-card-style="scheduleCourseCardStyle"
      :schedule-view-mode="scheduleViewMode"
      :schedule-conflict-display-mode="scheduleConflictDisplayMode"
      :view-mode-options="viewModeOptions"
      :style-options="styleOptions"
      :conflict-display-options="conflictDisplayOptions"
      :adding-course="addingCourse"
      :loading-manage-courses="loadingManageCourses"
      :sync-uploading="syncUploading"
      :sync-downloading="syncDownloading"
      :custom-course-importing="customCourseImporting"
      :custom-course-exporting="customCourseExporting"
      :sync-upload-cooldown-text="syncUploadCooldownText"
      :sync-download-cooldown-text="syncDownloadCooldownText"
      :sync-status-text="syncStatusText"
      :custom-course-export-location="customCourseExportLocation"
      :exporting="exporting"
      :exporting-mode="exportingMode"
      :export-url="exportUrl"
      :export-error="exportError"
      :export-copied="exportCopied"
      @close="closeMenu"
      @update:semester-draft="semesterDraft = $event"
      @semester-change="handleSemesterChange"
      @set-view-mode="setScheduleViewMode"
      @set-style="setScheduleCourseCardStyle"
      @set-conflict-display="setScheduleConflictDisplayMode"
      @open-add-arrangement="openAddArrangement"
      @open-manage-courses="editor.openManageCoursesDialog"
      @open-ai-import="closeMenu(); importApi.openImportDialog()"
      @sync-upload="sync.handleCloudSyncUpload"
      @sync-download="sync.handleCloudSyncDownload"
      @export-json="io.exportCustomCoursesJson"
      @import-json="io.triggerImportCustomCourses"
      @file-input="io.customCourseFileInput.value = $event"
      @import-file="io.handleCustomCourseFileChange"
      @export-calendar="io.exportCalendar"
      @copy-export-url="io.copyExportUrl"
    />

    <!-- 在线刷新中不展示离线条，避免秒开缓存误报 10s「登录恢复」 -->
    <ScheduleBanners
      :offline="offline"
      :initial-fetch-done="initialFetchDone"
      :loading="loading"
      :offline-banner-text="offlineBannerText"
      :vacation-notice="vacationNotice"
      :error-msg="errorMsg"
      :current-week="currentWeek"
      :has-current-week="weekOfToday > 0"
      :selected-week="selectedWeek"
      :term-start-notice="termStart.termStartNotice.value"
      @jump-current="jumpToCurrentWeek"
    />

    <div v-if="examNotice && teacherScheduleScope === 'mine'" class="px-3 py-1 text-center text-xs text-gray-600 dark:text-gray-300" role="status">
      {{ examNotice }}
      <button v-if="examData.examStatus.value === 'failed'" type="button" class="ml-2 underline"
              @click="examData.refreshExams()">{{ t('exam.refreshAria') }}</button>
    </div>
    <!-- 课表主体 -->
    <ScheduleGrid
      v-if="teacherScheduleScope === 'mine'"
      ref="timetable"
      :highlighted-day="grid.widgetHighlightDay.value"
      :week-dates="weekDates"
      :current-month="currentMonth"
      :selected-week="selectedWeek"
      :week-transition-name="weekTransitionName"
      :schedule-course-card-style="scheduleCourseCardStyle"
      :course-card-refresh-nonce="courseCardRefreshNonce"
      :get-courses-for-day="grid.getCoursesForDay"
      :get-course-style="grid.getCourseCardStyle"
      :get-events-for-day="eventData.getEventsForDay"
      :get-exams-for-day="examData.getExamsForDay"
      :view-mode="scheduleViewMode"
      :selection-reset-nonce="gridSelectionResetNonce"
      :is-widget-highlighted="grid.isWidgetHighlighted"
      @open-detail="detail.openDetail"
      @open-event-detail="handleOpenEventDetail"
      @open-exam-detail="handleOpenExamDetail"
      @confirm-blank-selection="handleConfirmBlankSelection"
    />

    <!-- 详情弹窗 -->
    <ScheduleCourseDetail
      :show-detail="showDetail"
      :selected-course="selectedCourse"
      :selected-week="selectedWeek"
      :detail-action-error="detailActionError"
      @close="showDetail = false"
      @open-conflict-course-detail="detail.openConflictCourseDetail"
      @open-edit-course="openCourseEditor"
      @delete-custom-course="editor.deleteCustomCourse"
      @remove-official-course="editor.removeOfficialCourse"
      @copy-detail="detail.copySelectedCourseDetail"
      @open-grade-distribution="handleOpenGradeDistribution"
    />

    <!-- 添加/修改课程弹窗 -->
    <!-- #838：日程详情（编辑 / 删除闭环，与课程详情业务类型分离） -->
    <ScheduleEventDetail
      :show="showEventDetail"
      :event="selectedEvent"
      :conflicts="detailConflicts"
      :deleting="deletingEvent"
      :error="detailError"
      @close="eventDetail.closeEventDetail"
      @edit="eventDetail.requestEditEvent"
      @delete="eventDetail.requestDeleteEvent"
    />

    <!-- 考试详情（只读）：「查看全部考试」由 App 顶层导航到考试安排页 -->
    <ScheduleExamDetail
      :show="showExamDetail"
      :exam="selectedExam"
      @close="closeExamDetail"
      @open-all-exams="handleOpenAllExams"
    />

    <!-- #836：统一「添加安排」弹窗（创建态可切 课程|日程；编辑态类型锁定） -->
    <ScheduleAddArrangementDialog
      :show="showArrangement"
      :mode="arrangementMode"
      :initial-tab="arrangementInitialTab"
      :course-semester="courseDialogSemester"
      :course-draft="addCourseForm"
      :course-error="addCourseError"
      :saving-course="addingCourse"
      :course-span-options="courseSpanOptions"
      :add-weeks-count-text="addWeeksCountText"
      :event-draft="eventDraft"
      :event-error="eventError"
      :saving-event="savingEvent"
      :deleting-event="deletingEvent"
      :event-conflicts="arrangementConflicts"
      @close="closeArrangement"
      @submit-course="editor.submitAddCourse"
      @submit-event="handleSubmitEvent"
      @delete-event="handleDeleteEvent"
      @open-week-picker="showWeekPicker = true"
    />

    <!-- 管理课程弹窗 -->
    <ScheduleManageCoursesDialog
      :show-manage-courses="showManageCourses"
      :loading-manage-courses="loadingManageCourses"
      :manage-courses-error="manageCoursesError"
      :managed-course-groups="managedCourseGroups"
      :manage-expanded-semesters="manageExpandedSemesters"
      @close="editor.closeManageCoursesDialog"
      @toggle-semester="editor.toggleManageSemester"
      @edit-course="handleEditManagedCourse"
      @delete-course="editor.deleteManagedCourse"
      @restore-official-course="editor.restoreOfficialCourse"
    />

    <!-- AI 课表导入弹窗（#815） -->
    <ScheduleCourseImportDialog
      :show-import-dialog="importApi.showImportDialog.value"
      :stage="importApi.stage.value"
      :target-semester="importApi.targetSemester.value"
      :raw-text="importApi.rawText.value"
      :show-example="importApi.showExample.value"
      :parsing="importApi.parsing.value"
      :committing="importApi.committing.value"
      :parse-error="importApi.parseError.value"
      :global-diagnostics="importApi.globalDiagnostics.value"
      :preview-courses="importApi.previewCourses.value"
      :import-result="importApi.importResult.value"
      :summary="importApi.summary.value"
      :has-importable="importApi.hasImportable.value"
      :semester-options="semesterOptions"
      :preview-mode="importApi.previewMode.value"
      :preview-week="importApi.previewWeek.value"
      :preview-total-weeks="importApi.previewTotalWeeks.value"
      :preview-week-dates="importApi.previewWeekDates.value"
      :preview-get-courses-for-day="importApi.previewGetCoursesForDay"
      :preview-conflicts-of="importApi.previewConflictsOf"
      :schedule-course-card-style="scheduleCourseCardStyle"
      @close="importApi.closeImportDialog"
      @update:target-semester="importApi.targetSemester.value = $event"
      @update:raw-text="importApi.rawText.value = $event"
      @toggle-example="importApi.showExample.value = !importApi.showExample.value"
      @copy-prompt="importApi.copyPrompt"
      @file-import="importApi.handleFileChange"
      @parse="importApi.parseText"
      @back="importApi.backToInput"
      @toggle-select="importApi.toggleSelected"
      @select-all="importApi.setAllSelected"
      @color-change="importApi.changeCourseColor"
      @ai-colors="importApi.useAiRecommendedColors"
      @balanced-colors="importApi.useBalancedColors"
      @reset-colors="importApi.resetColors"
      @set-preview-mode="importApi.setPreviewMode"
      @set-preview-week="importApi.setPreviewWeek"
      @prev-preview-week="importApi.prevPreviewWeek"
      @next-preview-week="importApi.nextPreviewWeek"
      @commit="importApi.commitImport"
      @retry-failed="importApi.retryFailedImport"
      @back-to-preview="importApi.backToPreviewFromResult"
    />

    <!-- 周次选择器 -->
    <ScheduleWeekPicker
      :show-week-picker="showWeekPicker"
      :semester-week-options="semesterWeekOptions"
      :selected-weeks="addCourseForm.weeks"
      @close="showWeekPicker = false"
      @toggle-week="editor.toggleAddCourseWeek"
      @select-all="editor.selectAllAddCourseWeeks"
      @clear-all="editor.clearAddCourseWeeks"
    />

    <!-- 确认对话框 -->
    <ScheduleConfirmDialog
      :show-confirm-dialog="showConfirmDialog"
      :confirm-dialog-title="confirmDialogTitle"
      :confirm-dialog-lines="confirmDialogLines"
      :confirm-dialog-confirm-text="confirmDialogConfirmText"
      :confirm-dialog-cancel-text="confirmDialogCancelText"
      :confirm-dialog-danger="confirmDialogDanger"
      @confirm="confirmDialog.closeConfirmDialog"
    />
  </div>
</template>

<style scoped>
.schedule-view {
  /* 以下 CSS 变量与拆分前 ScheduleView.vue（PR #585 之前）保持一致：
     --slot-height 按视口高度动态计算，使课表随页面高度拉伸；拆分时曾被简化为固定 55px 导致高度压缩 */
  --time-axis-width: 40px;
  --topbar-height: 44px;
  --date-header-height: 50px;
  --schedule-bottom-gap: calc(108px + var(--app-safe-bottom, 0px));
  --slot-height: clamp(
    46px,
    calc(
      (
          var(--app-vh, 1vh) * 100
          - var(--schedule-safe-top, 0px)
          - var(--topbar-height)
          - var(--date-header-height)
          - var(--schedule-bottom-gap)
        ) / 11
    ),
    70px
  );
  width: 100%;
  height: calc(var(--app-vh, 1vh) * 100);
  min-height: calc(var(--app-vh, 1vh) * 100);
  display: flex;
  flex-direction: column;
  background: #f9f9ff;
  font-family: var(--ui-font-family);
  overflow: hidden;
  box-sizing: border-box;
  padding-top: 0;
  position: relative;
  /* 滑动翻周时禁止浏览器把日期文字当作文本选中（否则会画出默认蓝色选区）；
     子组件里的课程表单输入框由下方 :deep() 规则单独恢复可选中 */
  -webkit-user-select: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}

/* 恢复输入类元素的可选中：课程表单的 input/textarea 位于子组件（ScheduleAddArrangementDialog 等）内，
   带子组件的 scoped 属性，普通后代选择器跨不到，必须用 :deep()。
   Chrome 中祖先 user-select: none 不影响 input 内部文字选中，但 Safari/WKWebView 历史上会继承，
   此规则为 iOS 兜底。 */
.schedule-view :deep(input),
.schedule-view :deep(textarea),
.schedule-view :deep([contenteditable='true']) {
  -webkit-user-select: text;
  user-select: text;
}

/* 语义化占位（原 semester-badge 无对应 DOM，保留选择器兼容外部样式覆盖） */
.semester-badge-wrap {
  position: relative;
}

.semester-badge-btn {
  position: relative;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  border: none;
  background: transparent;
  cursor: pointer;
  color: #334155;
  display: flex;
  align-items: center;
  justify-content: center;
}

.semester-badge-btn:hover {
  background: #f1f5f9;
}

.semester-badge-dot {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #ef4444;
}

.semester-badge-popover {
  position: absolute;
  top: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%);
  min-width: 200px;
  background: #ffffff;
  border-radius: 14px;
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.12);
  padding: 14px;
  z-index: 60;
}

.semester-badge-popover-title {
  font-size: 12px;
  color: #9ca3af;
}

.semester-badge-popover-value {
  font-size: 16px;
  font-weight: 700;
  color: #111827;
}

.semester-badge-popover-desc {
  font-size: 12px;
  color: #6b7280;
}

@media (max-width: 768px) {
  .schedule-view {
    --time-axis-width: 32px;
    --topbar-height: 42px;
    --date-header-height: 44px;
  }
}

/* goal-22：课表 Tab 的教师三档 */
.teacher-scope-tabs {
  display: flex;
  gap: 6px;
  padding: 8px 12px 4px;
  overflow-x: auto;
}
.teacher-scope-tab {
  flex: 0 0 auto;
  padding: 6px 14px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  color: rgb(71, 85, 105);
  background: rgba(226, 232, 240, 0.6);
  transition: background 0.15s ease, color 0.15s ease;
}
.teacher-scope-tab--active {
  color: #ffffff;
  background: rgb(37, 99, 235);
}
html:is(.dark, [data-theme='graphite_night']) .teacher-scope-tab {
  color: rgb(148, 163, 184);
  background: rgba(51, 65, 85, 0.6);
}
html:is(.dark, [data-theme='graphite_night']) .teacher-scope-tab--active {
  color: #ffffff;
  background: rgb(37, 99, 235);
}
.tch-embedded {
  padding-bottom: 8px;
}
</style>
