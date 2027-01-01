import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { build, pages, validate } from '../scripts/build.mjs'
import { launch } from '../scripts/smoke.mjs'

const bundle = build()
const [home, list, me, detail, schedule, exams, grades] = pages
const linked = { state: 'linked', link_id: 'first', student_mask: '1***2', scopes: ['schedule', 'exams', 'grades'] }
const lessons = {
  status: 'ok', semester: '2026-2027-1', start_date: '2020-09-07',
  refreshed_at: '2020-10-01T12:30:00+08:00', synced_at: null,
  rows: [
    { course_name: '合成甲', weekday: 3, period: 2, djs: 2, weeks: [1, 3], location: '甲楼', secret: 'omit' },
    { course_name: '合成乙', weekday: 1, period: 1, djs: 1, weeks: [1], location: '乙楼' }
  ]
}
const marks = { status: 'ok', rows: [{ course_name: '合成丙', term: '2026-2027-1', score: '0', rank: 'omit' }] }
const click = dataset => ({ currentTarget: { dataset } })
const change = value => ({ detail: { value } })
const reply = (request, data, statusCode = 200) => request.success({ statusCode, data: { ok: statusCode === 200, ...data } })

function setup(t, enabled = true) {
  const api = {
    status: linked, calls: [], storage: [], listeners: new Set(),
    items: { schedule: lessons, grades: marks, exams: { status: 'no_exams', rows: [] } },
    reads: [], pages: []
  }
  const open = launch({
    login({ success }) { success({ code: 'synthetic' }) },
    onNetworkStatusChange(fn) { api.listeners.add(fn) },
    offNetworkStatusChange(fn) { api.listeners.delete(fn) },
    showModal({ success }) { success({ confirm: true }) },
    setStorageSync(...args) { api.storage.push(args) },
    request(req) {
      const path = req.url.split('/v1/')[1]
      api.calls.push({ path, method: req.method, timeout: req.timeout, auth: req.header.Authorization })
      if (path === 'login') return reply(req, {
        audience: 'mini-hbut-wechat', token_type: 'Bearer', access_token: 'synthetic',
        expires_at: Math.floor(Date.now() / 1000) + 300
      })
      if (path === 'status') return reply(req, api.status)
      if (path === 'logout') return reply(req, { state: 'logged_out' })
      if (path === 'unlink') return reply(req, api.status = { state: 'unlinked' })
      if (path === 'academic/read') {
        api.reads.push(JSON.parse(JSON.stringify(req.data)))
        if (api.respond) return api.respond(req)
        return reply(req, { status: 'ok', cloud_written_at: '2025-01-01 12:00:00', items: api.items })
      }
      req.fail()
    }
  }, true, enabled)
  api.open = async route => {
    const page = open(route, { enabled: true, items: ['grades'], link_id: 'ignored', exam_term: '2001-2002-2' })
    api.pages.push(page)
    await settle()
    return page
  }
  api.network = isConnected => api.listeners.forEach(fn => fn({ isConnected }))
  t.after(() => {
    api.pages.forEach(page => page.onUnload())
    assert.equal(api.listeners.size, 0)
    assert.deepEqual(api.storage, [])
    for (const call of api.calls) {
      assert.equal(call.method, 'POST')
      assert.equal(call.timeout, 10000)
      if (call.path !== 'login') assert.equal(call.auth, 'Bearer synthetic')
    }
  })
  return api
}

test('配对与教务读取独立关闭，路由参数无权开启，公开包无个人请求', async t => {
  const api = setup(t, false)
  for (const route of [schedule, exams, grades]) {
    const page = await api.open(route)
    assert.match(page.data.info, /尚未开放/)
    assert.equal(page.data.rows.length, 0)
  }
  assert.equal(api.calls.length, 0)
  const link = 'services/link.js'
  assert.throws(() => validate(new Map(bundle).set(link,
    bundle.get(link).replace('academicEnabled = false', 'academicEnabled = true'))), /必须关闭/)
  const open = launch({ login() { api.calls.push('unexpected') } })
  for (const route of [schedule, exams, grades]) assert.match(open(route).data.info, /尚未配置/)
  assert.equal(api.calls.length, 0)
})

