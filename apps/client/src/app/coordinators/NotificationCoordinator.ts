import type { AppRuntime, NotificationCoordinator } from '../contracts/runtime'
import { platformBridge } from '../../platform'
import { isTauriRuntime, listenNativeEvent } from '../../platform/native'
import {
  installMiniHbutDeepLinkListeners,
  type DeepLinkDelivery,
  type MiniHbutDeepLink
} from '../../platform/deep_link'
import { resolveNotificationActionTarget } from '../../platform/notification_actions'
import { scheduleTargetFrom } from '../../domain/scheduleTarget'
import { tryWriteSnapshotFromCache } from '../../utils/widget_bridge'
import { isTestAccountSession } from '../../utils/test_account.js'
import { normalizeViewName } from '../../navigation/app_navigation'
import {
  APP_CENTER_SCHOOL_LOGIN_EVENT,
  parseAppCenterLoginEventPayload
} from '../../features/appCenter/appCenterController'
import { openSchoolLogin } from '../../features/school_login/schoolLoginStore'
import { ensureSchoolLoginOverlayMounted } from '../../features/school_login/overlayHost'

/** 导出供单测：计算距离下一个「00:01」（Asia/Shanghai）的毫秒数 */
export const msUntilNextDayCrossover = () => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(new Date())
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value || 0)
  return (86400 - (get('hour') * 3600 + get('minute') * 60 + get('second')) + 60) * 1000
}

