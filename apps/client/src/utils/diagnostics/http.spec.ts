import { describe, expect, it } from 'vitest'
import { describeFetch, isInternalIpcRequest, readHeaderValue } from './http'

describe('fetch 描述与内部 IPC 识别', () => {
  it('已知路由保持紧凑 data:{method} 固定标签，不泄露 query', () => {
    expect(describeFetch('https://mini.hbut.site/api/cloud-sync/upload?token=PRIVATE', 'post')).toEqual({
      module: 'cloud_sync', action: 'upload', label: '云同步上传', data: { method: 'POST' }
    })
  })

  it('未知普通 HTTP 路由保留脱敏后的 pathname/origin，剥离 query、fragment 与 userinfo', () => {
    const local = describeFetch('http://127.0.0.1:4399/fetch_ranking?token=SECRET&student_id=2510999999#frag', 'POST')
    expect(local.module).toBe('network.http')
    expect(local.action).toBe('fetch')
    expect(local.label).toBe('POST http://127.0.0.1:4399/fetch_ranking')
    expect(local.data).toEqual({ method: 'POST', url: 'http://127.0.0.1:4399/fetch_ranking' })

    const remote = describeFetch('https://user:pass@mini.hbut.site/api/identity/campus-probe?code=PRIVATE', 'GET')
    expect(remote.label).toBe('GET https://mini.hbut.site/api/identity/campus-probe')
    expect(remote.data.url).toBe('https://mini.hbut.site/api/identity/campus-probe')
    expect(JSON.stringify(remote)).not.toMatch(/SECRET|PRIVATE|pass|2510999999|\[url\]/)

    const relative = describeFetch('/api/identity/campus-probe?token=SECRET', 'GET')
    expect(relative.label).toBe('GET /api/identity/campus-probe')
  })

  it('路径中的学号与敏感段被脱敏；非 http(s) URL 回退为 [url]', () => {
    expect(describeFetch('https://example.test/student/2510999999/detail', 'GET').data.url).toBe('https://example.test/student/2510***/detail')
    expect(describeFetch('https://example.test/token/my-secret-token/x', 'GET').data.url).toBe('https://example.test/token/***/x')
    expect(describeFetch('ftp://example.test/a', 'GET').data.url).toBe('[url]')
  })

  it('识别 ipc:/tauri: 协议、ipc.localhost 主机与 Tauri 内部请求头', () => {
    expect(isInternalIpcRequest('ipc://localhost/fetch_ranking')).toBe(true)
    expect(isInternalIpcRequest('tauri://localhost/cmd')).toBe(true)
    expect(isInternalIpcRequest('http://ipc.localhost/cmd')).toBe(true)
    expect(isInternalIpcRequest('https://ipc.localhost:1234/cmd')).toBe(true)
    expect(isInternalIpcRequest('https://api.example.test/sync', { 'Tauri-Invoke-Key': 'abc' })).toBe(true)
    expect(isInternalIpcRequest('https://api.example.test/sync', new Headers({ 'tauri-callback': '1' }))).toBe(true)
    expect(isInternalIpcRequest('https://api.example.test/sync', [['TAURI-ERROR', '2']])).toBe(true)
    expect(isInternalIpcRequest('https://api.example.test/sync', { 'Content-Type': 'application/json' })).toBe(false)
    expect(isInternalIpcRequest('http://127.0.0.1:4399/fetch_ranking')).toBe(false)
  })

  it('readHeaderValue 兼容 Headers、数组与对象字面量并忽略大小写', () => {
    expect(readHeaderValue(new Headers({ 'X-Trace-Id': 'ABCDEF12ABCDEF12' }), 'x-trace-id')).toBe('ABCDEF12ABCDEF12')
    expect(readHeaderValue([['x-trace-id', 'a'.repeat(32)]], 'X-Trace-Id')).toBe('a'.repeat(32))
    expect(readHeaderValue({ 'X-TRACE-ID': 'b'.repeat(16) }, 'x-trace-id')).toBe('b'.repeat(16))
    expect(readHeaderValue(undefined, 'x-trace-id')).toBe('')
  })
})
