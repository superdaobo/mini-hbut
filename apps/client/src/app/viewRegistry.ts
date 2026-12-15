/**
 * 异步视图注册表（Phase 5：#574）
 *
 * 从 App.vue 迁出全部视图组件 loader / async component 注册，
 * AppViewHost 与 NavigationCoordinator（prefetch）共同取用。
 * 保持 view → 组件路径映射不变（行为兼容）。
 */
import { defineAsyncComponent, defineComponent, h, type Component } from 'vue'
import { messages } from '../utils/app_i18n'

type Loader = () => Promise<any>

// 移动端发布构建排除产品隐藏视图（#591）：
// 默认全功能；仅当 VITE_EXCLUDE_HIDDEN_VIEWS=1（Android release / iOS TestFlight 发布构建注入）时，
// forum 等产品隐藏视图从 Vite 依赖图与 prefetch 中退出，源码保留。导航/深链由策略层收敛回 home。
const excludeHiddenViews = import.meta.env.VITE_EXCLUDE_HIDDEN_VIEWS === '1'
const noopLoader: Loader = () => Promise.resolve()

const retriedLoaders = new WeakSet<Loader>()
const retryOnce = (loader: Loader, _error: unknown, retry: () => void, fail: (e?: unknown) => void) => {
  if (retriedLoaders.has(loader)) {
    fail(_error)
    return
  }
  retriedLoaders.add(loader)
  retry()
}

/**
 * 异步视图加载失败时的兜底页（#1301）。
 *
 * 之前某个视图 import 抛错（如 chat-model 缺导入）会让整页只剩背景色、没有返回入口；
 * 这里给出可读提示 + 返回按钮，避免「打开即卡死」的观感。
 */
const AsyncViewError = defineComponent({
  name: 'AsyncViewError',
  emits: ['back'],
  setup(_props, { emit }) {
    return () =>
      h('div', { class: 'async-view-error p-8 text-center', role: 'alert' }, [
        h('p', { class: 'mb-4 text-sm text-slate-500 dark:text-slate-400' }, '页面加载失败，请返回重试'),
        h('div', { class: 'flex items-center justify-center gap-3' }, [
          h(
            'button',
            {
              type: 'button',
              class:
                'rounded-full border border-slate-300 px-5 py-2 text-sm dark:border-slate-600 dark:text-slate-200',
              onClick: () => emit('back')
            },
            '返回'
          ),
          h(
            'button',
            {
              type: 'button',
              class:
                'rounded-full border border-slate-300 px-5 py-2 text-sm dark:border-slate-600 dark:text-slate-200',
              // WeakSet 保证每个 loader 只自动重试一次；这里给用户显式恢复入口
              onClick: () => window.location.reload()
            },
            '重新加载'
          )
        ])
      ])
  }
})

let demoMessagesReady = false
const loadDemoPage = async (loader: Loader) => {
  if (loader !== loadDashboardView && !demoMessagesReady) {
    const extra = await import('../utils/i18n/messages/zh-CN.ts?demo-views')
    Object.assign(messages['zh-CN'], extra.messages)
    demoMessagesReady = true
  }
  return loader()
}

const createAsyncPage = (loader: Loader): Component =>
  defineAsyncComponent({
    loader: import.meta.env.VITE_WEBSITE_DEMO === '1' ? () => loadDemoPage(loader) : loader,
    delay: 0,
    suspensible: false,
    errorComponent: AsyncViewError,
    onError(error, retry, fail) {
      // 只自动重试一次（chunk 网络抖动），其余交给兜底 UI
      retryOnce(loader, error, retry, fail)
    }
  })


