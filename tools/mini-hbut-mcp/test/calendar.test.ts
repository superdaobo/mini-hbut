import assert from 'node:assert/strict'
import test from 'node:test'
import { exams, nextClass, schedule, type View } from '../src/calendar'
import { demo } from '../src/source'

process.env.TZ = 'Asia/Shanghai'

function view(clock: string, data: unknown[]): View {
  return {
    options: { mode: 'local', locations: false },
    now: new Date('2026-09-06T' + clock + ':00+08:00'),
    cache: {
      success: true, data,
      meta: { start_date: '2026-08-31', semester: '2026-2027-1', total_weeks: '20' },
      sync_time: '2026-09-06T00:00:00+08:00',
    },
  }
}

test('正在进行和即将开始严格按节次边界区分，同一时间的冲突都保留', () => {
  const rows = [
    { name: '同一时间甲', weekday: 7, weeks: [1], period: 1, djs: 2 },
    { name: '同一时间乙', weekday: 7, weeks: [1], period: 1, djs: 2 },
    { name: '下周一', weekday: 1, weeks: [2], period: 3 },
  ]
  const early = nextClass(view('08:19', rows))
  assert.equal(early.ongoing.length, 0)
  assert.equal(early.next.length, 2)
  const started = nextClass(view('08:20', rows))
  assert.equal(started.ongoing.length, 2)
  assert.equal(started.next.length, 1)
  assert.equal(started.next[0].date, '2026-09-07')
  assert.equal(nextClass(view('09:54', rows)).ongoing.length, 2)
  assert.equal(nextClass(view('09:55', rows)).ongoing.length, 0)
  assert.deepEqual(nextClass(view('23:59', [])).next, [])
})

test('下一节课跨越空周，不能超出校历的实际结束日', () => {
  const source = view('23:59', [{ name: '隔周实验', weekday: 7, period: 5, weeks: [1, 3] }])
  assert.equal(nextClass(source).next[0].date, '2026-09-20')
  source.cache.meta = { ...source.cache.meta, end_date: '2026-09-19' }
  assert.deepEqual(nextClass(source).next, [])
  assert.equal(nextClass(source).through, '2026-09-19')
})

test('未指定日期时过滤已结束考试，不猜测没有结束时间的考试', () => {
  const today = { date: '2026/9/6', start_time: '8:20' }
  const source = view('10:00', [
    { ...today, course_name: '已结束', start_time: '08:20:00', end_time: '10:00:00' },
    { ...today, course_name: '仍在考', end_time: '10:01' },
    { ...today, course_name: '未知结束' },
    { ...today, course_name: '只有日期', start_time: '', end_time: '16:00' },
  ])
  const result = exams(source, {})
  assert.equal(result.exams.length, 3)
  assert.ok(!result.exams.some(e => e.name === '已结束'))
  assert.equal(result.exams.find(e => e.name === '未知结束')?.time, '08:20')
  assert.equal(result.exams.find(e => e.name === '只有日期')?.time, null)
  assert.equal(exams(source, { date: '2026-09-06' }).exams.length, 4)
})

test('北京时间跨年、跨周和闰日的演示课表始终覆盖今天、明天', () => {
  for (const [utc, today, tomorrow] of [
    ['2023-12-31T15:59:59Z', '2023-12-31', '2024-01-01'],
    ['2024-02-28T16:00:00Z', '2024-02-29', '2024-03-01'],
    ['2026-09-06T16:00:00Z', '2026-09-07', '2026-09-08'],
  ]) {
    const now = new Date(utc)
    const fixture: View = { options: { mode: 'demo', locations: true }, now, cache: demo('timetable', now) }
    const { days } = schedule(fixture, { days: 2 })
    assert.deepEqual(days.map(day => [day.date, day.classes.length]), [[today, 2], [tomorrow, 1]])
    assert.equal(exams({ ...fixture, cache: demo('exams', now) }, {}).exams[0].date, tomorrow)
  }
})
