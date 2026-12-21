/**
 * HarmonyOS NEXT 桌面服务卡片快照持久化与主动刷新存储（`@kit.ArkData` Preferences + `@kit.FormKit`，#1502）。
 *
 * 职责边界：
 * - 仅存储非敏感的展示快照（今日课表、电费余额、近期考试、主题配色与已绑定 formId 列表），
 *   严禁将任何密码/Cookie/加密主密钥写入 Preferences；
 * - 响应 Rust `HostBridge::write_widget_snapshot(kind, payloadJson)` 回调，落盘后立即调用
 *   `formProvider.updateForm()` 主动刷新全部已添加的桌面服务卡片。
 */
import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { formBindingData, formProvider } from '@kit.FormKit';

const PREF_NAME: string = 'mini_hbut_widget_snapshots';
const KEY_SCHEDULE: string = 'snapshot_schedule';
const KEY_ELECTRICITY: string = 'snapshot_electricity';
const KEY_EXAM: string = 'snapshot_exam';
const KEY_EVENTS: string = 'snapshot_events';
const KEY_THEME_COLOR: string = 'widget_theme_color';
const KEY_THEME_MODE: string = 'widget_theme_mode';
const KEY_FORM_REGISTRY: string = 'registered_forms_v1';

export const FORM_NAME_SCHEDULE: string = 'TodayScheduleCard';
export const FORM_NAME_ELECTRICITY: string = 'ElectricityCard';
export const FORM_NAME_EXAM: string = 'ExamCountdownCard';

export interface ScheduleCourseItem {
  name: string;
  timeText: string;
  location: string;
  periodStart: number;
}

export interface ScheduleCardBindingData {
  hasData: boolean;
  dateLabel: string;
  weekLabel: string;
  courseCount: number;
  courses: Array<ScheduleCourseItem>;
  emptyText: string;
  deepLink: string;
  updatedAt: string;
}

export interface ElectricityCardBindingData {
  hasData: boolean;
  roomLabel: string;
  quantityText: string;
  acQuantityText: string;
  isLow: boolean;
  statusLabel: string;
  deepLink: string;
  updatedAt: string;
}

export interface ExamItemSummary {
  courseName: string;
  dateText: string;
  location: string;
  seatNo: string;
}

export interface ExamCardBindingData {
  hasData: boolean;
  daysLeftText: string;
  nextCourseName: string;
  nextDetailText: string;
  exams: Array<ExamItemSummary>;
  emptyText: string;
  deepLink: string;
  updatedAt: string;
}

function getPrefsSync(context: common.Context): preferences.Preferences {
  return preferences.getPreferencesSync(context, { name: PREF_NAME });
}

