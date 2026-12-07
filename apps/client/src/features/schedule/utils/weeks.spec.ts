/**
 * #1322 resolveWeekOfToday 纯函数回归：
 * 学期内周次计算 / 开学前后边界 / 非法开学日 / 非法总周数。
 */
import { describe, expect, it } from 'vitest'
import { resolveEffectiveCurrentWeek, resolveWeekOfToday } from './weeks'

/** 本地时区构造日期（避免 ISO 字符串的 UTC 解析歧义） */
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d)

const START = '2026-09-02'

describe('resolveWeekOfToday', () => {
  it('开学第 1 天 = 1', () => {
    expect(resolveWeekOfToday(START, 20, at(2026, 9, 2))).toBe(1)
  })

  it('开学第 7 天（同一教学周最后一天）= 1', () => {
    expect(resolveWeekOfToday(START, 20, at(2026, 9, 8))).toBe(1)
  })

  it('开学第 8 天 = 2', () => {
    expect(resolveWeekOfToday(START, 20, at(2026, 9, 9))).toBe(2)
  })

  it('开学前一天 = 0', () => {
    expect(resolveWeekOfToday(START, 20, at(2026, 9, 1))).toBe(0)
  })

  it('学期最后一天 = totalWeeks，再下一天 = 0', () => {
    // 2026-09-02 + 139 天 = 第 140 天 = 第 20 周最后一天
    expect(resolveWeekOfToday(START, 20, at(2027, 1, 19))).toBe(20)
    // 超过 totalWeeks（第 141 天，第 21 周）
    expect(resolveWeekOfToday(START, 20, at(2027, 1, 20))).toBe(0)
  })

  it('开学日非法（空串 / 非补零格式 / 乱码）= 0', () => {
    expect(resolveWeekOfToday('', 20, at(2026, 9, 2))).toBe(0)
    expect(resolveWeekOfToday('2026-9-2', 20, at(2026, 9, 2))).toBe(0)
    expect(resolveWeekOfToday('abc', 20, at(2026, 9, 2))).toBe(0)
  })

  it('溢出日期（2026-02-31）= 0', () => {
    expect(resolveWeekOfToday('2026-02-31', 20, at(2026, 3, 3))).toBe(0)
  })

  it('totalWeeks 非法（0 / 非有限数）= 0', () => {
    expect(resolveWeekOfToday(START, 0, at(2026, 9, 2))).toBe(0)
    expect(resolveWeekOfToday(START, Number.NaN, at(2026, 9, 2))).toBe(0)
  })

  it('today 带时分秒时归一到当地 00:00，结果不受影响', () => {
    expect(resolveWeekOfToday(START, 20, new Date(2026, 8, 9, 23, 59, 59))).toBe(2)
    expect(resolveWeekOfToday(START, 20, new Date(2026, 8, 8, 0, 0, 1))).toBe(1)
  })
})

describe('resolveEffectiveCurrentWeek', () => {
  it('开学日有效且在学期内时忽略缓存中的旧 current_week，按今天实时计算周次', () => {
    // 2026-09-02 为第 1 周，2026-09-16 为第 3 周；即使旧缓存仍写 current_week=1 也应返回 3
    expect(
      resolveEffectiveCurrentWeek(
        { start_date: START, total_weeks: 20, current_week: 1 },
        { start_date: START, total_weeks: 20, current_week: 2 },
        at(2026, 9, 16)
      )
    ).toBe(3)
  })

  it('主 meta 缺少 start_date 时回落使用 fallbackMeta 的 start_date 实时推算', () => {
    expect(
      resolveEffectiveCurrentWeek(
        { semester: '2026-2027-1', current_week: 1 },
        { semester: '2026-2027-1', start_date: START, total_weeks: 20, current_week: 1 },
        at(2026, 9, 9)
      )
    ).toBe(2)
  })

  it('新学期缺少 start_date 时绝不沿用旧学期的 start_date/total_weeks/current_week', () => {
    // 新学期 2026-2027-2 无 start_date，仅返回 current_week=1；旧学期 2026-2027-1 在今日会算出第 3 周
    expect(
      resolveEffectiveCurrentWeek(
        { semester: '2026-2027-2', current_week: 1 },
        { semester: '2026-2027-1', start_date: START, total_weeks: 20, current_week: 3 },
        at(2026, 9, 16)
      )
    ).toBe(1)
    // 新学期无 start_date 且无 current_week 时回退 1，不借用旧学期的 current_week=8
    expect(
      resolveEffectiveCurrentWeek(
        { semester: '2026-2027-2' },
        { semester: '2026-2027-1', start_date: START, total_weeks: 20, current_week: 8 },
        at(2026, 9, 16)
      )
    ).toBe(1)
    // 旧版缓存缺少 semester 字段时，新学期也不得误借旧 start_date
    expect(
      resolveEffectiveCurrentWeek(
        { semester: '2026-2027-2', current_week: 1 },
        { start_date: START, total_weeks: 20, current_week: 5 },
        at(2026, 9, 16)
      )
    ).toBe(1)
  })

  it('今天不在学期区间内或无开学日时，按 meta → fallbackMeta → 1 回退并受 total_weeks 钳制', () => {
    expect(
      resolveEffectiveCurrentWeek(
        { start_date: '2019-02-18', total_weeks: 18, current_week: 22 },
        null,
        at(2026, 9, 16)
      )
    ).toBe(18)
    expect(
      resolveEffectiveCurrentWeek(
        null,
        { current_week: 6, total_weeks: 20 },
        at(2026, 9, 16)
      )
    ).toBe(6)
    expect(resolveEffectiveCurrentWeek(null, null, at(2026, 9, 16))).toBe(1)
  })
})
