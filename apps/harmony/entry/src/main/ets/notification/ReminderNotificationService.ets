/**
 * HarmonyOS NEXT 系统通知动态授权与代理提醒管理服务（`@kit.NotificationKit` + `@kit.BackgroundTasksKit`，#1503）。
 *
 * 能力与合规边界：
 * 1. 动态合规申请系统通知权限（`notificationManager.requestEnableNotification`），拒绝时如实返回 `'denied'`；
 * 2. 通过 `reminderAgentManager.publishReminder` 登记系统级代理提醒（应用冻结/强杀后由系统按时触达），
 *    点击通知携带 `wantAgent` 参数（`targetView` + `minihbut://notification/...` 深链）唤起对应页面；
 * 3. 在 `@kit.ArkData` Preferences 中维护前端稳定 `clientId -> systemReminderId` 映射台账，
 *    与前端 `local_reminder_scheduler.ts` 的幂等替换、按 ID 精确取消及待触发队列查询完全对齐。
 */
import { common, wantAgent } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { reminderAgentManager } from '@kit.BackgroundTasksKit';
import { notificationManager } from '@kit.NotificationKit';

const REMINDER_PREF_NAME: string = 'mini_hbut_reminder_ledger_v1';
const KEY_ID_MAP: string = 'client_to_system_reminder_ids';
const BUNDLE_NAME: string = 'com.hbut.mini.hm';
const ABILITY_NAME: string = 'EntryAbility';

export interface LocalNotificationPayload {
  id?: number;
  title: string;
  body?: string;
  channelId?: string;
  targetView?: string;
}

export interface ScheduleReminderPayload {
  id: number;
  title: string;
  body?: string;
  channelId?: string;
  targetView?: string;
  atEpochSecs: number;
}

export interface PendingReminderSummary {
  id: number;
  title: string;
  body: string;
  atEpochSecs: number;
}

function normalizeTargetView(raw?: string): string {
  const trimmed = String(raw ?? '').trim();
  if (
    trimmed === 'schedule' ||
    trimmed === 'grades' ||
    trimmed === 'exams' ||
    trimmed === 'electricity' ||
    trimmed === 'school_inbox' ||
    trimmed === 'notifications'
  ) {
    return trimmed;
  }
  return 'notifications';
}

function buildDeepLinkForTargetView(targetView: string): string {
  if (targetView === 'grades' || targetView === 'exams' || targetView === 'school_inbox') {
    return `minihbut://notification/${targetView}`;
  }
  if (targetView === 'schedule') {
    return 'minihbut://schedule?source=reminder';
  }
  if (targetView === 'electricity') {
    return 'minihbut://electricity?source=reminder';
  }
  return 'minihbut://schedule?source=reminder';
}

function getLedgerPrefs(context: common.Context): preferences.Preferences {
  return preferences.getPreferencesSync(context, { name: REMINDER_PREF_NAME });
}