const loadDashboardView: Loader = () => import('../components/Dashboard.vue')
const loadGradeView: Loader = () => import('../components/GradeView.vue')
// #1110：给分记录独立首页模块（复用 GradeDistributionView，独立页面壳）
const loadGradeDistributionPageView: Loader = () => import('../components/GradeDistributionPage.vue')
const loadElectricityView: Loader = () => import('../components/ElectricityView.vue')
const loadClassroomView: Loader = () => import('../components/ClassroomView.vue')
const loadScheduleView: Loader = () => import('../components/ScheduleView.vue')
const loadGlobalScheduleView: Loader = () => import('../components/GlobalScheduleView.vue')
const loadCourseSelectionView: Loader = () => import('../components/CourseSelectionView.vue')
const loadStudentInfoView: Loader = () => import('../components/StudentInfoView.vue')
const loadExamView: Loader = () => import('../components/ExamView.vue')
const loadRankingView: Loader = () => import('../components/RankingView.vue')
const loadCalendarView: Loader = () => import('../components/CalendarView.vue')
const loadSchoolInboxView: Loader = () => import('../components/SchoolInboxView.vue')
const loadAcademicProgressView: Loader = () => import('../components/AcademicProgressView.vue')
const loadTrainingPlanView: Loader = () => import('../components/TrainingPlanView.vue')
const loadForumView: Loader = excludeHiddenViews
  ? () => Promise.reject(new Error('forum: view excluded in mobile release build (#591)'))
  : () => import('../components/ForumView.vue')
