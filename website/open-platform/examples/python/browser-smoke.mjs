// 只用 Node 模拟同源导航和 Cookie。无浏览器、无平台网络请求。
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const sdk = process.argv[2] ? pathToFileURL(process.argv[2]).href : '@mini-hbut/campus-sdk/browser'
const { createMiniHbutClient } = await import(sdk)
const origin = 'http://127.0.0.1:4312'
let cookie = ''
let target

async function fetcher(path, options = {}) {
  const url = new URL(path, origin)
  assert.equal(url.origin, origin)
  const res = await fetch(url, { ...options, redirect: 'manual',
    headers: { ...options.headers, origin, cookie } })
  const value = res.headers.get('set-cookie')
  if (value) cookie = value.split(';')[0]
  return res
}

function page() {
  return createMiniHbutClient({ fetcher, navigate: url => { target = url } })
}

let client = page()
assert.equal((await client.init()).status, 'confirmation_required')
async function signIn() {
  await client.login({ scopes: ['display_profile'], returnTo: '/', autoRetry: false })
  const approval = await fetcher(target)
  assert.equal(approval.status, 303)
  const callback = await fetcher(approval.headers.get('location'))
  assert.equal(callback.headers.get('location'), '/')
  client.destroy()
  client = page()
  const result = await client.init()
  assert.equal(result.status, 'authenticated')
  assert.equal(result.session.profile.nickname, '合成用户')
  assert.equal(result.session.profile.bio, undefined)
}

await signIn()
await client.logout()
assert.equal((await client.init()).status, 'logged_out')
await signIn()
assert.equal((await fetcher('/demo/revoke', { method: 'POST' })).status, 200)
await assert.rejects(client.heartbeat(), { status: 401 })
assert.equal((await client.getSession()).authenticated, false)
client.destroy()
console.log('OK browser SDK / FastAPI')
