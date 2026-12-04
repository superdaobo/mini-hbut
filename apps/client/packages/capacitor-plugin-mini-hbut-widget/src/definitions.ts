// packages/capacitor-plugin-mini-hbut-widget/src/definitions.ts

/** 与主 App 共享的单门课程，对应 snapshot.courses[i] */
export interface WidgetCourse {
  period_start: number   // 1..14
  period_end: number     // 1..14，且 >= period_start
  time_start: string     // "HH:mm"
  time_end: string       // "HH:mm"
  name: string           // 1..80
  location: string       // 0..80
  teacher: string        // 0..80
  color?: string         // "#RRGGBB"
}

export interface WidgetScheduleDay {
  week_index: number
  weekday: number
  courses: WidgetCourse[]
}

/**
 * Widget 课表索引，可覆盖整学期或连续的部分教学周。
 * App 端预计算最终有效课表，Android 仅按日期选择 week/day。
 */
export interface WidgetScheduleIndex {
  version: 1
  start_date?: string
  base_date: string
  base_week_index: number
  total_weeks: number
  covered_from_week?: number
  covered_through_week?: number
  days: WidgetScheduleDay[]
}

export interface TodayCourseSnapshot {
  version: 1
  generated_at: string   // ISO 8601
  date: string           // "YYYY-MM-DD"
  student_id: string     // 原值，脱敏由渲染层负责
  week_index: number     // 1..60
  weekday: number        // 1..7（1=周一）
  courses: WidgetCourse[]
  /** #881：旧版 Widget 忽略，新版原生端跨天时据此重算 courses。 */
  schedule_index?: WidgetScheduleIndex
  /** 解析后的日期不在缓存覆盖范围内。 */
  coverage_missing?: boolean
}

export type WidgetCapability = 'android-appwidget' | 'ios-widgetkit' | 'unavailable'

export interface WidgetCapabilities {
  platform: WidgetCapability
  /** 系统是否当前安装了至少一个本 App 的 Widget 实例（尽力而为） */
  pinned: boolean
}

export interface ElectricityWidgetSnapshot {
  quantity: number
  room?: string
  acQuantity?: number
  isLow?: boolean
  /** 数据源成功查询的时间，不能用 Widget 重绘时间冒充。 */
  updated_at?: string
}

export interface ExamWidgetItem {
  course_name: string
  exam_date: string
  exam_time: string
  location: string
  seat_no?: string
}

export interface ExamWidgetSnapshot {
  exams: ExamWidgetItem[]
  days_left?: number
  /** 数据源成功同步时间；倒计时由 Android 每次渲染时重新计算。 */
  updated_at?: string
}

export type WidgetBridgeErrorCode =
  | 'SNAPSHOT_TOO_LARGE'     // 超过原生共享存储大小上限
  | 'WRITE_FAILED'           // 底层 I/O 失败
  | 'INVALID_SNAPSHOT'       // schema 校验失败
  | 'UNAVAILABLE'            // 非移动端运行时

export interface MiniHbutWidgetPlugin {
  writeSnapshot(options: { snapshot: TodayCourseSnapshot }): Promise<void>
  writeElectricity(options: { data: ElectricityWidgetSnapshot }): Promise<void>
  writeExam(options: { data: ExamWidgetSnapshot }): Promise<void>
  writeThemeColor(options: { color: string }): Promise<void>
  writeThemeMode(options: { mode: 'system' | 'light' | 'dark' }): Promise<void>
  clearSnapshot(): Promise<void>
  requestRefresh(): Promise<void>
  getCapabilities(): Promise<WidgetCapabilities>
}
