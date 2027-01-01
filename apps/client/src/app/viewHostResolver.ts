/**
 * #1445：主视图配置化解析器（替代 App.vue 中 61 处 v-if/v-else-if 硬编码分支）。
 *
 * 保持所有视图的 props / listeners / 登录态 / 管理员 / 教师角色门禁语义与原 App.vue 100% 一致，
 * 并统一为高频主 Tab 提供按账号会话隔离的 KeepAlive key。
 */
import type { Component } from 'vue'
import type { AppHandlers, AppRuntime } from './contracts/runtime'
import { CAMPUS_BUILDING_DETAIL, TEACHER_DASHBOARD_VIEW_IDS, VIEW_COMPONENTS } from './viewRegistry'

export type AppViewState = AppRuntime['state']

export interface ActiveViewDescriptor {
  viewId: string
  component: Component
  key: string
  cacheable: boolean
  props: Record<string, unknown>
  listeners: Record<string, (...args: any[]) => unknown>
}

export interface ViewHostContext {
  state: AppViewState
  handlers: AppHandlers
  runtime: AppRuntime
  onDashboardAnnouncementOpen: (notice: unknown) => void
}

/**
 * 允许进入 KeepAlive 缓存的高频主 Tab 组件名。
 * 对应组件均已处理 onActivated / onDeactivated，且缓存 key 绑定账号与 viewRenderNonce，
 * 登出、切号或强制刷新视图时自动销毁旧实例。
 */
export const KEEP_ALIVE_VIEW_NAMES = ['Dashboard', 'ScheduleView', 'NotificationView', 'MeView']

const STANDARD_DASHBOARD_LOGOUT_VIEWS = new Set([
  'qxzkb',
  'course_selection',
  'electricity',
  'campus_code',
  'studentinfo',
  'exams',
  'ranking',
  'calendar',
  'school_inbox',
  'academic',
  'training',
  'library',
  'chaoxing_inbox',
  'smart_orientation'
])

const STANDARD_DASHBOARD_STUDENT_VIEWS = new Set([
  'teaching_eval',
  'transactions',
  'campus_guide',
  'resource_share',
  'chaoxing_class',
  'towergo'
])

const STANDARD_DASHBOARD_PLAIN_VIEWS = new Set([
  'grade_distribution',
  'broadband',
  'sports_venue',
  'teacherteaching',
  'teacherexams',
  'teachernotifications',
  'teacherworkflow'
])

const STANDARD_ME_PLAIN_VIEWS = new Set([
  'official',
  'feedback',
  'identity_auth_history',
  'teacherprofile'
])

export const buildKeepAliveSessionKey = (
  studentId: string,
  isLoggedIn: boolean,
  viewRenderNonce: number
): string => `${studentId || 'guest'}:${isLoggedIn ? '1' : '0'}:${viewRenderNonce}`

export const buildViewCacheKey = (
  viewId: string,
  studentId: string,
  isLoggedIn: boolean,
  viewRenderNonce: number,
  cacheable: boolean
): string => {
  // 论坛持有当前账号专属请求和编辑状态，切号时必须连同旧实例一起卸载。
  if (!cacheable && viewId !== 'forum') {
    return `${viewId}:${viewRenderNonce}`
  }
  return `${viewId}:${buildKeepAliveSessionKey(studentId, isLoggedIn, viewRenderNonce)}`
}

