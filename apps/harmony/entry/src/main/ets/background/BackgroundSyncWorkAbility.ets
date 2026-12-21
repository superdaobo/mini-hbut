/**
 * HarmonyOS NEXT 后台延迟静默巡检扩展（`WorkSchedulerExtensionAbility` 直调 `libmini_hbut_ohos.so`，#1503）。
 *
 * 架构优势：
 * - 直接复用平台无关 Rust 核心 `libmini_hbut_ohos.so` 执行成绩/考试/低电静默变更检测，
 *   无需在 ArkTS 侧重写第二套教务与电费抓取逻辑；
 * - 严格遵守系统资源约束（仅联网、电量健康、最小 20 分钟间隔），并服从用户首启隐私同意与配置开关；
 * - 非敏感状态/事件摘要存入 `@kit.ArkData` Preferences，严禁存储任何密码、Cookie 或 Token。
 */
import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { WorkSchedulerExtensionAbility, workScheduler } from '@kit.BackgroundTasksKit';
import { HostBridgeOperation, NativeCoreBridge } from '../bridge/NativeCoreBridge';
import { HARMONY_ORIGIN } from '../bridge/SchemeRouter';
import { ReminderNotificationService } from '../notification/ReminderNotificationService';
import { HardwareSecretStore } from '../security/HardwareSecretStore';
import { WidgetSnapshotStore } from '../widget/WidgetSnapshotStore';

const BG_PREF_NAME: string = 'mini_hbut_bg_work_v1';
const KEY_CONFIG: string = 'bg_config';
const KEY_CONTEXT: string = 'bg_context';
const KEY_STATE: string = 'bg_state';
const KEY_EVENTS: string = 'bg_detected_events';
const WORK_ID: number = 150301;
const MIN_INTERVAL_SECONDS: number = 20 * 60;
const BUNDLE_NAME: string = 'com.hbut.mini.hm';
const WORK_ABILITY_NAME: string = 'BackgroundSyncWorkAbility';

export interface HarmonyBackgroundConfig {
  enabled: boolean;
  checkGradeChanges: boolean;
  checkExamChanges: boolean;
  checkSchoolInbox: boolean;
  intervalMinutes?: number;
  schemaVersion: number;
}

export interface HarmonyBackgroundContext {
  studentId?: string;
  config?: HarmonyBackgroundConfig;
  loginMethod?: string;
}

export interface HarmonyDetectedEvent {
  id: string;
  type: string;
  detectedAt: string;
  source: string;
  targetView?: string;
  presented: boolean;
  signature: string;
  meta?: Record<string, string | number | boolean>;
}

export interface HarmonyBackgroundSchedulerInfo {
  kind: string;
  status: string;
}

export interface HarmonyBackgroundAuthInfo {
  status: string;
}

export interface HarmonyBackgroundStateSnapshot {
  supported: boolean;
  enabled: boolean;
  scheduler: HarmonyBackgroundSchedulerInfo;
  auth: HarmonyBackgroundAuthInfo;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastResult: string;
  lastError?: string;
  reason?: string;
  updatedAt: string;
}

interface StoredRuntimeState {
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastResult: string;
  lastError?: string;
}

interface SilentCheckCoreResult {
  status?: string;
  checkedAt?: string;
  authStatus?: string;
  events?: Array<HarmonyDetectedEvent>;
  error?: string;
}

interface SilentCheckEnvelope {
  ok?: boolean;
  data?: SilentCheckCoreResult;
  error?: string;
}

function getBgPrefs(context: common.Context): preferences.Preferences {
  return preferences.getPreferencesSync(context, { name: BG_PREF_NAME });
}

