import { z } from 'zod'

export type Kind = 'timetable' | 'exams'
export type Options = { mode: 'demo' | 'local', locations: boolean }

export const problems = {
  APP_UNAVAILABLE: '请先在同一台电脑上打开支持日程查询的 Mini-HBUT 桌面版。',
  APP_UPDATE_REQUIRED: '当前本地服务不支持日程查询，请更新 Mini-HBUT 桌面版。',
  BAD_CONFIGURATION: '本机服务配置无效，请核对桌面版和 MCP 的端口或令牌文件设置。',
  LOCAL_TOKEN_INVALID: '本机验证失败，请核对桌面版版本和运行账户，不要把令牌发给 AI。',
  NOT_LOGGED_IN: '请在 Mini-HBUT 中自行登录，无需向 AI 提供账号或密码。',
  STUDENT_ONLY: '只有学生账号可以查询个人排考。',
  NO_LOCAL_DATA: '本机没有这项缓存，请先在 Mini-HBUT 中打开相应页面刷新。',
  INVALID_DATA: '本机数据无法解析。请在 Mini-HBUT 中刷新后重试，不能据此判断没有安排。',
  MISSING_CALENDAR: '缓存缺少有效的学期起始日或教学周数，请在 Mini-HBUT 中刷新课表。',
  TIMEOUT: '本机查询超时，请稍后再试。',
  TOO_LARGE: '本机数据超过读取上限，未返回截断结果。',
} as const

export class Problem extends Error {
  constructor(readonly code: keyof typeof problems) {
    super(problems[code])
  }
}

export const date = z.iso.date().regex(/^(?:19|20|21)\d{2}-/)
export const scheduleInput = z.strictObject({
  date: date.optional().describe('起始日期 YYYY-MM-DD，默认北京时间今天'),
  days: z.number().int().min(1).max(7).optional().describe('连续天数，默认 1，最多 7'),
})
export const examsInput = z.strictObject({
  date: date.optional().describe('起始日期 YYYY-MM-DD，省略时从北京时间现在开始，指定时包含当天已结束的考试'),
  days: z.number().int().min(1).max(120).optional().describe('连续天数，默认 30，最多 120'),
})

// 丢弃 Bridge 外层的错误详情、账号等无关字段。不把缓存对象直接当作工具输出。
export const cacheSchema = z.object({
  success: z.literal(true),
  sync_time: z.iso.datetime({ offset: true }).nullish(),
  meta: z.object({
    semester: z.unknown().optional(),
    start_date: z.unknown().optional(),
    end_date: z.unknown().optional(),
    total_weeks: z.unknown().optional(),
  }).nullish(),
  data: z.array(z.unknown()).max(10_000),
})
export type Snapshot = z.infer<typeof cacheSchema>

export const resultBase = {
  source: z.enum(['demo', 'local_cache']),
  timezone: z.literal('Asia/Shanghai'),
  semester: z.string().nullable(),
  syncedAt: z.string().nullable(),
  locationsIncluded: z.boolean(),
  from: z.string(),
  through: z.string(),
  warnings: z.array(z.string()),
}
const classEntry = z.strictObject({
  name: z.string(), start: z.string(), end: z.string(),
  startPeriod: z.number(), endPeriod: z.number(), location: z.string().optional(),
})
export const scheduleOutput = z.strictObject({
  ...resultBase,
  days: z.array(z.strictObject({
    date: z.string(), weekday: z.number(), week: z.number().nullable(),
    classes: z.array(classEntry),
  })),
})
const currentEntry = classEntry.extend({ date: z.string() })
export const nextOutput = z.strictObject({
  ...resultBase, ongoing: z.array(currentEntry), next: z.array(currentEntry),
})
export const examsOutput = z.strictObject({
  ...resultBase,
  exams: z.array(z.strictObject({
    name: z.string(), date: z.string(), time: z.string().nullable(), location: z.string().optional(),
  })),
})