test('课表切周、空周和展开详情，过滤越权字段，分项时间不借整包时间', async t => {
  const api = setup(t)
  const page = await api.open(schedule)
  assert.deepEqual(api.reads, [{ items: ['schedule'] }])
  assert.match(page.data.refreshed, /过旧/)
  assert.equal(page.data.synced, '时间未知')
  assert.doesNotMatch(JSON.stringify(page.data), /omit|合成丙|2025-01-01|synthetic|first/)
  assert.equal(page.data.rows[0].name, '合成乙')
  assert.match(page.data.rows[1].when, /周三 · 第 2–3 节/)
  page.detail(click({ index: 1 }))
  assert.equal(page.data.expanded, 1)
  assert.equal(page.data.rows[1].detail, '第 1、3 周')
  page.changeWeek(click({ step: -1 }))
  assert.equal(page.data.week, 1)
  page.changeWeek(click({ step: 1 }))
  assert.equal(page.data.rows.length, 0)
  assert.equal(page.data.expanded, -1)
  page.changeWeek(click({ step: 1 }))
  page.changeWeek(click({ step: 1 }))
  assert.equal(page.data.week, 3)
  assert.equal(page.data.rows.length, 1)
  assert.equal(api.reads.length, 1)
})

test('考试按主端日期分界筛选，非法日期单列，无时区不估龄', async t => {
  const api = setup(t)
  api.items.exams = {
    status: 'ok', refreshed_at: '2020-01-01 00:00:00', synced_at: '2026-02-30T00:00:00Z',
    rows: ['2026-02-14', '2026-02-15', '2026-08-31', '2026-09-01', '2026-02-30']
      .map(exam_date => ({ exam_date, course_name: '考试甲', location: '甲楼', exam_time: '09:00', score: 'omit' }))
  }
  const page = await api.open(exams)
  assert.deepEqual(Array.from(page.data.terms), ['2026-2027-1', '2025-2026-2', '2025-2026-1', '学期未知'])
  assert.match(page.data.refreshed, /时区未知/)
  assert.equal(page.data.synced, '时间未知')
  page.selectTerm(change('1'))
  assert.deepEqual(Array.from(page.data.rows, row => row.date), ['2026-02-15', '2026-08-31'])
  page.selectTerm(change('3'))
  assert.equal(page.data.rows[0].date, '2026-02-30')
  assert.doesNotMatch(JSON.stringify(page.data), /omit/)
})

const summer = '2025-2026-3'
const spring = '2025-2026-2'
function examResponse(req, status, available_terms, rows = []) {
  reply(req, {
    status: status === 'ok' ? 'ok' : 'no_data', available_terms,
    items: { exams: { status, rows, refreshed_at: '2026-08-01T00:00:00Z' } }
  })
}

test('本期空仍能选历史，按需请求第三学期，刷新替换选项并区分指定学期空与未知', async t => {
  const api = setup(t)
  api.respond = req => examResponse(req, 'no_exams', [summer, spring, summer, null, '2025-2026-4', 'bad'])
  const page = await api.open(exams)
  assert.deepEqual(api.reads, [{ items: ['exams'] }])
  assert.match(page.data.info, /本期暂无考试/)
  assert.deepEqual(Array.from(page.data.terms), ['当前学期', summer, spring])
  await page.selectTerm(change(99))
  assert.equal(api.reads.length, 1)
  api.respond = req => examResponse(req, 'ok', [spring, summer], [
    { course_name: '跨期补考', term: summer, exam_date: '2026-09-10' },
    { course_name: '无学期', exam_date: '2026-09-11' }
  ])
  await page.selectTerm(change('1'))
  assert.equal(page.data.termIndex, 2)
  assert.equal(page.data.rows[0].term, summer)
  assert.equal(page.data.rows[0].inferred, false)
  assert.equal(page.data.rows[1].term, '2026-2027-1')
  assert.equal(page.data.rows[1].inferred, true)
  api.respond = req => examResponse(req, 'no_exams_in_term', [summer])
  await page.refresh()
  assert.deepEqual(api.reads.slice(1), Array(2).fill({ items: ['exams'], exam_term: summer }))
  assert.match(page.data.info, /所选学期暂无考试/)
  assert.equal(page.data.rows.length, 0)
  assert.deepEqual(Array.from(page.data.terms), ['当前学期', summer])
  api.respond = req => examResponse(req, 'no_data')
  await page.refresh()
  assert.match(page.data.info, /未同步/)
  assert.equal(page.data.terms.length, 0)
  assert.equal(page.data.showCurrent, true)
  await page.currentExams()
  assert.deepEqual(api.reads.at(-1), { items: ['exams'] })
  assert.equal(page.data.examTerm, '')
  assert.equal(page.data.term, '')
})

