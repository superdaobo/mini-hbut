import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearDebugLogs, getDebugLogs } from '../debug_logger'
import { classifyFailure, observeNativeCall, startCommand } from './commands'

describe('命令诊断观察器', () => {
  beforeEach(() => clearDebugLogs())
  afterEach(() => {
    clearDebugLogs()
    vi.restoreAllMocks()
  })

  it('离线回退保留合规的顶层 error_code、脱敏 failure_reason、cache_source 与 warn 级别', async () => {
    const result = {
      success: true,
      offline: true,
      cache_source: 'cache',
      sync_time: '2026-12-26 20:00:00',
      error: '排名会话失效: 登录页\nat stackLine (app.js:1:1)',
      error_code: 'AUTH_REQUIRED'
    }
    const returned = await observeNativeCall('fetch_ranking', { semester: '2026-2027-1' }, async () => result)
    expect(returned).toBe(result)

    const logs = getDebugLogs()
    expect(logs.map(l => l.phase)).toEqual(['start', 'fallback'])
    expect(logs[0].data).toMatchObject({ semester: '2026-2027-1', command: 'fetch_ranking' })
    const fallback = logs[1]
    expect(fallback).toMatchObject({
      phase: 'fallback',
      level: 'warn',
      error_code: 'AUTH_REQUIRED',
      data: {
        semester: '2026-2027-1',
        command: 'fetch_ranking',
        cache_source: 'cache',
        failure_reason: '排名会话失效: 登录页',
        sync_time: '2026-12-26 20:00:00'
      }
    })
    expect(JSON.stringify(fallback)).not.toContain('stackLine')
  })

  it('离线回退无 error_code 时按错误文本分类，完全无错误文本时使用 OFFLINE_FALLBACK', async () => {
    await observeNativeCall('fetch_ranking', {}, async () => ({ offline: true, error: '网络请求失败' }))
    await observeNativeCall('fetch_ranking', {}, async () => ({
      offline: true,
      error_code: '123 invalid 12345678',
      msg: 'timeout while fetching upstream'
    }))
    await observeNativeCall('fetch_ranking', {}, async () => ({ offline: true }))

    const rows = getDebugLogs().filter(l => l.phase === 'fallback')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({ level: 'warn', error_code: 'NETWORK_ERROR', data: { failure_reason: '网络请求失败' } })
    expect(rows[1]).toMatchObject({ level: 'warn', error_code: 'TIMEOUT', data: { failure_reason: 'timeout while fetching upstream' } })
    expect(rows[2].level).toBe('warn')
    expect(rows[2].error_code).toBe('OFFLINE_FALLBACK')
    expect(rows[2].data).not.toHaveProperty('failure_reason')
    expect(classifyFailure('')).toBe('NATIVE_FAILED')
  })

  it('业务失败优先使用上游合规 error_code，不合规时回退分类并限制原因摘要长度', async () => {
    await observeNativeCall('sync_grades', {}, async () => ({
      success: false,
      error_code: 'UPSTREAM_ERROR',
      message: '上游接口返回异常'
    }))
    await observeNativeCall('sync_grades', {}, async () => ({
      ok: false,
      error_code: 'CODE_20261226',
      msg: '401 未登录，学号 2023123456，token=super-secret-value'
    }))
    const longReason = 'x'.repeat(200) + '\n堆栈行不应保留'
    await observeNativeCall('sync_grades', {}, async () => ({ success: false, error: longReason }))

    const rows = getDebugLogs().filter(l => l.phase === 'failure')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({
      level: 'warn',
      error_code: 'UPSTREAM_ERROR',
      data: { failure_reason: '上游接口返回异常', command: 'sync_grades' }
    })
    expect(rows[1].error_code).toBe('AUTH_REQUIRED')
    const reason1 = (rows[1].data as Record<string, unknown>).failure_reason as string
    expect(reason1).not.toContain('2023123456')
    expect(reason1).not.toContain('super-secret-value')
    expect(JSON.stringify(rows[1])).not.toContain('CODE_20261226')
    const reason2 = (rows[2].data as Record<string, unknown>).failure_reason as string
    expect(reason2).toHaveLength(160)
    expect(reason2).not.toContain('堆栈行')
    expect(rows[2].error_code).toBe('NATIVE_FAILED')
  })

  it('未映射与已映射命令均记录白名单内的 data.command，非法命令名忽略', async () => {
    const mapped = startCommand('fetch_ranking')
    mapped.done({ ok: true })

    const unmapped = startCommand('list_all_custom_schedule_courses')
    unmapped.done({ ok: true })

    const failing = startCommand('list_all_custom_schedule_courses')
    failing.fail(new Error('network error'))

    startCommand('bad-command-with-dash').done({ ok: true })
    startCommand('1bad').done({ ok: true })
    startCommand('a'.repeat(62)).done({ ok: true })

    const logs = getDebugLogs()
    const mappedLogs = logs.slice(0, 2)
    expect(mappedLogs.map(l => l.action)).toEqual(['fetch_ranking', 'fetch_ranking'])
    expect((mappedLogs[0].data as Record<string, unknown>).command).toBe('fetch_ranking')
    expect((mappedLogs[1].data as Record<string, unknown>).command).toBe('fetch_ranking')

    const unmappedLogs = logs.slice(2, 6)
    expect(unmappedLogs.map(l => l.action)).toEqual(['invoke_other', 'invoke_other', 'invoke_other', 'invoke_other'])
    expect(unmappedLogs.map(l => l.phase)).toEqual(['start', 'success', 'start', 'failure'])
    for (const row of unmappedLogs) {
      expect((row.data as Record<string, unknown>).command).toBe('list_all_custom_schedule_courses')
    }
    expect(unmappedLogs[3].error_code).toBe('NETWORK_ERROR')
    for (const row of logs.slice(6)) {
      expect(row.action).toBe('invoke_other')
      expect(row.data).not.toHaveProperty('command')
    }
  })

  it('observeNativeCall 原样返回任意 transport 结果并原样抛出拒绝值', async () => {
    const obj = { ok: false, success: false, error: 'network down' }
    const traceIds: (string | undefined)[] = []
    expect(await observeNativeCall('sync_grades', {}, async traceId => {
      traceIds.push(traceId)
      return obj
    })).toBe(obj)

    for (const primitive of [undefined, null, 0, false, 'raw-string']) {
      expect(await observeNativeCall('fetch_weather', {}, async () => primitive)).toBe(primitive)
    }

    const failure = new Error('timeout connecting to school')
    await expect(observeNativeCall('fetch_exams', {}, async traceId => {
      traceIds.push(traceId)
      throw failure
    })).rejects.toBe(failure)

    expect(traceIds).toHaveLength(2)
    for (const id of traceIds) expect(id).toMatch(/^[0-9a-f]{32}$/)
  })
})
