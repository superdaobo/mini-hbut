import { describe, expect, it } from 'vitest'
import { buildHomeSearchSections, buildWeeklyCourseSearchEntries } from './home_search'

const modules = [
  {
    id: 'grades',
    name: '成绩查询',
    desc: '查看所有学期成绩',
    aliases: ['分数', '绩点']
  },
  {
    id: 'electricity',
    name: '电费查询',
    desc: '宿舍电费余额',
    aliases: ['宿舍电费', '余额']
  }
]

describe('home search service', () => {
  it('does not list anything without a query or an explicit scope', () => {
    expect(buildHomeSearchSections({ modules })).toEqual([])
  })

  it('lists the selected layer in its original order, excluding unavailable services', () => {
    const rows = [...modules, { id: 'hidden', name: '隐藏', enabled: false }]
    const result = buildHomeSearchSections({ modules: rows, layer: 'service', notices: [{ title: '公告' }] })
    expect(result).toHaveLength(1)
    expect(result[0].items.map(item => item.id)).toEqual(['grades', 'electricity'])
  })

  it('never selects a service when the user asks to search courses', () => {
    const options = { modules, courses: [{ name: '电费与计量' }], query: '电费' }
    expect(buildHomeSearchSections({ ...options, layer: 'course' })[0].items[0].type).toBe('course')
    expect(buildHomeSearchSections({ ...options, layer: 'notice' })).toEqual([])
  })

  it('ranks exact service name matches before fuzzy aliases', () => {
    const sections = buildHomeSearchSections({
      query: '电费',
      modules
    })

    expect(sections[0].title).toBe('服务')
    expect(sections[0].items[0]).toMatchObject({
      type: 'service',
      id: 'electricity',
      title: '电费查询'
    })
  })

  it('returns course matches as schedule results', () => {
    const sections = buildHomeSearchSections({
      query: '高数',
      modules,
      courses: [
        {
          key: 'course-1',
          name: '高等数学',
          room: '教一 101',
          start: '08:20',
          end: '09:55'
        }
      ]
    })

    const courseSection = sections.find((section) => section.title === '课程')
    expect(courseSection?.items[0]).toMatchObject({
      type: 'course',
      id: 'course-1',
      title: '高等数学',
      target: 'schedule'
    })
  })

  it('shares the agenda week filter and duration rules, including old schedules without weeks', () => {
    const base = { weekday: 1, period: 2, name: '校历课', periods: 2 }
    const courses = [base, { ...base, name: '停课', weeks: [] }, { ...base, name: '无效', weeks: [false] }]
    expect(buildWeeklyCourseSearchEntries({ courses, currentWeek: 4 })).toMatchObject([
      { name: '校历课', startPeriod: 2, endPeriod: 3 }
    ])
    expect(buildWeeklyCourseSearchEntries({ courses, currentWeek: 0 })).toEqual([])
  })

  it('builds current week course search entries across all weekdays and merges adjacent duplicates', () => {
    const entries = buildWeeklyCourseSearchEntries({
      currentWeek: 8,
      periodTimeMap: {
        1: { start: '08:20', end: '09:05' },
        2: { start: '09:10', end: '09:55' },
        3: { start: '10:15', end: '11:00' }
      },
      courses: [
        {
          name: '高等数学',
          room: '教一 101',
          teacher: '张老师',
          weekday: 1,
          period: 1,
          djs: 1,
          weeks: [8]
        },
        {
          name: '高等数学',
          room: '教一 101',
          teacher: '张老师',
          weekday: 1,
          period: 2,
          djs: 1,
          weeks: [8]
        },
        {
          name: '高等数学',
          room: '教二 201',
          teacher: '张老师',
          weekday: 5,
          period: 3,
          djs: 1,
          weeks: [8]
        },
        {
          name: '大学英语',
          room: '教三 301',
          teacher: '李老师',
          weekday: 2,
          period: 1,
          djs: 1,
          weeks: [9]
        }
      ]
    })

    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({
      name: '高等数学',
      weekday: 1,
      weekdayLabel: '周一',
      room: '教一 101',
      start: '08:20',
      end: '09:55'
    })
    expect(entries[1]).toMatchObject({
      name: '高等数学',
      weekday: 5,
      weekdayLabel: '周五',
      room: '教二 201',
      start: '10:15',
      end: '11:00'
    })
  })

  it('deduplicates course search results with stable course keys', () => {
    const sections = buildHomeSearchSections({
      query: '高数',
      modules,
      courses: [
        {
          key: 'remote-1',
          dedupeKey: 'week8:math:monday:1-2:room101',
          name: '高等数学',
          room: '教一 101',
          teacher: '张老师',
          weekdayLabel: '周一',
          start: '08:20',
          end: '09:55'
        },
        {
          key: 'custom-1',
          dedupeKey: 'week8:math:monday:1-2:room101',
          name: '高等数学',
          room: '教一 101',
          teacher: '张老师',
          weekdayLabel: '周一',
          start: '08:20',
          end: '09:55'
        }
      ]
    })

    const courseSection = sections.find((section) => section.title === '课程')
    expect(courseSection?.items).toHaveLength(1)
    expect(courseSection?.items[0]).toMatchObject({
      type: 'course',
      title: '高等数学',
      subtitle: '周一 · 08:20 - 09:55 · 教一 101 · 张老师'
    })
  })

  it('searches notices by title and summary', () => {
    const sections = buildHomeSearchSections({
      query: '讲座',
      modules,
      notices: [
        {
          id: 'notice-1',
          title: '图书馆讲座安排',
          summary: '本周三开放报名'
        }
      ]
    })

    const noticeSection = sections.find((section) => section.title === '资讯')
    expect(noticeSection?.items[0]).toMatchObject({
      type: 'notice',
      id: 'notice-1',
      title: '图书馆讲座安排'
    })
  })

  it('never matches built-in playground entries or aliases when playground is unlisted (#1407)', () => {
    const searchWithApps = (query: string) =>
      buildHomeSearchSections({
        query,
        modules,
        recommendedApps: [
          {
            appId: 'builtin-hbut-playground',
            name: '湖工游乐场',
            description: '汇集 11 款校园休闲小游戏，支持积分任务、全校排行榜与匿名漂流瓶互动',
            iconUrl: '',
            isBuiltin: true,
            builtinTargetView: 'more'
          },
          {
            appId: 'mini-hbut-playground',
            name: '湖工游乐场',
            description: '校园休闲小游戏与漂流瓶',
            iconUrl: '',
            isBuiltin: false
          },
          {
            appId: 'campus-forum',
            name: '工大社区论坛',
            description: '校内课程评价与闲置互助',
            iconUrl: 'https://forum.hbut.site/icon.png',
            isBuiltin: false
          }
        ]
      } as Parameters<typeof buildHomeSearchSections>[0])

    for (const aliasQuery of ['湖工游乐场', '游乐场', '小游戏', '漂流瓶', '积分']) {
      const sections = searchWithApps(aliasQuery)
      const appSection = sections.find((section) => section.title === '推荐应用')
      const builtinHits = (appSection?.items || []).filter(
        (item) => item.id === 'builtin-hbut-playground'
      )
      expect(builtinHits).toEqual([])
    }
    const unlistedSections = buildHomeSearchSections({
      query: '游乐场',
      modules,
      recommendedApps: []
    } as Parameters<typeof buildHomeSearchSections>[0])
    expect(unlistedSections.filter((section) => section.title === '推荐应用')).toEqual([])

    const remoteSections = searchWithApps('闲置互助')
    const remoteAppSection = remoteSections.find((section) => section.title === '推荐应用')
    expect(remoteAppSection?.items[0]).toMatchObject({
      type: 'recommended_app',
      id: 'campus-forum',
      title: '工大社区论坛',
      subtitle: '校内课程评价与闲置互助',
      iconUrl: 'https://forum.hbut.site/icon.png',
      isBuiltin: false
    })
  })
})