test('历史查询可中途返回当前学期，迟到响应不能覆盖新学期或选项', async t => {
  const api = setup(t)
  api.respond = req => examResponse(req, 'ok', [summer], [{ course_name: '本期记录', term: '2026-2027-1' }])
  const page = await api.open(exams)
  let delayed
  api.respond = req => { delayed = req }
  const pending = page.selectTerm(change(1))
  await settle()
  assert.equal(page.data.rows.length, 0)
  assert.equal(page.data.terms.length, 0)
  assert.equal(page.data.refreshed, '')
  assert.equal(page.data.showCurrent, true)
  api.respond = req => examResponse(req, 'no_data', [spring])
  await page.currentExams()
  api.respond = req => examResponse(req, 'ok', [spring], [{ course_name: '新学期记录', term: spring }])
  await page.selectTerm(change(1))
  examResponse(delayed, 'ok', [summer], [{ course_name: '旧学期记录', term: summer }])
  await pending
  assert.equal(page.data.term, spring)
  assert.equal(page.data.rows[0].name, '新学期记录')
  assert.deepEqual(Array.from(page.data.terms), ['当前学期', spring])
  await page.selectTerm(change('0'))
  assert.deepEqual(api.reads.at(-1), { items: ['exams'] })
})

test('历史考试请求中撤权、换绑、缺项、断网和切账号后均无残留', async t => {
  const api = setup(t)
  const init = req => examResponse(req, 'no_exams', [summer])
  api.respond = init
  const page = await api.open(exams)
  const cleared = () => {
    assert.equal(page.data.terms.length, 0)
    assert.equal(page.data.rows.length, 0)
    assert.equal(page.data.term, '')
    assert.equal(page.data.examTerm, '')
    assert.equal(page.data.refreshed, '')
    assert.equal(page.data.showCurrent, false)
  }
  for (const reason of ['scope', 'account', 'missing', 'offline', 'switch']) {
    let delayed
    api.respond = req => { delayed = req }
    const pending = page.selectTerm(change(1))
    await settle()
    if (reason === 'scope') api.status = { ...linked, scopes: ['schedule'] }
    if (reason === 'account') api.status = { ...linked, link_id: 'second' }
    if (reason === 'offline') api.network(false)
    if (reason === 'switch') {
      page.onHide()
      api.status = { ...linked, link_id: 'new', scopes: ['grades'] }
      await page.onShow()
    }
    if (reason === 'missing') reply(delayed, { status: 'ok', available_terms: [summer], items: {} })
    else examResponse(delayed, 'ok', [summer], [{ course_name: '旧记录', term: summer }])
    await pending
    cleared()
    api.status = linked
    api.respond = init
    await page.refresh()
    assert.deepEqual(api.reads.at(-1), { items: ['exams'] })
  }
})

test('旧列表优先按明确学期本地分组，不发送推算学期', async t => {
  const api = setup(t)
  api.items.exams = { status: 'ok', rows: [
    { course_name: '期末', term: spring, exam_date: '2026-09-10' },
    { course_name: '暑期', term: summer, exam_date: '2026-09-11' }
  ] }
  const page = await api.open(exams)
  assert.deepEqual(Array.from(page.data.terms), [summer, spring])
  await page.selectTerm(change(1))
  assert.equal(page.data.rows[0].name, '期末')
  assert.deepEqual(api.reads, [{ items: ['exams'] }])
})

test('明确空考试、未同步、不可用、缺项及 401/503 整批替换', async t => {
  const api = setup(t)
  const page = await api.open(exams)
  assert.match(page.data.info, /本期暂无考试/)
  for (const [status, expected] of [['no_data', /未同步/], ['unavailable', /暂不可用/], ['ok', /未同步/]]) {
    api.items.exams = { status, rows: [] }
    await page.refresh()
    assert.match(page.data.info, expected)
  }
  api.items = {}
  await page.refresh()
  assert.match(page.data.info, /未授权/)
  assert.equal(page.data.refreshed, '')
  for (const [code, expected] of [[503, /暂不可用/], [401, /身份核验/]]) {
    api.respond = req => reply(req, {}, code)
    await page.refresh()
    assert.match(page.data.info, expected)
    assert.equal(page.session, null)
  }
})

