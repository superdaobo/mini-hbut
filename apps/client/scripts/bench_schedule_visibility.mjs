// Node 24+。从仓库任意目录运行，传入要对照的 Git 提交或分支。
// 合成排课数据；计时包含读取偏好、JSON 解析、课程筛选，不包含网络或界面。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { stripTypeScriptTypes } from 'node:module'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import * as current from '../src/utils/schedule_visibility.ts'

const base = process.argv[2]
if (!base) throw new Error('用法：node apps/client/scripts/bench_schedule_visibility.mjs <base-commit>')
const cwd = fileURLToPath(new URL('../../../', import.meta.url))
const path = 'apps/client/src/utils/schedule_visibility.ts'
const source = execFileSync('git', ['show', `${base}:${path}`], { cwd, encoding: 'utf8' })
const before = await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(source)).toString('base64'))
const semester = '2026-2027-1'

function makeWorkload(count, hidden) {
  const courses = Array.from({ length: count }, (_, index) => ({
    id: `slot-${index}`, name: `课程${index}`, course_code: `K${index}`,
    class_name: '一班', weeks: [1, 2, 3, 4, 5, 6, 7, 8]
  }))
  const records = Array.from({ length: hidden }, (_, index) => {
    const course = courses[Math.floor(index * count / hidden)]
    return { key: before.buildOfficialCourseIdentityKey(course), representative: course, source_ids: [course.id] }
  })
  const snapshot = JSON.stringify({
    by_semester: { [semester]: records.filter((_, index) => index % 2 === 0) },
    by_semester_weeks: {
      [semester]: records.filter((_, index) => index % 2 === 1)
        .map(record => ({ ...record, removed_weeks: [2, 4] }))
    }
  })
  return { courses, snapshot }
}

function timeBatch(run, batch) {
  const start = performance.now()
  for (let i = 0; i < batch; i++) run()
  return (performance.now() - start) / batch
}

for (const [rows, rules, batch] of [[48, 0, 50], [48, 6, 20], [400, 80, 2]]) {
  const { courses, snapshot } = makeWorkload(rows, rules)
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: { getItem: () => snapshot }
  })
  const oldRun = () => before.filterVisibleOfficialCourses('demo', semester, courses)
  const newRun = () => current.filterVisibleOfficialCourses('demo', semester, courses)
  assert.deepEqual(newRun(), oldRun())
  for (let i = 0; i < 10; i++) { oldRun(); newRun() }
  const oldTimes = [], newTimes = []
  for (let i = 0; i < 25; i++) {
    // 交替先后次序，减少热身及系统负载差异。
    if (i % 2) oldTimes.push(timeBatch(oldRun, batch))
    newTimes.push(timeBatch(newRun, batch))
    if (i % 2 === 0) oldTimes.push(timeBatch(oldRun, batch))
  }
  const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
  const oldMs = median(oldTimes), newMs = median(newTimes)
  console.log(`${rows} 条排课 / ${rules} 条偏好：${oldMs.toFixed(3)} → ${newMs.toFixed(3)} ms，${(oldMs / newMs).toFixed(2)}×（批均值的中位数）`)
}