export const createNotificationCoordinator = (runtime: AppRuntime): NotificationCoordinator => {
  const { state } = runtime
  let appCenterSchoolLoginInstalled = false

  const stopWidgetCrossDayTimer = () => {
    if (!state.mutable.widgetCrossDayTimer) return
    window.clearTimeout(state.mutable.widgetCrossDayTimer)
    state.mutable.widgetCrossDayTimer = null
  }

  const scheduleWidgetCrossDayTimer = () => {
    stopWidgetCrossDayTimer()
    if (!state.studentId.value) return
    state.mutable.widgetCrossDayTimer = window.setTimeout(() => {
      state.mutable.widgetCrossDayTimer = null
      if (state.studentId.value && !isTestAccountSession()) {
        // #759：tryWriteSnapshotFromCache 内部按当下时间重算 date/weekday，
        // 并优先用开学锚点推算当前真实周次（不再信任前一天缓存的 current_week）
        void tryWriteSnapshotFromCache(state.studentId.value)
        scheduleWidgetCrossDayTimer()
      }
    }, msUntilNextDayCrossover())
  }

  const ALLOWED_DEEPLINK_SOURCES = new Set(['widget', 'reminder'])

  const handleWidgetDeeplinkPayload = (payload: Record<string, unknown>) => {
    const source = String(payload?.source || '').trim()
    if (source && !ALLOWED_DEEPLINK_SOURCES.has(source)) return
    // 系统代理提醒（minihbut://schedule?source=reminder）允许无 date 时直接跳转课表主视图
    if (source === 'reminder' && !String(payload?.date || '').trim()) {
      if (state.currentView.value !== 'schedule') {
        runtime.navigation.goToView('schedule', { push: true })
      }
      return
    }
    const slot = scheduleTargetFrom(payload)
    if (!slot) return
    if (state.currentView.value !== 'schedule' && !runtime.navigation.goToView('schedule', { push: true })) return
    if (state.currentView.value !== 'schedule') return
    state.widgetDeeplinkDate.value = slot.date
    state.widgetDeeplinkPeriod.value = slot.period
  }

  const handleNavigatePayload = (payload: Record<string, unknown>) => {
    const view = normalizeViewName(String(payload?.view || '').trim())
    const source = String(payload?.source || 'widget').trim()
    if (!['electricity', 'exams'].includes(view) || (source && !ALLOWED_DEEPLINK_SOURCES.has(source))) return
    runtime.navigation.goToView(view, { push: true })
  }

  const runAfterBoot = (callback: () => void) => {
    if (state.mutable.appBootstrapped) return callback()
    const timer = window.setInterval(() => {
      if (!state.mutable.appBootstrapped) return
      window.clearInterval(timer)
      callback()
    }, 100)
    window.setTimeout(() => window.clearInterval(timer), 5000)
  }

  // #621：统一深链分发（widget / identity 共用同一 parser 与监听入口）。
  // 深链解析已迁移到 src/platform/deep_link.ts；widget 保持原行为，identity 进入 IdentityCoordinator。
  const dispatchMiniHbutDeepLink = (link: MiniHbutDeepLink, delivery: DeepLinkDelivery) => {
    if (link.kind === 'notification') {
      runAfterBoot(() => {
        if (!state.studentId.value || isTestAccountSession()) return
        const { view } = resolveNotificationActionTarget(link)
        if (state.currentView.value !== view) runtime.navigation.goToView(view, { push: true })
      })
      return
    }
    if (link.kind === 'widget-schedule') {
      runAfterBoot(() =>
        handleWidgetDeeplinkPayload({
          date: link.date,
          period: link.period,
          source: link.source
        })
      )
      return
    }
    if (link.kind === 'navigate') {
      runAfterBoot(() => handleNavigatePayload({ view: link.view, source: link.source }))
      return
    }
    // P2-4：union 新增了 `identity-callback`（OIDC 授权码回调），它不是 #619 的授权意图，
    // 不交给 IdentityCoordinator 的 submitIntent（其消费方属 OIDC 流程，UI 接线在后续任务）。
    // 【检查 5】G7：`identity-confirm`（auth /authorize → minihbut://student-auth?request_id=..&nonce=..）
    // 不再被丢弃：交给 IdentityCoordinator 的最小入口 submitConfirmIntent（UI 接线在后续任务）。
    if (link.kind === 'identity-confirm') {
      runtime.identity.submitConfirmIntent?.(
        {
          requestId: link.requestId,
          nonce: link.nonce,
          arrivedAt: Date.now()
        },
        delivery
      )
      return
    }
    // goal-20：新认证测试应用（minihbut://school-login）→ 独立的确认弹窗，与 identity 授权互不影响
    if (link.kind === 'school-login') {
      // 不经过 runAfterBoot（它最多等 5 秒）：弹窗与状态都不依赖启动流程，冷启动慢也不会丢掉这次登录
      ensureSchoolLoginOverlayMounted()
      void openSchoolLogin({ requestId: link.requestId, code: link.code })
      return
    }
    if (link.kind !== 'identity') return
    // identity：交给 IdentityCoordinator（内部处理冷启动缓冲、队列调度与 #739 死信降级）
    runtime.identity.submitIntent(
      {
        requestId: link.requestId,
        handoff: link.handoff,
        arrivedAt: Date.now()
      },
      delivery
    )
  }

  const installWidgetDeeplinkListeners = () => {
    window.addEventListener('widgetDeeplink', ((event: CustomEvent) => {
      try {
        const detail = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail
        handleWidgetDeeplinkPayload(detail || {})
      } catch {
        // ignore invalid payload
      }
    }) as EventListener)
    window.addEventListener('widgetNavigate', ((event: CustomEvent) => {
      try {
        const detail = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail
        handleNavigatePayload(detail || {})
      } catch {
        // ignore invalid payload
      }
    }) as EventListener)

    // #621：统一深链监听（Tauri getCurrent/onOpenUrl + Capacitor appUrlOpen 兼容）。
    // 迁移前 NotificationCoordinator 维护独立 parseOpenUrl + Capacitor appUrlOpen 分支，
    // 现已统一收敛到 deep_link.ts，widget 与 identity 走同一 parser/dispatcher。
    void installMiniHbutDeepLinkListeners(dispatchMiniHbutDeepLink)

    // #1410：应用中心独立子窗口拦截 minihbut://school-login 后派发的事件必须全局常驻监听，
    // 确保切离 AppCenterView（如在首页/课表/我的）时绝不丢单；幂等门控防止重复注册。
    if (!appCenterSchoolLoginInstalled && isTauriRuntime()) {
      appCenterSchoolLoginInstalled = true
      void (async () => {
        try {
          await listenNativeEvent<unknown>(APP_CENTER_SCHOOL_LOGIN_EVENT, (event) => {
            const parsed = parseAppCenterLoginEventPayload(event?.payload)
            if (!parsed) return
            const sid = String(state.studentId.value || '').trim()
            ensureSchoolLoginOverlayMounted()
            void openSchoolLogin(parsed.request, {
              source: 'app-center',
              appId: parsed.appId,
              studentId: sid
            })
          })
        } catch {
          appCenterSchoolLoginInstalled = false
        }
      })()
    }
  }

  const installNotificationActionListener = async () => {
    try {
      const remove = await platformBridge.addNotificationActionListener((payload) => {
        const { view } = resolveNotificationActionTarget(payload)
        runAfterBoot(() => runtime.navigation.goToView(view, { push: true }))
      })
      state.mutable.removeNotificationActionListener = typeof remove === 'function' ? remove : null
    } catch {
      state.mutable.removeNotificationActionListener = null
    }
  }

  return {
    installNotificationActionListener,
    installWidgetDeeplinkListeners,
    scheduleWidgetCrossDayTimer,
    stopWidgetCrossDayTimer,
    handleWidgetDeeplinkPayload
  }
}