test('成绩保留文本原值，兼容数值零分与小数，空值不转为零', async t => {
  const api = setup(t)
  api.items.grades = {
    status: 'ok', rows: [0, 92.5, '0', '92.50', '通过', null, false, NaN].map(score => ({ score }))
  }
  const page = await api.open(grades)
  await page.chooseGrades(change(true))
  assert.deepEqual(Array.from(page.data.rows, row => row.score),
    ['0', '92.5', '0', '92.50', '通过', '分数未知', '分数未知', '分数未知'])
})

test('整包无分项时教务页和我的按顶层状态提示，部分缺项仍按未授权处理', async t => {
  const api = setup(t)
  const page = await api.open(schedule)
  const profile = await api.open(me)
  for (const [status, expected] of [['no_data', /未同步/], ['unavailable', /暂不可用/]]) {
    api.respond = req => reply(req, { status, items: {} })
    await page.refresh()
    assert.match(page.data.info, expected)
    assert.equal(page.data.rows.length, 0)
    await profile.checkSync()
    assert.equal(profile.data.sync.length, 2)
    for (const item of profile.data.sync) assert.match(item.info, expected)
  }
  api.respond = req => reply(req, { status: 'no_data', items: { exams: api.items.exams } })
  await profile.checkSync()
  assert.match(profile.data.sync[0].info, /未授权/)
  assert.match(profile.data.sync[1].info, /本期暂无考试/)
})

test('复核发现撤权时优先清空考试和学期，顶层无数据不能覆盖授权结果', async t => {
  const api = setup(t)
  api.respond = req => examResponse(req, 'no_exams', [summer])
  const page = await api.open(exams)
  const profile = await api.open(me)
  api.respond = req => {
    api.status = { ...linked, scopes: ['schedule'] }
    reply(req, { status: 'no_data', items: {}, available_terms: [summer] })
  }
  await page.selectTerm(change(1))
  assert.match(page.data.info, /未授权/)
  assert.equal(page.data.terms.length, 0)
  assert.equal(page.data.examTerm, '')
  assert.equal(page.data.refreshed, '')
  api.status = linked
  await profile.checkSync()
  assert.match(profile.data.sync[0].info, /未同步/)
  assert.match(profile.data.sync[1].info, /未授权/)
  assert.equal(profile.data.sync[1].refreshed, undefined)
})

test('配对未授权不可读，获准后开关仍默认关，零分保留，关闭和切后台清空', async t => {
  const api = setup(t)
  api.status = { ...linked, scopes: ['exams'] }
  const page = await api.open(grades)
  await page.chooseGrades(change(true))
  assert.match(page.data.info, /未授权/)
  api.status = linked
  await page.refresh()
  assert.equal(page.data.enabled, false)
  assert.equal(api.reads.length, 0)
  await page.chooseGrades(change(true))
  assert.equal(page.data.rows[0].score, '0')
  assert.doesNotMatch(JSON.stringify(page.data), /omit|合成甲/)
  await page.chooseGrades(change(false))
  assert.equal(page.rows, null)
  assert.equal(page.data.rows.length, 0)
  assert.deepEqual(api.reads, [{ items: ['grades'] }])
  await page.chooseGrades(change(true))
  page.onHide()
  assert.equal(page.data.rows.length, 0)
  await page.onShow()
  assert.equal(page.data.enabled, false)
  assert.equal(api.reads.length, 2)
})

test('授权后换绑不能沿用成绩同意，途中关开关后迟到结果不可见', async t => {
  const api = setup(t)
  const page = await api.open(grades)
  api.status = { ...linked, link_id: 'second' }
  await page.chooseGrades(change(true))
  assert.match(page.data.info, /状态已变化/)
  assert.equal(api.reads.length, 0)
  await page.refresh()
  let pending
  api.respond = req => { pending = req }
  const load = page.chooseGrades(change(true))
  await settle()
  await page.chooseGrades(change(false))
  reply(pending, { status: 'ok', items: api.items })
  await load
  assert.equal(page.data.rows.length, 0)
  assert.equal(page.data.enabled, false)
})

