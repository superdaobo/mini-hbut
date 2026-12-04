import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const html = readFileSync(new URL('../resource-share-form/index.html', import.meta.url), 'utf8')
const scriptMatch = html.match(/<script>([\s\S]+?)<\/script>/i)
assert.ok(scriptMatch, '资源分享表单缺少内联脚本')
const script = scriptMatch[1]

function createForm(fetchResult) {
  const ids = ['share-form', 'form_started_at', 'captcha_challenge', 'captcha_answer',
    'captcha_refresh', 'form-error', 'submit_btn']
  const elements = Object.fromEntries(ids.map((id) => [id, {
    value: '',
    classList: { add() {}, remove() {} },
    addEventListener(event, callback) { this[`${event}Listener`] = callback },
    focus() {}
  }]))
  const form = elements['share-form']
  Object.assign(form, {
    action: html.match(/id="share-form"[\s\S]+?action="([^"]+)"/)[1],
    title: { value: '资源 A' },
    contact: { value: '测试' },
    qq: { value: '123456' },
    drive_link: { value: 'https://example.invalid/file' },
    elements: { namedItem: () => ({ value: '' }) },
    submit() { assert.fail('提交时不应走第二条路径') }
  })
  const requests = []
  const navigation = []
  const storage = new Map()
  let now = 10_000
  runInNewContext(script, {
    document: { getElementById: (id) => elements[id] },
    window: {
      setTimeout() {},
      clearTimeout() {},
      location: { replace: (url) => navigation.push(url) }
    },
    localStorage: {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value)
    },
    Date: { now: () => now },
    Math, URL, URLSearchParams, AbortController, crypto,
    FormData: class extends Map { constructor() { super() } },
    fetch(url, options) {
      requests.push({ url, body: new URLSearchParams(options.body) })
      return fetchResult(requests.length)
    }
  })
  now += 1000
  const [left, op, right] = elements.captcha_challenge.textContent.split(' ')
  elements.captcha_answer.value = String(op === '+' ? Number(left) + Number(right) : Number(left) - Number(right))
  return { submit: () => form.submitListener({ preventDefault() {} }), form, elements, requests, navigation }
}

test('提交响应丢失时保留内容，不自动补发，手动重试沿用编号', async () => {
  let rejectResponse
  const { submit, form, elements, requests, navigation } = createForm((attempt) =>
    attempt === 1 ? new Promise((_, reject) => { rejectResponse = reject }) : Promise.resolve({ ok: true }))
  const first = submit()
  await submit()
  assert.equal(requests.length, 1)
  rejectResponse(new Error('response lost'))
  await first
  assert.deepEqual(navigation, [])
  assert.equal(form.title.value, '资源 A')
  assert.equal(elements.submit_btn.disabled, false)
  assert.match(elements['form-error'].textContent, /未收到提交确认/)
  await submit()
  assert.deepEqual(requests.map(({ url }) => url), ['/', '/'])
  const id = requests[0].body.get('submission_id')
  assert.match(id, /^[a-f0-9]{32}$/)
  assert.equal(requests[1].body.get('submission_id'), id)
  assert.deepEqual(navigation, ['/success.html'])
})

test('HTTP 错误时留在表单，新内容提交分配新编号', async () => {
  const { submit, form, requests, navigation } = createForm(async () => ({ ok: false, status: 500 }))
  await submit()
  form.title.value = '资源 B'
  await submit()
  assert.notEqual(requests[0].body.get('submission_id'), requests[1].body.get('submission_id'))
  assert.deepEqual(navigation, [])
})
