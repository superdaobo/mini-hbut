import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import Reader from 'qrcode-reader'
import { build, pages, validate } from '../scripts/build.mjs'
import { launch } from '../scripts/smoke.mjs'

const bundle = build()
const me = pages[2]
const future = () => Math.floor(Date.now() / 1000) + 300
const fresh = { state: 'unlinked' }
const scopes = ['schedule', 'grades']
const paired = { state: 'linked', student_mask: '1***2', scopes, link_id: 'relation' }
const waiting = () => ({ state: 'pending', pairing_id: 'request', mode: 'single', expires_at: future(), scopes })
const select = page => page.select({ detail: { value: ['schedule', 'other', 'grades'] } })
function start(page, mode = 'single') {
  select(page)
  return page.start({ currentTarget: { dataset: { mode } } })
}

async function open(t, replies, overrides = {}) {
  const calls = []
  let counter = 0
  let change
  const page = launch({
    login({ success }) { success({ code: 'one-use-' + (++counter) }) },
    onNetworkStatusChange(listener) { change = listener },
    offNetworkStatusChange(listener) { assert.equal(listener, change); change = null },
    request(options) {
      const { url, data, header, method, success } = options
      assert.equal(method, 'POST')
      assert.ok(url.startsWith('https://test.invalid/school/mp/v1/'))
      const path = url.split('/v1/')[1]
      if (path === 'login') {
        assert.deepEqual(Object.keys(header), [])
        assert.equal(data.code, 'one-use-' + counter)
        success({ statusCode: 200, data: {
          ok: true, access_token: 'session-' + counter, expires_at: future(),
          token_type: 'Bearer', audience: 'mini-hbut-wechat'
        } })
        return
      }
      assert.equal(header.Authorization, 'Bearer session-' + counter)
      calls.push([path, JSON.parse(JSON.stringify(data))])
      const result = replies.shift()
      assert.ok(result, 'unexpected ' + path)
      if (typeof result === 'function') return result(options)
      success({ statusCode: 200, data: { ok: true, ...result } })
    },
    ...overrides
  }, true)(me)
  t.after(() => {
    page.onUnload()
    assert.equal(change, null)
    assert.equal(replies.length, 0)
  })
  await settle()
  return { page, calls, reconnect: () => change({ isConnected: true }), logins: () => counter }
}

test('关闭态不调用登录、网络或旧缓存，不能把正式地址带入包', () => {
  let calls = 0
  const count = () => calls++
  const page = launch({ login: count, request: count, getStorageSync: count })(me)
  page.refresh()
  assert.equal(calls, 0)
  assert.match(page.data.info, /尚未配置/)
  assert.throws(() => validate(new Map(bundle).set('services/link.js', "const origin = 'https://test.invalid'")), /正式服务地址/)
})

test('数字码保留前导零，切回后只查状态，切换微信和旧凭据互相隔离', async t => {
  let clipboard
  const { page, calls, logins } = await open(t, [fresh, { ...waiting(), pairing_code: '001234' }, paired, fresh], {
    setClipboardData({ data }) { clipboard = data }
  })
  assert.equal(page.data.status.canStart, true)
  await start(page)
  page.copyCode()
  assert.equal(clipboard, '001234')
  assert.deepEqual(calls[1], ['pair/start', { mode: 'single', scopes }])
  assert.doesNotMatch(JSON.stringify(page.data), /session-|access_token|pairing_id/)
  page.onHide()
  assert.equal(page.data.digits, '')
  await page.onShow()
  assert.equal(page.data.status.account, paired.student_mask)
  assert.equal(page.data.status.canStart, undefined)
  page.onHide()
  await page.onShow()
  assert.equal(logins(), 3)
  assert.equal(page.data.status.account, undefined)
  assert.deepEqual(calls.map(call => call[0]), ['status', 'pair/start', 'status', 'status'])
})

test('真实打包的二维码画布可用独立解码器读回原串', async t => {
  const pairing_code = 'QR_abC0123-xYzaBCdefg12345'
  const { page } = await open(t, [fresh, { ...waiting(), mode: 'qr', pairing_code }])
  let pixels
  const canvas = {
    getContext() {
      pixels = new Uint8ClampedArray(canvas.width * canvas.height * 4).fill(255)
      return {
        fillRect(x, y, w, h) {
          if (this.fillStyle !== '#000') return
          for (let i = y; i < y + h; i++) {
            for (let j = x; j < x + w; j++) {
              const offset = (i * canvas.width + j) * 4
              pixels.fill(0, offset, offset + 3)
            }
          }
        }
      }
    }
  }
  page.createSelectorQuery = () => ({
    select() { return this }, fields() { return this }, exec(done) { done([{ node: canvas }]) }
  })
  await start(page, 'qr')
  assert.equal(page.data.qr, true)
  assert.equal(page.data.suffix, '2345')
  assert.ok(!JSON.stringify(page.data).includes(pairing_code))
  const reader = new Reader()
  const decoded = await new Promise((resolve, reject) => {
    reader.callback = (error, value) => error ? reject(error) : resolve(value.result)
    reader.decode({ width: canvas.width, height: canvas.height, data: pixels })
  })
  assert.equal(decoded, pairing_code)
})