export const resolveActiveViewDescriptor = (ctx: ViewHostContext): ActiveViewDescriptor | null => {
  const { state, handlers, runtime, onDashboardAnnouncementOpen } = ctx
  const view = state.currentView.value
  const studentId = state.studentId.value
  const isLoggedIn = state.isLoggedIn.value
  const nonce = state.viewRenderNonce.value

  const make = (
    component: Component | undefined,
    props: Record<string, unknown>,
    listeners: Record<string, (...args: any[]) => unknown>,
    cacheable = false,
    viewId = view
  ): ActiveViewDescriptor | null => {
    if (!component) return null
    return {
      viewId,
      component,
      key: buildViewCacheKey(viewId, studentId, isLoggedIn, nonce, cacheable),
      cacheable,
      props,
      listeners
    }
  }

  switch (view) {
    case 'home':
      return make(
        VIEW_COMPONENTS.home,
        {
          studentId,
          userUuid: state.userUuid.value,
          isLoggedIn,
          jwxtMaintenance: state.jwxtMaintenanceMode.value,
          jwxtMaintenanceHint: state.jwxtMaintenanceHint.value,
          jwxtMaintenanceDetail: state.jwxtMaintenanceDetail.value,
          jwxtRecoveryPhase: state.jwxtRecoveryPhase.value,
          jwxtLastCheckTime: state.jwxtLastCheckTime.value,
          tickerNotices: state.announcementData.value.ticker,
          pinnedNotices: state.announcementData.value.pinned,
          confirmNotices: state.announcementData.value.confirm,
          noticeList: state.announcementData.value.list
        },
        {
          navigate: handlers.handleNavigate,
          logout: handlers.handleLogout,
          'require-login': handlers.handleRequireLogin,
          'retry-session-recovery': handlers.handleRetrySessionRecovery,
          'open-notice': onDashboardAnnouncementOpen,
          openSettings: () => handlers.openWorkspaceLayoutEditor('home')
        },
        true
      )

    case 'schedule':
      return make(
        VIEW_COMPONENTS.schedule,
        {
          studentId,
          widgetDate: state.widgetDeeplinkDate.value,
          widgetPeriod: state.widgetDeeplinkPeriod.value
        },
        {
          back: handlers.handleBackToDashboard,
          logout: handlers.handleLogout,
          'open-exams': () => handlers.handleNavigate('exams'),
          'open-grade-distribution': (payload: unknown) =>
            handlers.handleNavigate({ view: 'grade_distribution', payload }),
          'widget-deeplink-consumed': () => {
            state.widgetDeeplinkDate.value = ''
            state.widgetDeeplinkPeriod.value = 0
          }
        },
        true
      )

    case 'me':
      return make(
        VIEW_COMPONENTS.me,
        {
          studentId,
          isLoggedIn,
          loginMode: state.loginMode.value,
          configAdminIds: state.configAdminIds.value
        },
        {
          success: handlers.handleLoginSuccess,
          switchMode: handlers.handleSwitchLoginMode,
          'account-switched': handlers.handleAccountSwitch,
          navigate: handlers.handleNavigate,
          logout: handlers.handleLogout,
          checkUpdate: handlers.handleCheckUpdate,
          openOfficial: handlers.handleOpenOfficial,
          openFeedback: handlers.handleOpenFeedback,
          openConfig: handlers.handleOpenConfig,
          openSettings: handlers.handleOpenSettings,
          'demo-reset': () => {
            state.viewRenderNonce.value += 1
          }
        },
        true
      )

    case 'notifications':
      if (state.isTeacher.value) {
        return make(
          VIEW_COMPONENTS.teachernotifications,
          {},
          { back: handlers.handleBackToDashboard },
          false,
          'teachernotifications'
        )
      }
      return make(
        VIEW_COMPONENTS.notifications,
        { studentId },
        {
          back: handlers.handleBackToDashboard,
          navigate: handlers.handleNavigate,
          openWorkspaceLayout: () => handlers.openWorkspaceLayoutEditor('notifications')
        },
        true
      )

    case 'forum':
      return make(
        VIEW_COMPONENTS.forum,
        { studentId },
        {
          'edit-profile': handlers.handleBackToMe,
          back: handlers.handleBackToDashboard,
          'require-login': handlers.handleRequireLogin
        }
      )

    case 'config':
      if (!state.isConfigAdmin.value) return null
      return make(VIEW_COMPONENTS.config, {}, { back: handlers.handleBackToMe })

    case 'settings':
      return make(
        VIEW_COMPONENTS.settings,
        { identity: runtime.identity },
        {
          back: handlers.handleBackToMe,
          logout: handlers.handleLogout,
          'switch-mode': handlers.handleSwitchLoginMode,
          openWorkspaceLayout: handlers.openWorkspaceLayoutEditor
        }
      )

    case 'privacy_data':
      return make(
        VIEW_COMPONENTS.privacy_data,
        {},
        {
          back: handlers.handleBackToMe,
          logout: handlers.handleLogout,
          cleared: handlers.handleLogout
        }
      )

    case 'export_center':
      return make(
        VIEW_COMPONENTS.export_center,
        { studentId },
        {
          back: handlers.handleBackToMe,
          logout: handlers.handleLogout
        }
      )

    case 'service_stats':
      return make(VIEW_COMPONENTS.service_stats, { studentId }, { back: handlers.handleBackToMe })

    case 'school_website':
      if (!isLoggedIn) return null
      return make(VIEW_COMPONENTS.school_website, {}, { back: handlers.handleBackToMe })

    case 'quick_links':
      if (!isLoggedIn) return null
      return make(VIEW_COMPONENTS.quick_links, {}, { back: handlers.handleBackToMe })

    case 'campus_network':
      if (!isLoggedIn) return null
      return make(VIEW_COMPONENTS.campus_network, { studentId }, { back: handlers.handleBackToMe })

    case 'more':
      return make(
        VIEW_COMPONENTS.more,
        { studentId },
        {
          back: handlers.handleBackFromPlayground,
          navigate: handlers.handleNavigate
        }
      )

    case 'more_module_host':
      return make(
        VIEW_COMPONENTS.more_module_host,
        { session: state.moduleHostSession.value },
        { back: handlers.handleBackToMoreCenter }
      )

    case 'game_center':
      return make(
        VIEW_COMPONENTS.game_center,
        { studentId },
        {
          back: handlers.handleBackToMoreCenter,
          navigate: handlers.handleNavigate
        }
      )

    case 'campus_map':
      if (!state.initialBuildingId.value) {
        return make(VIEW_COMPONENTS.campus_map, { studentId }, { back: handlers.handleBackToDashboard })
      }
      return make(
        CAMPUS_BUILDING_DETAIL,
        { studentId, initialBuildingId: state.initialBuildingId.value },
        { back: handlers.handleBackToDashboard }
      )

    case 'classroom':
      return make(
        VIEW_COMPONENTS.classroom,
        { studentId, initialSlot: state.initialClassroomSlot.value },
        { back: handlers.handleBackToDashboard, logout: handlers.handleLogout }
      )

    case 'chaoxing_hub':
      return make(
        VIEW_COMPONENTS.chaoxing_hub,
        { studentId, initialTaskList: state.initialTaskList.value },
        { back: handlers.handleBackToDashboard }
      )

    case 'more_chaoxing_checkin':
      return make(
        VIEW_COMPONENTS.more_chaoxing_checkin,
        { studentId },
        { back: handlers.handleBackToMoreCenter }
      )

    case 'app_center':
      return make(
        VIEW_COMPONENTS.app_center,
        { studentId },
        {
          back: handlers.handleBackFromAppCenter,
          navigate: handlers.handleNavigate
        }
      )

    case 'grades':
      return make(
        VIEW_COMPONENTS.grades,
        {
          grades: state.gradeData.value,
          studentId,
          offline: state.gradesOffline.value,
          syncTime: state.gradesSyncTime.value,
          refreshing: state.isLoading.value
        },
        {
          back: handlers.handleBackToDashboard,
          logout: handlers.handleLogout,
          refresh: handlers.handleRefreshGrades
        }
      )

    case 'ai':
      return make(
        VIEW_COMPONENTS.ai,
        {
          studentId,
          modelOptions: state.aiModelOptions.value,
          studyPlan: state.aiStudyPlan.value
        },
        {
          back: handlers.handleBackToDashboard,
          'clear-study-plan': () => { state.aiStudyPlan.value = null },
          'open-study-source': () => {
            const plan = state.aiStudyPlan.value
            if (plan) handlers.handleNavigate(plan.kind === 'exams' ? 'exams' : 'schedule')
          }
        }
      )

    case 'library_reserve':
      return make(
        VIEW_COMPONENTS.library_reserve,
        { studentId },
        {
          back: handlers.handleBackToDashboard,
          'require-login': handlers.handleRequireLogin,
          'open-official': () => handlers.handleNavigate('chaoxing_reserve')
        }
      )

    case 'chaoxing_reserve':
      return make(
        VIEW_COMPONENTS.chaoxing_reserve,
        {},
        {
          back: handlers.handleBackToDashboard,
          'require-login': handlers.handleRequireLogin
        }
      )
  }

  if (STANDARD_DASHBOARD_LOGOUT_VIEWS.has(view)) {
    return make(
      VIEW_COMPONENTS[view],
      { studentId },
      {
        back: handlers.handleBackToDashboard,
        logout: handlers.handleLogout
      }
    )
  }

  if (STANDARD_DASHBOARD_STUDENT_VIEWS.has(view)) {
    return make(VIEW_COMPONENTS[view], { studentId }, { back: handlers.handleBackToDashboard })
  }

  if (STANDARD_DASHBOARD_PLAIN_VIEWS.has(view) || TEACHER_DASHBOARD_VIEW_IDS.has(view)) {
    return make(VIEW_COMPONENTS[view], {}, { back: handlers.handleBackToDashboard })
  }

  if (STANDARD_ME_PLAIN_VIEWS.has(view)) {
    return make(VIEW_COMPONENTS[view], {}, { back: handlers.handleBackToMe })
  }

  return null
}
