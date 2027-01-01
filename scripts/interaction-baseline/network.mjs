import { realpath, stat } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { classify, delays, fixture } from './fixtures.mjs'

export async function localFile(root, pathname) {
  if (!/^\/[\w./@+-]+$/.test(pathname) || pathname.includes('..')) return
  const path = await realpath(resolve(root, pathname.slice(1))).catch(() => '')
  if (!path.startsWith(root + sep)) return
  const info = await stat(path)
  if (info.isFile()) return { path, size: info.size }
}

export function totals(requests) {
  const out = { api: 0, bytes: 0, assets: 0, assetBytes: 0, blocked: 0,
    failed: 0, retries: 0, pending: 0, missing: 0, calls: [] }
  for (const r of requests) {
    if (r.key === 'blocked') { out.blocked++; continue }
    if (r.key === 'asset') {
      out.assets++
      out.assetBytes += r.bytes
      if (r.status === 404) out.missing++
      continue
    }
    out.api++
    out.bytes += r.bytes
    if (r.status === undefined) out.pending++
    else if (r.status !== 200) out.failed++
    // 仅统计同一操作已失败后的再次尝试，正常并发双发与会话探测不算重试。
    if (r.retry) out.retries++
    out.calls.push([r.key, r.start, r.duration ?? null, r.status ?? null])
  }
  return out
}

export async function isolate(context, scene, mode, useCurrentTree = false) {
  const entry = scene === 'entry'
  const subtree = entry ? 'website/open-platform/playground/public/' : 'apps/client/dist/'
  const root = await realpath(useCurrentTree
    ? resolve(process.cwd(), subtree) : fileURLToPath(new URL('../../' + subtree, import.meta.url)))
  let confirmed = false
  let requests = []
  let start = performance.now()
  const block = () => requests.push({ key: 'blocked' })
  await context.routeWebSocket('**/*', socket => { block(); return socket.close() })
  // 没有透传分支。未知接口返回合成 404，其他源（包括本机其他端口）一律中止。
  await context.route('**/*', async route => {
    const url = new URL(route.request().url())
    const key = classify(url)
    if (key === 'blocked') { block(); return route.abort('blockedbyclient') }
    const now = performance.now()
    const r = { key, start: Math.round(now - start), bytes: 0 }
    const previous = requests.findLast(item => item.key === key)
    r.retry = key !== 'other' && previous?.status !== undefined && previous.status !== 200
    requests.push(r)
    if (key === 'asset') {
      // 仅诊断组模拟可选资源缺失，走大厅自身的 CSS 回退路径。
      if (mode === 'fallback' && url.pathname === '/glass/glass-kit.js') {
        r.status = 404
        return route.fulfill({ status: 404, body: '' })
      }
      // 仅验证大厅能打开游戏面板，不加载游戏本身。
      if (route.request().resourceType() === 'document' && route.request().frame().parentFrame()) {
        return route.fulfill({ contentType: 'text/html', body: '' })
      }
      if (!entry && url.pathname === '/remote_config.json') {
        const body = JSON.stringify({ announcements: { ticker: [], pinned: [], list: [], confirm: [] } })
        r.bytes = Buffer.byteLength(body)
        return route.fulfill({ contentType: 'application/json', body })
      }
      if (entry && url.pathname === '/confirm') {
        const result = mode === 'denied' ? 'denied' : 'ok'
        const body = `<!doctype html><button onclick="location.replace('/?container=miniapp&auth=${result}')">确认模拟选择</button>`
        r.bytes = Buffer.byteLength(body)
        return route.fulfill({ contentType: 'text/html', body })
      }
      if (entry && url.pathname === '/' && url.searchParams.has('auth')) confirmed = true
      const file = await localFile(root, url.pathname === '/'
        ? (entry ? '/arcade/index.html' : '/index.html') : url.pathname)
      if (!file) {
        r.status = 404
        return route.fulfill({ status: 404, body: '' })
      }
      r.bytes = file.size
      return route.fulfill({ path: file.path })
    }
    const { status, json } = fixture(key, mode, confirmed)
    const { network, service, school } = delays(mode, key)
    await wait(status ? network + service + school : 0)
    r.duration = Math.round(performance.now() - now)
    r.status = status
    if (!status) return route.abort('internetdisconnected')
    const body = JSON.stringify(json)
    r.bytes = Buffer.byteLength(body)
    return route.fulfill({ status, contentType: 'application/json', body })
  })
  return {
    begin() { start = performance.now(); requests = [] },
    read() { return totals(requests) }
  }
}
