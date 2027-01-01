const { choices, describe, message, academicEnabled, isSignedOut } = require('./link')

const denied = message('insufficient_scope')
const unavailable = '此项暂不可用，请稍后重试。'
const missing = '尚无可确认的数据，可能还未同步。请在 Mini-HBUT App 刷新并同步。'
const day = 86400000
const text = value => typeof value === 'string' ? value.trim() : ''

// 关联标识只在内存中比较。两次检查之间撤权、换绑或页面失效时丢弃结果。
function grant(status, expectedId) {
  const state = describe(status)
  if (state.paused) throw 'paused'
  if (!state.linked) throw 'unlinked'
  if (expectedId && status.link_id !== expectedId) throw 'stale_link'
  const { state: name, link_id, scopes, student_mask } = status
  return { state: name, link_id, scopes, student_mask }
}

function checkAccess() {
  if (isSignedOut()) throw 'signed_out'
  if (!academicEnabled) throw 'academic_closed'
}

async function read(session, previous, requested, active) {
  checkAccess()
  const current = grant(await session('status'), previous && previous.link_id)
  if (!active()) throw 'stale'
  const items = requested.filter(key => current.scopes.includes(key) && (!previous || previous.scopes.includes(key)))
  if (!items.length) throw 'insufficient_scope'
  let response
  try {
    response = await session('academic/read', { items })
  } catch (reason) {
    if (reason !== 'insufficient_scope') throw reason
    // 403 可能来自远端暂停或解绑，查明状态后再提示。
  }
  if (!active()) throw 'stale'
  const latest = grant(await session('status'), current.link_id)
  if (!active()) throw 'stale'
  checkAccess()
  if (!response) throw 'insufficient_scope'
  if (!['ok', 'no_data', 'unavailable'].includes(response.status) ||
      !response.items || typeof response.items !== 'object' || Array.isArray(response.items)) throw 'invalid_response'
  return items.map(key => ({
    key, status: latest,
    label: choices.find(choice => choice.key === key).label,
    item: latest.scopes.includes(key) ? response.items[key] : undefined
  }))
}

function dateParts(value) {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value)
  if (!match) return null
  const [, year, month, date] = match.map(Number)
  const stamp = Date.UTC(year, month - 1, date)
  const parsed = new Date(stamp)
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() + 1 !== month || parsed.getUTCDate() !== date) return null
  return { year, month, date, stamp }
}

// 无时区时保留原文，不按手机时区估龄。整包写入时间不能代替分项时间。
function time(value) {
  const raw = text(value)
  const match = /^(\d{4}-\d\d-\d\d)(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/.exec(raw)
  if (!match || !dateParts(match[1])) return '时间未知'
  if (!match[2]) return raw + '（时区未知）'
  const age = Date.now() - Date.parse(raw.replace(' ', 'T'))
  if (!Number.isFinite(age)) return '时间未知'
  if (age < 0) return raw + '（请核对设备时间）'
  return raw + (age > 7 * day ? '（已超过 7 天，可能过旧）' : '')
}

function summary(key, item) {
  if (!item) return { info: denied }
  const { status, rows, refreshed_at, synced_at } = item
  const times = { refreshed: time(refreshed_at), synced: time(synced_at) }
  if (status === 'ok' && Array.isArray(rows)) return { ...times, info: rows.length ? '' : missing }
  if (status === 'no_data') return { ...times, info: missing }
  if (status === 'no_exams' && key === 'exams') return { ...times, info: '本期暂无考试。' }
  return { ...times, info: unavailable }
}

function positive(value) {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  if (!Number.isSafeInteger(n) || n < 1) throw 'invalid_response'
  return n
}

function course(row, index) {
  const weekday = positive(row.weekday)
  const start = positive(row.period)
  const end = start + positive(row.djs) - 1
  if (weekday > 7 || !Array.isArray(row.weeks) || !row.weeks.length) throw 'invalid_response'
  const weeks = [...new Set(row.weeks.map(positive))].sort((a, b) => a - b)
  return {
    name: text(row.course_name) || '课程名称未知', place: text(row.location) || '地点待确认',
    when: '周' + '一二三四五六日'[weekday - 1] + ' · 第 ' + (start === end ? start : start + '–' + end) + ' 节',
    index, weekday, start, weeks, detail: '第 ' + weeks.join('、') + ' 周'
  }
}

// A06 考试行没有学期。按主端 deriveSemesterByDate 的边界推算，并单列无法归期的考试。
function exam(row, index) {
  const date = text(row.exam_date)
  const parts = dateParts(date)
  let term = '学期未知'
  if (parts) {
    const { year, month, date } = parts
    const firstYear = month >= 9 ? year : year - 1
    const second = month < 9 && (month >= 3 || (month === 2 && date >= 15))
    term = firstYear + '-' + (firstYear + 1) + (second ? '-2' : '-1')
  }
  return {
    name: text(row.course_name) || '课程名称未知', place: text(row.location) || '地点待确认',
    date: date || '日期未知', clock: text(row.exam_time) || '时间未知', term,
    index, stamp: parts ? parts.stamp : 0
  }
}

function project(key, item) {
  const state = summary(key, item)
  if (state.info) return state
  if (key === 'schedule') {
    const rows = item.rows.map(course).sort((a, b) => a.weekday - b.weekday || a.start - b.start)
    const last = rows.reduce((n, row) => Math.max(n, row.weeks[row.weeks.length - 1]), 0)
    const start = dateParts(text(item.start_date))
    const now = new Date()
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
    const current = start ? Math.floor((today - start.stamp) / (7 * day)) + 1 : 0
    const week = current >= 1 && current <= last ? current : 1
    return { ...state, rows, week, last, semester: text(item.semester), startDate: start ? item.start_date : '' }
  }
  if (key === 'exams') {
    const rows = item.rows.map(exam).sort((a, b) => a.stamp - b.stamp || a.clock.localeCompare(b.clock))
    const terms = [...new Set(rows.map(row => row.term))].reverse()
    return { ...state, rows, terms, term: terms[0] }
  }
  if (key !== 'grades') throw 'unsupported'
  const rows = item.rows.map((row, index) => ({
    index,
    name: text(row.course_name) || '课程名称未知', term: text(row.term) || '学期未知',
    score: text(row.score) || '分数未知'
  }))
  return { ...state, rows }
}

module.exports = { grant, checkAccess, read, summary, project }