function readJsonPref<T>(context: common.Context, key: string, fallback: T): T {
  try {
    const raw = String(getBgPrefs(context).getSync(key, ''));
    if (!raw || raw.trim().length === 0) {
      return fallback;
    }
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonPref(context: common.Context, key: string, value: Object): void {
  const prefs = getBgPrefs(context);
  prefs.putSync(key, JSON.stringify(value));
  prefs.flush().catch(() => {});
}

function appendDetectedEvents(context: common.Context, incoming: Array<HarmonyDetectedEvent>): void {
  if (!Array.isArray(incoming) || incoming.length === 0) {
    return;
  }
  const existing = readJsonPref<Array<HarmonyDetectedEvent>>(context, KEY_EVENTS, []);
  const merged = existing.concat(incoming);
  const trimmed = merged.length > 50 ? merged.slice(merged.length - 50) : merged;
  writeJsonPref(context, KEY_EVENTS, trimmed);
}

function ensureBackgroundCoreReady(context: common.Context): void {
  ReminderNotificationService.attachContext(context);
  if (NativeCoreBridge.isInitialized()) {
    return;
  }
  NativeCoreBridge.registerSecretStoreBridge(
    (opJson: string): string => HardwareSecretStore.handleBridgeOperation(opJson),
    true
  );
  NativeCoreBridge.registerHostBridge((op: HostBridgeOperation): string => {
    if (op.op === 'send_local_notification') {
      let targetView = 'notifications';
      if (op.payloadJson) {
        try {
          const parsed = JSON.parse(op.payloadJson) as Record<string, Object>;
          targetView = String(parsed['targetView'] ?? op.payloadJson);
        } catch {
          targetView = op.payloadJson;
        }
      }
      ReminderNotificationService.sendLocalNotification({
        title: op.title ?? '觅里校园',
        body: op.body ?? '检测到校园信息更新',
        targetView
      }).catch(() => {});
      return JSON.stringify({ ok: true });
    }
    if (op.op === 'write_widget_snapshot') {
      WidgetSnapshotStore.handleSnapshotFromCore(
        context,
        op.kind ?? 'refresh',
        op.payloadJson ?? ''
      );
      return JSON.stringify({ ok: true });
    }
    return JSON.stringify({ ok: true });
  });
  NativeCoreBridge.initCore(context.filesDir, context.cacheDir, [HARMONY_ORIGIN]);
}

export class BackgroundWorkController {
  private static context: common.Context | null = null;

  public static attachContext(context: common.Context): void {
    BackgroundWorkController.context = context;
  }

  public static getState(ctxOverride?: common.Context): HarmonyBackgroundStateSnapshot {
    const now = new Date().toISOString();
    const ctx = ctxOverride ?? BackgroundWorkController.context;
    if (!ctx) {
      const emptySnapshot: HarmonyBackgroundStateSnapshot = {
        supported: false,
        enabled: false,
        scheduler: { kind: 'harmony-workscheduler', status: 'unavailable' },
        auth: { status: 'unknown' },
        lastAttemptAt: null,
        lastSuccessAt: null,
        lastResult: 'unknown',
        reason: 'HarmonyOS 上下文尚未就绪',
        updatedAt: now
      };
      return emptySnapshot;
    }

    const config = readJsonPref<HarmonyBackgroundConfig | null>(ctx, KEY_CONFIG, null);
    const savedContext = readJsonPref<HarmonyBackgroundContext | null>(ctx, KEY_CONTEXT, null);
    const runtimeState = readJsonPref<StoredRuntimeState>(ctx, KEY_STATE, {
      lastAttemptAt: null,
      lastSuccessAt: null,
      lastResult: 'unknown'
    });
    const hasScope = Boolean(savedContext?.studentId && savedContext.studentId.trim().length > 0);
    const enabled = Boolean(config?.enabled && hasScope);
    const status = !hasScope && config?.enabled
      ? 'unavailable'
      : enabled
        ? 'ready'
        : 'disabled';
    const authStatus = runtimeState.lastResult === 'auth-expired'
      ? 'expired'
      : hasScope
        ? 'ready'
        : 'missing';

    const snapshot: HarmonyBackgroundStateSnapshot = {
      supported: true,
      enabled,
      scheduler: { kind: 'harmony-workscheduler', status },
      auth: { status: authStatus },
      lastAttemptAt: runtimeState.lastAttemptAt,
      lastSuccessAt: runtimeState.lastSuccessAt,
      lastResult: runtimeState.lastResult,
      lastError: runtimeState.lastError,
      reason: enabled
        ? 'HarmonyOS WorkScheduler 后台静默巡检已就绪'
        : !hasScope && config?.enabled
          ? '等待登录并同步学号上下文后启用 WorkScheduler'
          : 'HarmonyOS WorkScheduler 后台巡检当前已关闭',
      updatedAt: now
    };
    return snapshot;
  }

  public static async setConfig(
    config: HarmonyBackgroundConfig,
    ctxOverride?: common.Context
  ): Promise<HarmonyBackgroundStateSnapshot> {
    const ctx = ctxOverride ?? BackgroundWorkController.context;
    if (!ctx) {
      return BackgroundWorkController.getState();
    }
    writeJsonPref(ctx, KEY_CONFIG, config);

    const intervalMinutes = Math.max(20, Math.floor(Number(config.intervalMinutes ?? 30) || 30));
    const workInfo: workScheduler.WorkInfo = {
      workId: WORK_ID,
      bundleName: BUNDLE_NAME,
      abilityName: WORK_ABILITY_NAME,
      networkType: workScheduler.NetworkType.NETWORK_TYPE_ANY,
      batteryStatus: workScheduler.BatteryStatus.BATTERY_STATUS_OKAY,
      isRepeat: true,
      repeatCycleTime: Math.max(MIN_INTERVAL_SECONDS, intervalMinutes * 60),
      isPersisted: true
    };

    try {
      if (config.enabled) {
        workScheduler.startWork(workInfo);
      } else {
        workScheduler.stopWork(workInfo, false);
      }
    } catch {
      // 忽略系统在模拟器或省电模式下拒绝调度时的异常，状态如实反映
    }
    return BackgroundWorkController.getState(ctx);
  }

  public static syncContext(
    payload: HarmonyBackgroundContext,
    ctxOverride?: common.Context
  ): boolean {
    const ctx = ctxOverride ?? BackgroundWorkController.context;
    const studentId = String(payload?.studentId ?? '').trim();
    if (!ctx || studentId.length === 0) {
      return false;
    }
    // 严格只落盘非敏感业务 scope，绝不保存密码/Cookie/Token
    const storedContext: HarmonyBackgroundContext = {
      studentId,
      loginMethod: payload.loginMethod ?? 'cas'
    };
    writeJsonPref(ctx, KEY_CONTEXT, storedContext);
    if (payload.config) {
      writeJsonPref(ctx, KEY_CONFIG, payload.config);
    }
    return true;
  }

  public static clearContext(ctxOverride?: common.Context): boolean {
    const ctx = ctxOverride ?? BackgroundWorkController.context;
    if (!ctx) {
      return false;
    }
    try {
      const prefs = getBgPrefs(ctx);
      prefs.deleteSync(KEY_CONFIG);
      prefs.deleteSync(KEY_CONTEXT);
      prefs.deleteSync(KEY_EVENTS);
      prefs.deleteSync(KEY_STATE);
      prefs.flush().catch(() => {});
      try {
        workScheduler.stopWork(
          {
            workId: WORK_ID,
            bundleName: BUNDLE_NAME,
            abilityName: WORK_ABILITY_NAME
          },
          false
        );
      } catch {
        // 无活跃调度任务或模拟器拒绝 stopWork 时不影响本地上下文清空成功
      }
      return true;
    } catch {
      return false;
    }
  }

  public static consumeDetectedEvents(ctxOverride?: common.Context): Array<HarmonyDetectedEvent> {
    const ctx = ctxOverride ?? BackgroundWorkController.context;
    if (!ctx) {
      return [];
    }
    const events = readJsonPref<Array<HarmonyDetectedEvent>>(ctx, KEY_EVENTS, []);
    if (events.length > 0) {
      writeJsonPref(ctx, KEY_EVENTS, []);
    }
    return events;
  }

  /**
   * 实际执行一次静默巡检：直调 `libmini_hbut_ohos.so` 的 `run_background_silent_check` 命令。
   */
  public static async executeSilentCheck(ctxOverride?: common.Context): Promise<string> {
    const ctx = ctxOverride ?? BackgroundWorkController.context;
    if (!ctx) {
      return 'unknown';
    }
    const nowIso = new Date().toISOString();
    const savedContext = readJsonPref<HarmonyBackgroundContext | null>(ctx, KEY_CONTEXT, null);
    const config = readJsonPref<HarmonyBackgroundConfig | null>(ctx, KEY_CONFIG, null);
    const studentId = String(savedContext?.studentId ?? '').trim();
    if (studentId.length === 0) {
      const missingState: StoredRuntimeState = {
        lastAttemptAt: nowIso,
        lastSuccessAt: null,
        lastResult: 'auth-expired',
        lastError: '尚未绑定学号上下文'
      };
      writeJsonPref(ctx, KEY_STATE, missingState);
      return 'auth-expired';
    }

    ensureBackgroundCoreReady(ctx);
    const argsJson = JSON.stringify({
      studentId,
      checkGrades: config?.checkGradeChanges ?? true,
      checkExams: config?.checkExamChanges ?? true,
      checkElectricity: true,
      lowElectricityThreshold: 15.0,
      notifyHost: true,
      source: 'harmony-workscheduler'
    });

    try {
      const raw = await NativeCoreBridge.invokeCommand('run_background_silent_check', argsJson);
      const envelope = JSON.parse(raw) as SilentCheckEnvelope;
      if (!envelope.ok || !envelope.data) {
        const failedState: StoredRuntimeState = {
          lastAttemptAt: nowIso,
          lastSuccessAt: null,
          lastResult: 'network-error',
          lastError: envelope.error ?? '静默巡检返回失败'
        };
        writeJsonPref(ctx, KEY_STATE, failedState);
        return 'network-error';
      }

      const resultStatus = String(envelope.data.status ?? 'unchanged');
      if (Array.isArray(envelope.data.events) && envelope.data.events.length > 0) {
        appendDetectedEvents(ctx, envelope.data.events);
      }
      const prev = readJsonPref<StoredRuntimeState>(ctx, KEY_STATE, {
        lastAttemptAt: null,
        lastSuccessAt: null,
        lastResult: 'unknown'
      });
      const succeeded = resultStatus === 'unchanged' || resultStatus === 'changed';
      const nextState: StoredRuntimeState = {
        lastAttemptAt: nowIso,
        lastSuccessAt: succeeded ? nowIso : prev.lastSuccessAt,
        lastResult: resultStatus,
        lastError: envelope.data.error
      };
      writeJsonPref(ctx, KEY_STATE, nextState);
      return resultStatus;
    } catch (err) {
      const errState: StoredRuntimeState = {
        lastAttemptAt: nowIso,
        lastSuccessAt: null,
        lastResult: 'network-error',
        lastError: String(err)
      };
      writeJsonPref(ctx, KEY_STATE, errState);
      return 'network-error';
    }
  }
}

export default class BackgroundSyncWorkAbility extends WorkSchedulerExtensionAbility {
  onWorkStart(_workInfo: workScheduler.WorkInfo): void {
    BackgroundWorkController.attachContext(this.context);
    BackgroundWorkController.executeSilentCheck(this.context).catch(() => {
      // 后台异常不向外抛崩溃
    });
  }

  onWorkStop(_workInfo: workScheduler.WorkInfo): void {
    const prev = readJsonPref<StoredRuntimeState>(this.context, KEY_STATE, {
      lastAttemptAt: null,
      lastSuccessAt: null,
      lastResult: 'unknown'
    });
    const cancelledState: StoredRuntimeState = {
      lastAttemptAt: new Date().toISOString(),
      lastSuccessAt: prev.lastSuccessAt,
      lastResult: 'cancelled'
    };
    writeJsonPref(this.context, KEY_STATE, cancelledState);
  }
}