const loadMeView: Loader = () => import('../components/MeView.vue')
const loadOfficialView: Loader = () => import('../components/OfficialView.vue')
const loadFeedbackView: Loader = () => import('../components/FeedbackView.vue')
const loadNotificationView: Loader = () => import('../components/NotificationView.vue')
const loadConfigEditorView: Loader = () => import('../components/ConfigEditor.vue')
const loadSettingsView: Loader = () => import('../components/SettingsView.vue')
const loadPrivacyDataView: Loader = () => import('../components/PrivacyDataView.vue')
const loadExportCenterView: Loader = () => import('../components/ExportCenterView.vue')
const loadServiceStatsView: Loader = () => import('../components/ServiceStatsView.vue')
const loadSchoolWebsiteView: Loader = () => import('../components/SchoolWebsiteView.vue')
const loadQuickLinksView: Loader = () => import('../components/QuickLinksView.vue')
const loadCampusNetworkView: Loader = () => import('../components/CampusNetworkView.vue')
const loadMoreView: Loader = () => import('../components/MoreView.vue')
const loadMoreModuleHostView: Loader = () => import('../components/MoreModuleHostView.vue')
// #1253：应用中心独立页面（审核上架应用 + 独立窗口 + Casdoor 授权）
const loadAppCenterView: Loader = () => import('../features/appCenter/AppCenterView.vue')
// #905：湖工游乐场（Game Center）
const loadGameCenterView: Loader = () => import('../components/GameCenterView.vue')
const loadMoreChaoxingCheckinView: Loader = () => import('../components/MoreChaoxingCheckinView.vue')
const loadTransactionHistoryView: Loader = () => import('../components/TransactionHistory.vue')
const loadCampusCodeView: Loader = () => import('../components/CampusCodeView.vue')
const loadAiChatView: Loader = () => import('../components/AiChatView.vue')
// #1372：校园地图（照片版）与校园导览（腾讯地图版）拆为两个独立模块，
// 不再按 readCampusGuideMode() 运行时分流
const loadCampusMapView: Loader = () => import('../components/CampusPhotoMapView.vue')
// #1371 原入口始终是照片版地图。楼栋页仅在课程详情中由用户主动打开。
export const CAMPUS_BUILDING_DETAIL = createAsyncPage(() => import('../components/CampusMapView.vue'))
const loadCampusGuideView: Loader = () => import('../features/campus-guide/views/CampusGuideShell.vue')
const loadLibraryView: Loader = () => import('../components/LibraryView.vue')
// #1055：图书馆预约（座位 / 静音仓 / 研讨室 + 我的预约），与馆藏检索 library 相互独立
const loadLibraryReserveView: Loader = () => import('../components/LibraryReserveView.vue')
// A15：预约（内嵌超星官方预约页：座位 / 静音仓 / 研讨室），与原生模块 library_reserve 相互独立
const loadChaoxingReserveView: Loader = () => import('../components/ChaoxingReserveView.vue')
const loadResourceShareView: Loader = () => import('../components/ResourceShareView.vue')
const loadChaoxingClassView: Loader = () => import('../components/ChaoxingClassView.vue')
const loadChaoxingHubView: Loader = () => import('../components/ChaoxingHubView.vue')
const loadChaoxingInboxView: Loader = () => import('../components/ChaoxingInboxView.vue')
const loadTeachingEvalView: Loader = () => import('../components/TeachingEvalView.vue')
const loadBroadbandView: Loader = () => import('../components/BroadbandView.vue')
const loadSportsVenueView: Loader = () => import('../components/SportsVenueView.vue')
const loadTowerGoView: Loader = () => import('../components/TowerGoView.vue')
const loadSmartOrientationView: Loader = () => import('../components/SmartOrientationView.vue')
const loadIdentityAuthHistoryView: Loader = () => import('../features/identity/views/IdentityAuthHistoryView.vue')
// Teacher Portal V2（#1019）：教师专属视图（E0 预注册为占位，E2/E5/E6/E3/E7 替换实现）
const loadTeacherProfileView: Loader = () => import('../features/teacher/views/TeacherProfileView.vue')
const loadTeacherTeachingView: Loader = () => import('../features/teacher/views/TeacherTeachingView.vue')
const loadTeacherExamsView: Loader = () => import('../features/teacher/views/TeacherExamsView.vue')
const loadTeacherNotificationView: Loader = () => import('../features/teacher/views/TeacherNotificationView.vue')
const loadTeacherWorkflowView: Loader = () => import('../features/teacher/views/TeacherWorkflowView.vue')
const loadTeacherAttendanceView: Loader = () => import('../features/teacher/views/TeacherAttendanceView.vue')
const loadTeacherWorkloadView: Loader = () => import('../features/teacher/views/TeacherWorkloadView.vue')
const loadTeacherExamAffairsView: Loader = () => import('../features/teacher/views/TeacherExamAffairsView.vue')
const loadTeacherCreditsView: Loader = () => import('../features/teacher/views/TeacherCreditsView.vue')
const loadTeacherAdjustmentView: Loader = () => import('../features/teacher/views/TeacherAdjustmentView.vue')
const loadTeacherRosterView: Loader = () => import('../features/teacher/views/TeacherRosterView.vue')
const loadTeacherGradeEntryView: Loader = () => import('../features/teacher/views/TeacherGradeEntryView.vue')
const loadTeacherChaoxingAnalyticsView: Loader = () => import('../features/teacher/views/TeacherChaoxingAnalyticsView.vue')
const loadTeacherPortalView: Loader = () => import('../features/teacher/views/TeacherPortalView.vue')
const loadTeacherClassScheduleView: Loader = () => import('../features/teacher/views/TeacherClassScheduleView.vue')
const loadTeacherRoomScheduleView: Loader = () => import('../features/teacher/views/TeacherRoomScheduleView.vue')
// #1360：教师端一码通校园码只读展示
const loadTeacherCampusCodeView: Loader = () => import('../features/teacher/views/TeacherCampusCodeView.vue')
const loadTeacherOneCodeView: Loader = () => import('../features/teacher/views/TeacherOneCodeView.vue')

/** 返回仪表盘的教师专属视图集合（供 App.vue 统一分派，控制 App.vue 体积不超限）。 */
export const TEACHER_DASHBOARD_VIEW_IDS: ReadonlySet<string> = new Set([
  'teacherattendance',
  'teacherworkload',
  'teacherexamaffairs',
  'teachercredits',
  'teacheradjustment',
  'teacherroster',
  'teachergradeentry',
  'teacherchaoxinganalytics',
  'teacherportal',
  'teacherclassschedule',
  'teacherroomschedule',
  'teachercampuscode',
  'teacheronecode'
])