function readIdMap(context: common.Context): Record<string, number> {
  try {
    const prefs = getLedgerPrefs(context);
    const raw = String(prefs.getSync(KEY_ID_MAP, '{}'));
    const parsed = JSON.parse(raw) as Record<string, number>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeIdMap(context: common.Context, map: Record<string, number>): void {
  const prefs = getLedgerPrefs(context);
  prefs.putSync(KEY_ID_MAP, JSON.stringify(map));
  prefs.flush().catch(() => {});
}

export class ReminderNotificationService {
  private static context: common.Context | null = null;
  private static abilityContext: common.UIAbilityContext | null = null;

  public static attachContext(context: common.Context): void {
    ReminderNotificationService.context = context;
  }

  public static attachAbilityContext(context: common.UIAbilityContext): void {
    ReminderNotificationService.abilityContext = context;
    ReminderNotificationService.context = context;
  }

  public static async getNotificationPermission(): Promise<'granted' | 'denied' | 'prompt'> {
    try {
      const enabled = await notificationManager.isNotificationEnabled();
      return enabled ? 'granted' : 'prompt';
    } catch {
      return 'prompt';
    }
  }

  public static async requestNotificationPermission(): Promise<'granted' | 'denied' | 'prompt'> {
    try {
      const already = await notificationManager.isNotificationEnabled();
      if (already) {
        return 'granted';
      }
      if (ReminderNotificationService.abilityContext) {
        await notificationManager.requestEnableNotification(
          ReminderNotificationService.abilityContext
        );
      } else {
        await notificationManager.requestEnableNotification();
      }
      const after = await notificationManager.isNotificationEnabled();
      return after ? 'granted' : 'denied';
    } catch {
      return 'denied';
    }
  }

  public static async openNotificationSettings(): Promise<boolean> {
    const ctx = ReminderNotificationService.abilityContext;
    if (!ctx) {
      return false;
    }
    try {
      await ctx.startAbility({
        bundleName: 'com.huawei.hmos.settings',
        abilityName: 'com.huawei.hmos.settings.MainAbility',
        uri: 'systemui_notification_settings',
        parameters: {
          pushParams: BUNDLE_NAME
        }
      });
      return true;
    } catch {
      return false;
    }
  }

  public static async sendLocalNotification(payload: LocalNotificationPayload): Promise<boolean> {
    const title = String(payload.title ?? '').trim() || '觅里校园';
    const body = String(payload.body ?? '').trim() || '您有一条新的校园提醒';
    const targetView = normalizeTargetView(payload.targetView);
    const notificationId =
      typeof payload.id === 'number' && Number.isFinite(payload.id) && payload.id > 0
        ? Math.floor(payload.id)
        : Math.floor(Date.now() % 0x7fffffff) || 1;

    try {
      const agent = await wantAgent.getWantAgent({
        wants: [
          {
            bundleName: BUNDLE_NAME,
            abilityName: ABILITY_NAME,
            uri: buildDeepLinkForTargetView(targetView),
            parameters: {
              targetView,
              deepLink: buildDeepLinkForTargetView(targetView),
              notificationId
            }
          }
        ],
        actionType: wantAgent.OperationType.START_ABILITY,
        requestCode: notificationId,
        wantAgentFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG]
      });

      const request: notificationManager.NotificationRequest = {
        id: notificationId,
        notificationSlotType: notificationManager.SlotType.SERVICE_INFORMATION,
        wantAgent: agent,
        content: {
          notificationContentType: notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
          normal: {
            title,
            text: body
          }
        }
      };
      await notificationManager.publish(request);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 登记系统级代理提醒（`reminderAgentManager`）：应用冻结/强杀后仍可由系统按时弹出。
   * 同 `clientId` 重复登记时先取消旧系统提醒再重建，保持幂等不重复轰炸。
   */
  public static async scheduleLocalReminder(payload: ScheduleReminderPayload): Promise<boolean> {
    const ctx = ReminderNotificationService.context;
    const clientId = Math.floor(Number(payload.id));
    const atEpochSecs = Math.floor(Number(payload.atEpochSecs));
    if (!Number.isFinite(clientId) || clientId <= 0 || !Number.isFinite(atEpochSecs)) {
      return false;
    }
    const nowSecs = Math.floor(Date.now() / 1000);
    if (atEpochSecs <= nowSecs) {
      return false;
    }

    const targetView = normalizeTargetView(payload.targetView);
    const fireDate = new Date(atEpochSecs * 1000);
    const reminder: reminderAgentManager.ReminderRequestCalendar = {
      reminderType: reminderAgentManager.ReminderType.REMINDER_TYPE_CALENDAR,
      dateTime: {
        year: fireDate.getFullYear(),
        month: fireDate.getMonth() + 1,
        day: fireDate.getDate(),
        hour: fireDate.getHours(),
        minute: fireDate.getMinutes(),
        second: fireDate.getSeconds()
      },
      title: String(payload.title ?? '').trim() || '觅里校园 提醒',
      content: String(payload.body ?? '').trim() || '您有即将开始的课程或考试',
      slotType: notificationManager.SlotType.SERVICE_INFORMATION,
      wantAgent: {
        pkgName: BUNDLE_NAME,
        abilityName: ABILITY_NAME,
        uri: buildDeepLinkForTargetView(targetView),
        parameters: {
          targetView,
          deepLink: buildDeepLinkForTargetView(targetView),
          clientReminderId: clientId
        }
      }
    };

    try {
      if (ctx) {
        const map = readIdMap(ctx);
        const oldSysId = map[String(clientId)];
        if (typeof oldSysId === 'number' && oldSysId > 0) {
          await reminderAgentManager.cancelReminder(oldSysId).catch(() => {});
        }
        const sysId = await reminderAgentManager.publishReminder(reminder);
        map[String(clientId)] = sysId;
        writeIdMap(ctx, map);
        return true;
      }
      await reminderAgentManager.publishReminder(reminder);
      return true;
    } catch {
      return false;
    }
  }

  public static async cancelLocalReminders(clientIds: Array<number>): Promise<boolean> {
    if (!Array.isArray(clientIds) || clientIds.length === 0) {
      return true;
    }
    const ctx = ReminderNotificationService.context;
    const emptyMap: Record<string, number> = {};
    const map: Record<string, number> = ctx ? readIdMap(ctx) : emptyMap;
    const removedKeys: Set<string> = new Set<string>();
    let allSucceeded = true;

    for (let i = 0; i < clientIds.length; i++) {
      const clientId = Math.floor(Number(clientIds[i]));
      if (!Number.isFinite(clientId) || clientId <= 0) {
        continue;
      }
      const key = String(clientId);
      const sysId = map[key];
      if (typeof sysId === 'number' && sysId > 0) {
        try {
          await reminderAgentManager.cancelReminder(sysId);
        } catch {
          // 系统已触发或自动回收时允许清理台账记录
          allSucceeded = false;
        }
        removedKeys.add(key);
      }
    }

    if (ctx) {
      const nextMap: Record<string, number> = {};
      const allKeys = Object.keys(map);
      for (let i = 0; i < allKeys.length; i++) {
        const k = allKeys[i];
        if (!removedKeys.has(k)) {
          nextMap[k] = map[k];
        }
      }
      writeIdMap(ctx, nextMap);
    }
    return allSucceeded;
  }

  public static async getPendingLocalReminders(): Promise<Array<PendingReminderSummary>> {
    try {
      const valid = await reminderAgentManager.getValidReminders();
      const ctx = ReminderNotificationService.context;
      const emptyMap: Record<string, number> = {};
      const map: Record<string, number> = ctx ? readIdMap(ctx) : emptyMap;
      const reverseMap: Record<string, number> = {};
      const keys = Object.keys(map);
      for (let i = 0; i < keys.length; i++) {
        const clientKey = keys[i];
        reverseMap[String(map[clientKey])] = Number(clientKey);
      }

      const out: Array<PendingReminderSummary> = [];
      for (let i = 0; i < valid.length; i++) {
        const item = valid[i];
        const params = item.wantAgent?.parameters;
        const paramClientId = params ? Number(params['clientReminderId']) : NaN;
        const mappedId = Number.isFinite(paramClientId) && paramClientId > 0
          ? paramClientId
          : (reverseMap[String(item.notificationId ?? '')] ?? 0);
        if (mappedId <= 0) {
          continue;
        }
        out.push({
          id: mappedId,
          title: String(item.title ?? ''),
          body: String(item.content ?? ''),
          atEpochSecs: 0
        });
      }
      return out;
    } catch {
      return [];
    }
  }
}