function readFormRegistry(prefs: preferences.Preferences): Record<string, string> {
  const raw = String(prefs.getSync(KEY_FORM_REGISTRY, '{}'));
  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeFormRegistry(prefs: preferences.Preferences, map: Record<string, string>): void {
  prefs.putSync(KEY_FORM_REGISTRY, JSON.stringify(map));
  prefs.flush().catch(() => {});
}

export function buildScheduleCardData(rawJson: string): ScheduleCardBindingData {
  const fallback: ScheduleCardBindingData = {
    hasData: false,
    dateLabel: '今日课程',
    weekLabel: '',
    courseCount: 0,
    courses: [],
    emptyText: '今日无课，放松一下',
    deepLink: 'minihbut://schedule?source=widget',
    updatedAt: ''
  };
  if (!rawJson || rawJson.trim().length === 0) {
    return fallback;
  }
  try {
    const parsed = JSON.parse(rawJson) as Record<string, Object>;
    const rawCourses = parsed['courses'];
    const items: Array<ScheduleCourseItem> = [];
    if (Array.isArray(rawCourses)) {
      for (let i = 0; i < rawCourses.length && items.length < 4; i++) {
        const entry = rawCourses[i] as Record<string, Object>;
        const name = String(entry['name'] ?? entry['course_name'] ?? '').trim();
        if (!name) continue;
        const start = String(entry['time_start'] ?? entry['startTime'] ?? '').trim();
        const end = String(entry['time_end'] ?? entry['endTime'] ?? '').trim();
        const periodStart = Number(entry['period_start'] ?? entry['periodStart'] ?? 0) || 0;
        const timeText = start && end ? `${start}-${end}` : (periodStart > 0 ? `第${periodStart}节` : '');
        const location = String(entry['location'] ?? entry['room'] ?? '待定教室').trim();
        items.push({ name, timeText, location, periodStart });
      }
    }
    const dateVal = String(parsed['date'] ?? '').trim();
    const weekIdx = Number(parsed['week_index'] ?? parsed['weekIndex'] ?? 0) || 0;
    const deepLink = dateVal
      ? `minihbut://schedule?date=${encodeURIComponent(dateVal)}&source=widget`
      : 'minihbut://schedule?source=widget';
    return {
      hasData: items.length > 0,
      dateLabel: dateVal || '今日课程',
      weekLabel: weekIdx > 0 ? `第${weekIdx}周` : '',
      courseCount: items.length,
      courses: items,
      emptyText: '今日无课，放松一下',
      deepLink,
      updatedAt: String(parsed['updated_at'] ?? parsed['generated_at'] ?? '')
    };
  } catch {
    return fallback;
  }
}

export function buildElectricityCardData(rawJson: string): ElectricityCardBindingData {
  const fallback: ElectricityCardBindingData = {
    hasData: false,
    roomLabel: '未绑定宿舍',
    quantityText: '--',
    acQuantityText: '',
    isLow: false,
    statusLabel: '打开应用同步宿舍电费',
    deepLink: 'minihbut://electricity?source=widget',
    updatedAt: ''
  };
  if (!rawJson || rawJson.trim().length === 0) {
    return fallback;
  }
  try {
    const parsed = JSON.parse(rawJson) as Record<string, Object>;
    const quantity = Number(parsed['quantity']);
    if (!Number.isFinite(quantity)) {
      return fallback;
    }
    const acQuantity = Number(parsed['acQuantity'] ?? parsed['ac_quantity']);
    const isLow = Boolean(parsed['isLow'] ?? parsed['is_low'] ?? quantity < 15);
    return {
      hasData: true,
      roomLabel: String(parsed['room'] ?? '宿舍电费').trim() || '宿舍电费',
      quantityText: `${quantity.toFixed(1)} 度`,
      acQuantityText: Number.isFinite(acQuantity) ? `空调 ${acQuantity.toFixed(1)} 度` : '',
      isLow,
      statusLabel: isLow ? '电量偏低，建议及时充值' : '电量充足',
      deepLink: 'minihbut://electricity?source=widget',
      updatedAt: String(parsed['updated_at'] ?? '')
    };
  } catch {
    return fallback;
  }
}

export function buildExamCardData(rawJson: string): ExamCardBindingData {
  const fallback: ExamCardBindingData = {
    hasData: false,
    daysLeftText: '--',
    nextCourseName: '近期暂无考试安排',
    nextDetailText: '打开应用同步最新考务',
    exams: [],
    emptyText: '近期暂无考试安排',
    deepLink: 'minihbut://exam?source=widget',
    updatedAt: ''
  };
  if (!rawJson || rawJson.trim().length === 0) {
    return fallback;
  }
  try {
    const parsed = JSON.parse(rawJson) as Record<string, Object>;
    const rawExams = parsed['exams'];
    const exams: Array<ExamItemSummary> = [];
    if (Array.isArray(rawExams)) {
      for (let i = 0; i < rawExams.length && exams.length < 3; i++) {
        const entry = rawExams[i] as Record<string, Object>;
        const courseName = String(entry['course_name'] ?? entry['courseName'] ?? '').trim();
        if (!courseName) continue;
        const examDate = String(entry['exam_date'] ?? entry['examDate'] ?? '').trim();
        const examTime = String(entry['exam_time'] ?? entry['examTime'] ?? '').trim();
        const location = String(entry['location'] ?? '考场待定').trim();
        const seatNo = String(entry['seat_no'] ?? entry['seatNo'] ?? '').trim();
        exams.push({
          courseName,
          dateText: examTime ? `${examDate} ${examTime}` : examDate,
          location,
          seatNo
        });
      }
    }
    if (exams.length === 0) {
      return fallback;
    }
    const daysLeftRaw = Number(parsed['days_left'] ?? parsed['daysLeft']);
    const daysLeftText = Number.isFinite(daysLeftRaw) && daysLeftRaw >= 0
      ? `${Math.floor(daysLeftRaw)} 天`
      : '近期';
    const first = exams[0];
    const seatSuffix = first.seatNo ? ` · ${first.seatNo}座` : '';
    return {
      hasData: true,
      daysLeftText,
      nextCourseName: first.courseName,
      nextDetailText: `${first.dateText} · ${first.location}${seatSuffix}`,
      exams,
      emptyText: '近期暂无考试安排',
      deepLink: 'minihbut://exam?source=widget',
      updatedAt: String(parsed['updated_at'] ?? '')
    };
  } catch {
    return fallback;
  }
}

export class WidgetSnapshotStore {
  public static registerForm(context: common.Context, formId: string, formName: string): void {
    const prefs = getPrefsSync(context);
    const map = readFormRegistry(prefs);
    map[formId] = formName;
    writeFormRegistry(prefs, map);
  }

  public static unregisterForm(context: common.Context, formId: string): void {
    const prefs = getPrefsSync(context);
    const map = readFormRegistry(prefs);
    const next: Record<string, string> = {};
    const keys = Object.keys(map);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k !== formId) {
        next[k] = map[k];
      }
    }
    writeFormRegistry(prefs, next);
  }

  public static buildBindingDataForForm(
    context: common.Context,
    formName: string
  ): formBindingData.FormBindingData {
    const prefs = getPrefsSync(context);
    if (formName === FORM_NAME_ELECTRICITY) {
      const raw = String(prefs.getSync(KEY_ELECTRICITY, ''));
      return formBindingData.createFormBindingData(buildElectricityCardData(raw));
    }
    if (formName === FORM_NAME_EXAM) {
      const raw = String(prefs.getSync(KEY_EXAM, ''));
      return formBindingData.createFormBindingData(buildExamCardData(raw));
    }
    const raw = String(prefs.getSync(KEY_SCHEDULE, ''));
    return formBindingData.createFormBindingData(buildScheduleCardData(raw));
  }

  public static refreshSingleForm(context: common.Context, formId: string): void {
    if (!formId || formId.trim().length === 0) {
      return;
    }
    const prefs = getPrefsSync(context);
    const registry = readFormRegistry(prefs);
    const formName = registry[formId];
    if (!formName) {
      // 注册表缺失该 formId（例如系统升级恢复场景）时回退全量刷新，避免用错误卡片数据覆写
      WidgetSnapshotStore.refreshRegisteredForms(context);
      return;
    }
    const data = WidgetSnapshotStore.buildBindingDataForForm(context, formName);
    formProvider.updateForm(formId, data).catch(() => {
      // 卡片已被系统回收或尚未激活时安全忽略
    });
  }

  public static refreshRegisteredForms(context: common.Context, targetFormName?: string): void {
    const prefs = getPrefsSync(context);
    const registry = readFormRegistry(prefs);
    const formIds = Object.keys(registry);
    for (let i = 0; i < formIds.length; i++) {
      const formId = formIds[i];
      const formName = registry[formId];
      if (targetFormName && formName !== targetFormName) {
        continue;
      }
      const data = WidgetSnapshotStore.buildBindingDataForForm(context, formName);
      formProvider.updateForm(formId, data).catch(() => {
        // 卡片已被系统回收或尚未激活时安全忽略
      });
    }
  }

  /**
   * 承接 Rust `HostBridge::write_widget_snapshot(kind, payloadJson)` 的持久化与主动刷卡入口。
   */
  public static handleSnapshotFromCore(
    context: common.Context,
    kind: string,
    payloadJson: string
  ): void {
    const prefs = getPrefsSync(context);
    switch (kind) {
      case 'schedule':
        prefs.putSync(KEY_SCHEDULE, payloadJson);
        prefs.flush().catch(() => {});
        WidgetSnapshotStore.refreshRegisteredForms(context, FORM_NAME_SCHEDULE);
        break;
      case 'electricity':
        prefs.putSync(KEY_ELECTRICITY, payloadJson);
        prefs.flush().catch(() => {});
        WidgetSnapshotStore.refreshRegisteredForms(context, FORM_NAME_ELECTRICITY);
        break;
      case 'exam':
        prefs.putSync(KEY_EXAM, payloadJson);
        prefs.flush().catch(() => {});
        WidgetSnapshotStore.refreshRegisteredForms(context, FORM_NAME_EXAM);
        break;
      case 'events':
        prefs.putSync(KEY_EVENTS, payloadJson);
        prefs.flush().catch(() => {});
        WidgetSnapshotStore.refreshRegisteredForms(context, FORM_NAME_SCHEDULE);
        break;
      case 'theme_color':
        prefs.putSync(KEY_THEME_COLOR, payloadJson);
        prefs.flush().catch(() => {});
        WidgetSnapshotStore.refreshRegisteredForms(context);
        break;
      case 'theme_mode':
        prefs.putSync(KEY_THEME_MODE, payloadJson);
        prefs.flush().catch(() => {});
        WidgetSnapshotStore.refreshRegisteredForms(context);
        break;
      case 'refresh':
        WidgetSnapshotStore.refreshRegisteredForms(context);
        break;
      default:
        // 未知类型保守触发全量刷新
        WidgetSnapshotStore.refreshRegisteredForms(context);
        break;
    }
  }
}