/** view key → 异步组件（AppViewHost 模板 v-if 分支使用） */
export const VIEW_COMPONENTS: Record<string, Component> = {
  home: createAsyncPage(loadDashboardView),
  grades: createAsyncPage(loadGradeView),
  // #1110：给分记录独立页面（首页模块 → view）
  grade_distribution: createAsyncPage(loadGradeDistributionPageView),
  electricity: createAsyncPage(loadElectricityView),
  classroom: createAsyncPage(loadClassroomView),
  schedule: createAsyncPage(loadScheduleView),
  qxzkb: createAsyncPage(loadGlobalScheduleView),
  course_selection: createAsyncPage(loadCourseSelectionView),
  studentinfo: createAsyncPage(loadStudentInfoView),
  exams: createAsyncPage(loadExamView),
  ranking: createAsyncPage(loadRankingView),
  calendar: createAsyncPage(loadCalendarView),
  school_inbox: createAsyncPage(loadSchoolInboxView),
  academic: createAsyncPage(loadAcademicProgressView),
  training: createAsyncPage(loadTrainingPlanView),
  forum: createAsyncPage(loadForumView),
  me: createAsyncPage(loadMeView),
  official: createAsyncPage(loadOfficialView),
  feedback: createAsyncPage(loadFeedbackView),
  notifications: createAsyncPage(loadNotificationView),
  config: createAsyncPage(loadConfigEditorView),
  settings: createAsyncPage(loadSettingsView),
  privacy_data: createAsyncPage(loadPrivacyDataView),
  export_center: createAsyncPage(loadExportCenterView),
  service_stats: createAsyncPage(loadServiceStatsView),
  school_website: createAsyncPage(loadSchoolWebsiteView),
  quick_links: createAsyncPage(loadQuickLinksView),
  campus_network: createAsyncPage(loadCampusNetworkView),
  more: createAsyncPage(loadMoreView),
  more_module_host: createAsyncPage(loadMoreModuleHostView),
  app_center: createAsyncPage(loadAppCenterView),
  game_center: createAsyncPage(loadGameCenterView),
  more_chaoxing_checkin: createAsyncPage(loadMoreChaoxingCheckinView),
  transactions: createAsyncPage(loadTransactionHistoryView),
  campus_code: createAsyncPage(loadCampusCodeView),
  ai: createAsyncPage(loadAiChatView),
  campus_map: createAsyncPage(loadCampusMapView),
  campus_guide: createAsyncPage(loadCampusGuideView),
  library: createAsyncPage(loadLibraryView),
  library_reserve: createAsyncPage(loadLibraryReserveView),
  chaoxing_reserve: createAsyncPage(loadChaoxingReserveView),
  resource_share: createAsyncPage(loadResourceShareView),
  chaoxing_class: createAsyncPage(loadChaoxingClassView),
  chaoxing_hub: createAsyncPage(loadChaoxingHubView),
  chaoxing_inbox: createAsyncPage(loadChaoxingInboxView),
  teaching_eval: createAsyncPage(loadTeachingEvalView),
  broadband: createAsyncPage(loadBroadbandView),
  sports_venue: createAsyncPage(loadSportsVenueView),
  towergo: createAsyncPage(loadTowerGoView),
  smart_orientation: createAsyncPage(loadSmartOrientationView),
  identity_auth_history: createAsyncPage(loadIdentityAuthHistoryView),
  // Teacher Portal V2（#1019）：教师专属视图
  teacherprofile: createAsyncPage(loadTeacherProfileView),
  teacherteaching: createAsyncPage(loadTeacherTeachingView),
  teacherexams: createAsyncPage(loadTeacherExamsView),
  teachernotifications: createAsyncPage(loadTeacherNotificationView),
  teacherworkflow: createAsyncPage(loadTeacherWorkflowView),
  teacherattendance: createAsyncPage(loadTeacherAttendanceView),
  teacherworkload: createAsyncPage(loadTeacherWorkloadView),
  teacherexamaffairs: createAsyncPage(loadTeacherExamAffairsView),
  teachercredits: createAsyncPage(loadTeacherCreditsView),
  teacheradjustment: createAsyncPage(loadTeacherAdjustmentView),
  teacherroster: createAsyncPage(loadTeacherRosterView),
  teachergradeentry: createAsyncPage(loadTeacherGradeEntryView),
  teacherchaoxinganalytics: createAsyncPage(loadTeacherChaoxingAnalyticsView),
  teacherportal: createAsyncPage(loadTeacherPortalView),
  teacherclassschedule: createAsyncPage(loadTeacherClassScheduleView),
  teacherroomschedule: createAsyncPage(loadTeacherRoomScheduleView),
  teachercampuscode: createAsyncPage(loadTeacherCampusCodeView),
  teacheronecode: createAsyncPage(loadTeacherOneCodeView)
}