test('发起遇弱网，恢复只查状态，丢码可取消，拒绝或超时不重发', async t => {
  const { page, calls, reconnect } = await open(t, [
    fresh, ({ fail }) => fail(), waiting(), { state: 'cancelled' },
    { state: 'denied' }, { state: 'expired' }, { ...waiting(), expires_at: 1 }
  ])
  await start(page)
  assert.match(page.data.info, /网络/)
  reconnect()
  await settle()
  assert.ok(page.data.status.pending)
  assert.equal(page.data.digits, '')
  await page.cancel()
  assert.deepEqual(calls[3], ['pair/cancel', { pairing_id: 'request' }])
  assert.match(page.data.status.title, /取消/)
  await page.refresh()
  assert.match(page.data.status.title, /拒绝/)
  await page.refresh()
  assert.match(page.data.status.title, /过期/)
  await page.refresh()
  assert.match(page.data.status.title, /到期/)
  assert.equal(calls.filter(([path]) => path === 'pair/start').length, 1)
})

test('网络先恢复、发起请求后报错时只补查一次，双击不重复提交', async t => {
  let fail
  const { page, calls, reconnect } = await open(t, [fresh, request => { fail = request.fail }, waiting()])
  const pending = start(page)
  await start(page)
  reconnect()
  fail()
  await pending
  assert.ok(page.data.status.pending)
  assert.deepEqual(calls.map(([path]) => path), ['status', 'pair/start', 'status'])
})

test('401 只重新登录查状态，暂停可管理，解绑需二次确认并清除会话', async t => {
  let confirm
  const { page, calls, logins } = await open(t, [
    fresh, ({ success }) => success({ statusCode: 401 }), { ...paired, state: 'paused' }, fresh, fresh
  ], { showModal({ success }) { confirm = success } })
  await start(page)
  assert.equal(logins(), 2)
  assert.ok(page.data.status.paused)
  page.unlink()
  confirm({ confirm: false })
  assert.equal(calls.length, 3)
  page.unlink()
  confirm({ confirm: true })
  await settle()
  assert.deepEqual(calls[3], ['unlink', { link_id: 'relation' }])
  assert.equal(page.session, null)
  assert.ok(page.data.status.canStart)
  await page.refresh()
  assert.equal(logins(), 3)
})

test('切后台后旧登录回调不兑换微信凭据', async t => {
  let finish
  let requests = 0
  const { page } = await open(t, [], {
    login({ success }) { finish = success },
    request() { requests++ }
  })
  page.onHide()
  finish({ code: 'old' })
  await settle()
  assert.equal(requests, 0)
  assert.equal(page.session, null)
})

for (const failure of ['401', '断网', '切后台']) {
  test('退出遇到' + failure + '时清除会话，只有主动检查才能重新登录', async t => {
    let finish
    const { page, calls, reconnect, logins } = await open(t, [
      paired, request => { finish = request }, fresh
    ])
    const leaving = page.logout()
    if (failure === '切后台') page.onHide()
    reconnect()
    if (failure === '401') finish.success({ statusCode: 401 })
    else finish.fail()
    await leaving
    assert.equal(page.session, null)
    assert.equal(page.data.status.linked, undefined)
    page.onHide()
    await page.onShow()
    reconnect()
    await settle()
    assert.equal(logins(), 1)
    assert.deepEqual(calls.map(([path]) => path), ['status', 'logout'])
    await page.refresh()
    assert.equal(logins(), 2)
  })
}

test('旧请求迟到不覆盖新微信，退出只结束本次会话', async t => {
  let finish
  const { page, calls, reconnect } = await open(t, [
    ({ success }) => { finish = success }, paired, { state: 'logged_out' }
  ])
  page.onHide()
  await page.onShow()
  finish({ statusCode: 200, data: { ok: true, ...fresh } })
  await settle()
  assert.ok(page.data.status.linked)
  await page.logout()
  reconnect()
  page.onHide()
  page.onShow()
  assert.equal(page.session, null)
  assert.deepEqual(calls.map(([path]) => path), ['status', 'status', 'logout'])
})

test('未授权、关闭态和非预期资料均不能继续', async t => {
  const { page } = await open(t, [
    { ok: false, reason: 'wechat_not_configured' }, { ...paired, scopes: ['unknown'] }, { ...paired, student_mask: '123456' }
  ])
  assert.match(page.data.info, /尚未配置/)
  await page.refresh()
  assert.equal(page.data.status.linked, undefined)
  await page.refresh()
  assert.ok(!JSON.stringify(page.data).includes('123456'))
  const denied = await open(t, [], { login({ fail }) { fail() } })
  assert.match(denied.page.data.info, /授权/)
})
