import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPlayground } from '../playground/server.js'
import { fixtureIssuer, bindApp, web } from './fixtures.js'

test('容器回调直出 200 HTML 并写 Cookie（不 303），前端可用 replaceState 清理 code 后读到已登录会话', async t => {
  const f = await fixtureIssuer(t)
  const gamesDist = await mkdtemp(join(tmpdir(), 'pg-cb-'))
  await mkdir(join(gamesDist, 'hbut_stack'), { recursive: true })
  await writeFile(join(gamesDist, 'hbut_stack', 'index.html'), '<!doctype html><title>fixture</title>')
  const origin = await bindApp(t, f, {}, c => createPlayground({
    ...c, upstreamOrigin: f.issuer, gamesDist, enabledGames: ['hbut_stack']
  }))

  const jar = new Map()
  // 发起容器登录
  const loginRes = await web(origin, jar, '/auth/login?container=miniapp', { method: 'POST', headers: { origin } })
  assert.equal(loginRes.status, 200)
  const { authorization_url } = await loginRes.json()

  // 同一事务的自动重试（reuse=1）应复用同一个 authorization_url（不顶掉 tx cookie）
  const retryRes = await web(origin, jar, '/auth/login?container=miniapp&reuse=1', { method: 'POST', headers: { origin } })
  const retryBody = await retryRes.json()
  assert.equal(retryBody.authorization_url, authorization_url)

  // 批准回调：BFF 直接返回 200 HTML（而非 303），并携带 session Set-Cookie
  const cbPath = f.approve(authorization_url)
  const cbRes = await web(origin, jar, cbPath)
  assert.equal(cbRes.status, 200, '容器回调应直接 200 返回 HTML，避免 WKWebView 303 取消卡死')
  assert.equal(cbRes.headers.get('location'), null, '不应发出 303 location 重定向')
  const html = await cbRes.text()
  assert.ok(html.includes('id="lobby"'), '容器回调 200 返回内容必须是海报大厅首页 HTML')
  assert.ok(cbRes.headers.getSetCookie().some(c => c.includes('HttpOnly')))

  // 浏览器侧 history.replaceState 清理 code 后，携带 cookie 查询会话必须已登录
  const sess = await (await web(origin, jar, '/auth/session')).json()
  assert.equal(sess.authenticated, true)

  // 防重放红线：拿全新无会话 jar 重放同一个一次性 code 回调，仍须拒绝
  const emptyJar = new Map()
  const replay = await web(origin, emptyJar, cbPath)
  assert.equal(replay.headers.get('location'), '/?auth=failed')
})