/** view key → loader（prefetch 使用） */
export const VIEW_PREFETCHERS: Record<string, Loader> = {
  home: loadDashboardView,
  schedule: loadScheduleView,
  qxzkb: loadGlobalScheduleView,
  course_selection: loadCourseSelectionView,
  me: loadMeView,
  official: loadOfficialView,
  feedback: loadFeedbackView,
  config: loadConfigEditorView,
  settings: loadSettingsView,
  privacy_data: loadPrivacyDataView,
  export_center: loadExportCenterView,
  service_stats: loadServiceStatsView,
  school_website: loadSchoolWebsiteView,
  quick_links: loadQuickLinksView,
  campus_network: loadCampusNetworkView,
  more: loadMoreView,
  more_module_host: loadMoreModuleHostView,
  app_center: loadAppCenterView,
  game_center: loadGameCenterView,
  more_chaoxing_checkin: loadMoreChaoxingCheckinView,
  grades: loadGradeView,
  // #1110：给分记录独立页面（prefetch）
  grade_distribution: loadGradeDistributionPageView,
  electricity: loadElectricityView,
  transactions: loadTransactionHistoryView,
  campus_code: loadCampusCodeView,
  notifications: loadNotificationView,
  classroom: loadClassroomView,
  studentinfo: loadStudentInfoView,
  exams: loadExamView,
  ranking: loadRankingView,
  calendar: loadCalendarView,
  school_inbox: loadSchoolInboxView,
  academic: loadAcademicProgressView,
  training: loadTrainingPlanView,
  forum: excludeHiddenViews ? noopLoader : loadForumView,
  ai: loadAiChatView,
  campus_map: loadCampusMapView,
  campus_guide: loadCampusGuideView,
  library: loadLibraryView,
  library_reserve: loadLibraryReserveView,
  chaoxing_reserve: loadChaoxingReserveView,
  resource_share: loadResourceShareView,
  chaoxing_class: loadChaoxingClassView,
  chaoxing_hub: loadChaoxingHubView,
  chaoxing_inbox: loadChaoxingInboxView,
  teaching_eval: loadTeachingEvalView,
  broadband: loadBroadbandView,
  sports_venue: loadSportsVenueView,
  towergo: loadTowerGoView,
  smart_orientation: loadSmartOrientationView,
  identity_auth_history: loadIdentityAuthHistoryView,
  // Teacher Portal V2（#1019）：教师专属视图（prefetch）
  teacherprofile: loadTeacherProfileView,
  teacherteaching: loadTeacherTeachingView,
  teacherexams: loadTeacherExamsView,
  teachernotifications: loadTeacherNotificationView,
  teacherworkflow: loadTeacherWorkflowView,
  teacherattendance: loadTeacherAttendanceView,
  teacherworkload: loadTeacherWorkloadView,
  teacherexamaffairs: loadTeacherExamAffairsView,
  teachercredits: loadTeacherCreditsView,
  teacheradjustment: loadTeacherAdjustmentView,
  teacherroster: loadTeacherRosterView,
  teachergradeentry: loadTeacherGradeEntryView,
  teacherchaoxinganalytics: loadTeacherChaoxingAnalyticsView,
  teacherportal: loadTeacherPortalView,
  teacherclassschedule: loadTeacherClassScheduleView,
  teacherroomschedule: loadTeacherRoomScheduleView,
  teachercampuscode: loadTeacherCampusCodeView,
  teacheronecode: loadTeacherOneCodeView
}
