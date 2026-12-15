import { describe, expect, it, vi } from 'vitest'
import { classCourseDetail, classScheduleForWeek, prepareClassSchedule } from './globalClassSchedule'

// 只模拟这条课名的转换，验证周视图使用注入的文本处理结果。
const courseText = (value: unknown) => value === '<b>力学</b>' ? '力学' : String(value).trim()
const prepare = (rows: Record<string, unknown>[]) =>
  prepareClassSchedule(rows, courseText, () => '未知课程', 12)

describe('全校课表的班级周视图', () => {
  it('按周挑选匹配的原始行，再稳定排序和去重；始终显示不带周次的课段', () => {
    const row = { kcmc: '<b>力学</b>', skjs: ' 王老师 ', skdd: '原教室' }
    const rows = [
      { kcmc: '未排课', sksjdd: '待定' },
      { ...row, id: 1, sksjdd: '第2-1周 星期二 5-6节【B】' },
      { ...row, id: 2, sksjdd: '第2,3周 星期二 5-6节【B】' },
      { ...row, id: 3, sksjdd: '星期二 1节;第4周 星期天 3节[机房]' },
      { id: 4, sksjdd: '第2周 星期二 5-6节【B】' }
    ]
    const schedule = prepare(rows)
    expect(schedule.weeks).toEqual([1, 2, 3, 4])
    const secondWeek = classScheduleForWeek(schedule, 2)
    expect(secondWeek[2].map(c => [c.row.id, c.name, c.period, c.colorIndex])).toEqual([
      [3, '力学', 1, 1], [1, '力学', 5, 1], [4, '未知课程', 5, 2]
    ])
    expect(classScheduleForWeek(schedule, 3)[2].map(c => c.row.id)).toEqual([3, 2])
    expect(classScheduleForWeek(schedule, 4)[7][0].room).toBe('机房')
    expect(classScheduleForWeek(schedule, 99)[2].map(c => c.row.id)).toEqual([3])
    const format = vi.fn(() => '第2周 星期二 5-6节')
    const detail = classCourseDetail(secondWeek[2][1], format)
    expect(format).toHaveBeenCalledTimes(1)
    expect(detail).toEqual({ ...rows[1], kcmc: '力学', skjs: '王老师', skdd: 'B',
      sksjdd: '第2周 星期二 5-6节', schooltime: '第2周 星期二 5-6节' })
    expect(classCourseDetail(secondWeek[2][0], format).skdd).toBe('原教室')
  })

  it('翻周复用同一份解析结果，替换班级数据后重建，空班级无课程', () => {
    const read = vi.fn(() => '第1-20周 星期五 1节')
    const row = { kcmc: '统计', get sksjdd() { return read() } }
    const first = prepare([row])
    for (let week = 1; week <= 20; week++) {
      expect(classScheduleForWeek(first, week)[5]).toHaveLength(1)
    }
    expect(read).toHaveBeenCalledTimes(1)
    read.mockReturnValue('第8周 星期一 2节')
    const refreshed = prepare([row])
    expect(refreshed.weeks).toEqual([8])
    expect(classScheduleForWeek(refreshed, 8)[1][0].period).toBe(2)
    expect(prepare([]).weeks).toEqual([])
    expect(classScheduleForWeek(prepare([]), 1)).toEqual({ 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] })
  })
})
