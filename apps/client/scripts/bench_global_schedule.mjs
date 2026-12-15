import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { prepareClassSchedule, classScheduleForWeek, classCourseDetail } from '../src/features/schedule/utils/globalClassSchedule.ts'

// 运行 node apps/client/scripts/bench_global_schedule.mjs（Node ≥22.18，需要下方基线提交）。
// 只比较班级周视图的数据准备与详情计算，不含 I/O、Vue 渲染、动画。
const cwd = fileURLToPath(new URL('../../..', import.meta.url))
const base = 'f11792f5dd0fa0f19ebf1148b1f74d948e807ebb'
const src = execFileSync('git', ['show', base + ':apps/client/src/components/GlobalScheduleView.vue'], { cwd, encoding: 'utf8' }).replace(/\r/g, '')
function part(start, end) {
  const i = src.indexOf(start)
  const j = src.indexOf(end, i)
  assert.ok(i >= 0 && j > i, start)
  return src.slice(i, j)
}
const source = [
  part('const WEEKDAY_MAP', '// 课表配色'),
  part('const courseThemes', 'const timeSchedule'),
  part('const toPositiveInt', 'const readStoredScheduleMeta'),
  part('const collectWeeksFromRows', 'const options = ref('),
  part('const decodeHtmlEntities', 'const normalizeFieldValue'),
  'const computed = f => f; const selectedClass = { value: null }, selectedWeek = { value: 1 }',
  part('const classScheduleData = computed', '// 课表格子样式'),
  'return {setRows(rows) { selectedClass.value = {courses: rows} }, grid(week) {selectedWeek.value = week; return classScheduleData()}, collectWeeksFromRows, stripHtml, formatSegmentText}'
].join('\n')
// 两侧使用原版 range 格式化，最后的 i18n 字典查询换成相同的无 I/O 占位符。
const t = () => '未知课程'
const tf = (_key, args) => '第' + args.w + '周 星期' + args.day + ' ' + args.s + '-' + args.e + '节'
const old = Function('t', 'tf', source)(t, tf)
const publicFields = c => [c.name, c.teacher, c.room, c.period, c.djs, c.weeks, c.colorIndex, c._uid]

function baseline(rows) {
  old.setRows(rows)
  return { weeks: old.collectWeeksFromRows(rows), grid: old.grid, detail: course => course._detailRow }
}

function optimized(rows) {
  const schedule = prepareClassSchedule(rows, old.stripHtml, t, 12)
  return {
    weeks: schedule.weeks,
    grid: week => classScheduleForWeek(schedule, week),
    detail: course => classCourseDetail(course, old.formatSegmentText)
  }
}

function fixture(length) {
  const spans = ['第1-16周 ', '第2,4,6,8,10,12,14,16周 ', '第16-9周 ', '']
  const days = '一二三四五六日'
  return Array.from({ length }, (_, i) => {
    const raw = `${spans[i % 4]}星期${days[i % 7]} ${i % 10 + 1}-${i % 10 + 2}节【R${i % 13}】`
    let sksjdd = raw
    if (i % 29 === 0) sksjdd = '待定'
    else if (i % 5 === 0) sksjdd += ';星期五 3节'
    return { id: i, sksjdd, kcmc: '课' + i % 55, skjs: '教师' + i % 9, skdd: '后备教室' }
  })
}

function check(rows) {
  const before = baseline(rows)
  const after = optimized(rows)
  assert.deepEqual(after.weeks, before.weeks)
  for (const week of [0, ...before.weeks, 20]) {
    const a = before.grid(week)
    const b = after.grid(week)
    for (let day = 1; day <= 7; day++) {
      assert.deepEqual(b[day].map(publicFields), a[day].map(publicFields))
      assert.deepEqual(b[day].map(after.detail), a[day].map(before.detail))
    }
  }
}

function visit(makeSchedule, rows, weekCount) {
  const schedule = makeSchedule(rows)
  let total = schedule.weeks.length
  for (let week = 1; week <= weekCount; week++) {
    const first = Object.values(schedule.grid(week)).find(day => day.length)?.[0]
    if (first) total += schedule.detail(first).sksjdd.length
  }
  return total
}

function measure(rows, weekCount) {
  const repetitions = weekCount === 1 && rows.length <= 32 ? 5 : 1
  const variants = [baseline, optimized]
  const times = [[], []]
  let checksum = 0
  for (let sample = -7; sample < 21; sample++) {
    for (const index of sample % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now()
      for (let repeat = 0; repeat < repetitions; repeat++) {
        checksum += visit(variants[index], rows, weekCount)
      }
      if (sample >= 0) times[index].push((performance.now() - start) / repetitions)
    }
  }
  assert.ok(checksum)
  const [before, after] = times.map(values => values.sort((a, b) => a - b)[10])
  console.log(`${rows.length} rows, ${weekCount} week(s): ${before.toFixed(3)} → ${after.toFixed(3)} ms (${(before / after).toFixed(2)}×)`)
}

for (const size of [32, 256, 1024]) {
  const rows = fixture(size)
  check(rows)
  measure(rows, 1)
  measure(rows, 16)
}