test('请求途中暂停、解绑、撤权、换绑与 403 复查均不显示旧数据', async t => {
  const api = setup(t)
  const page = await api.open(schedule)
  for (const [status, expected, code] of [
    [{ ...linked, state: 'paused' }, /暂停/],
    [{ state: 'unlinked' }, /关联/],
    [{ ...linked, scopes: ['grades'] }, /未授权/],
    [{ ...linked, link_id: 'second' }, /变化/],
    [{ ...linked, state: 'paused' }, /暂停/, 403],
    [linked, /未授权/, 403]
  ]) {
    api.status = linked
    api.respond = req => {
      api.status = status
      reply(req, { status: 'ok', items: api.items }, code)
    }
    await page.refresh()
    assert.equal(page.rows, null)
    assert.match(page.data.info, expected)
    assert.doesNotMatch(JSON.stringify(page.data), /合成甲|2020/)
  }
})

test('长时间停留只复核权限，远端暂停清除成绩，不自动再查', async t => {
  let tick
  const native = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) => {
    if (delay !== 60000) return native(callback, delay, ...args)
    tick = callback
  })
  const api = setup(t)
  const page = await api.open(grades)
  await page.chooseGrades(change(true))
  assert.equal(page.data.rows.length, 1)
  await tick()
  assert.equal(page.data.rows.length, 1)
  api.status = { ...linked, state: 'paused' }
  await tick()
  assert.match(page.data.info, /暂停/)
  assert.equal(page.rows, null)
  assert.equal(page.data.enabled, false)
  assert.equal(api.reads.length, 1)
})

test('断网立即清屏，恢复核验，超时不回退，跨账号乱序响应不覆盖', async t => {
  const api = setup(t)
  const page = await api.open(schedule)
  api.network(false)
  assert.match(page.data.info, /离线/)
  assert.equal(page.data.rows.length, 0)
  api.network(true)
  await settle()
  assert.equal(page.data.rows.length, 2)
  api.respond = req => req.fail()
  await page.refresh()
  assert.match(page.data.info, /网络/)
  assert.equal(page.rows, null)
  let pending
  api.respond = req => { pending = req }
  const load = page.refresh()
  await settle()
  page.onHide()
  api.status = { ...linked, link_id: 'second' }
  api.respond = req => reply(req, { status: 'no_data', items: { schedule: { status: 'no_data', rows: [] } } })
  await page.onShow()
  reply(pending, { status: 'ok', items: api.items })
  await load
  assert.match(page.data.info, /未同步/)
  assert.equal(page.data.rows.length, 0)
})

test('个人页只取获准非成绩项的状态，部分拒绝清除时间，退出阻止自动重登，解绑不可读', async t => {
  const api = setup(t)
  const profile = await api.open(me)
  await profile.checkSync()
  assert.deepEqual(api.reads, [{ items: ['schedule', 'exams'] }])
  assert.match(profile.data.sync[0].refreshed, /过旧/)
  assert.doesNotMatch(JSON.stringify(profile.data), /合成|score/)
  api.items = { exams: api.items.exams }
  await profile.checkSync()
  assert.match(profile.data.sync[0].info, /未授权/)
  assert.equal(profile.data.sync[0].refreshed, undefined)
  await profile.logout()
  profile.onHide()
  const count = api.calls.length
  const page = await api.open(schedule)
  assert.match(page.data.info, /已退出/)
  assert.equal(api.calls.length, count)
  page.onHide()
  profile.onShow()
  await profile.refresh()
  profile.unlink()
  await settle()
  profile.onHide()
  await page.onShow()
  assert.match(page.data.info, /未完成关联/)
  assert.equal(api.reads.length, 2)
})

test('公共通知仅存有效版本号，重启仍在，异常存储不阻断阅读', () => {
  const saved = new Map()
  const wx = {
    getStorageSync: key => saved.get(key),
    setStorageSync: (key, value) => saved.set(key, Array.from(value))
  }
  const open = launch(wx)
  const key = open(home).data.featured.key
  const archive = open(list)
  open(detail, { key: 'unknown' })
  assert.equal(saved.size, 0)
  open(detail, { key })
  archive.onShow()
  assert.equal(archive.data.read[0], true)
  assert.deepEqual(Array.from(saved.values()), [[key]])
  assert.equal(launch(wx)(list).data.read[0], true)
  const failed = launch({ setStorageSync() { throw Error() }, getStorageSync() { throw Error() } })
  failed(detail, { key })
  assert.equal(failed(list).data.read[0], true)
})
