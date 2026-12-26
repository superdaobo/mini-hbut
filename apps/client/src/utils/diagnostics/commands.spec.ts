import { expect, it } from 'vitest'
import { clearDebugLogs, getDebugLogs } from '../debug_logger'
import { observeNativeCall } from './commands'

// 观察器只能补充诊断字段：返回值必须与业务 transport 的结果保持同一引用。
it('commands observer failure categories', async () => {
  clearDebugLogs()
  const offlineWithCode = { success: true, offline: true, cache_source: 'cache', error: '排名会话失效: 登录页', error_code: 'AUTH_REQUIRED' }
  const offlineNetwork = { success: true, offline: true, cache_source: 'cache', error: '网络请求失败' }
  const offlineBare = { success: true, offline: true, cache_source: 'cache' }
  const unmapped = { ok: true }
  const failedNetwork = { success: false, error: '网络请求失败' }
  const failedUpstream = { success: false, error: '服务端错误', error_code: 'UPSTREAM_FAILED' }

  expect(await observeNativeCall('fetch_ranking', { semester: '2026-2027-1' }, async () => offlineWithCode)).toBe(offlineWithCode)
  expect(await observeNativeCall('fetch_ranking', { semester: '2026-2027-1' }, async () => offlineNetwork)).toBe(offlineNetwork)
  expect(await observeNativeCall('fetch_ranking', { semester: '2026-2027-1' }, async () => offlineBare)).toBe(offlineBare)
  expect(await observeNativeCall('list_all_custom_schedule_courses', {}, async () => unmapped)).toBe(unmapped)
  expect(await observeNativeCall('sync_grades', {}, async () => failedNetwork)).toBe(failedNetwork)
  expect(await observeNativeCall('sync_grades', {}, async () => failedUpstream)).toBe(failedUpstream)

  const logs = getDebugLogs()
  // 每次调用一条 start 加一条结果事件，共 12 条，按时间顺序排列。
  expect(logs.map(l => l.phase)).toEqual([
    'start', 'fallback', 'start', 'fallback', 'start', 'fallback',
    'start', 'success', 'start', 'failure', 'start', 'failure',
  ])

  // 离线回退：有上游 error_code 时优先使用，并保留 phase=fallback。
  expect(logs[1]).toMatchObject({ phase: 'fallback', error_code: 'AUTH_REQUIRED', data: { failure_reason: 'AUTH_REQUIRED', cache_source: 'cache', semester: '2026-2027-1' } })
  // 离线回退：无上游码时按错误文本分类。
  expect(logs[3]).toMatchObject({ phase: 'fallback', error_code: 'NETWORK_ERROR', data: { failure_reason: 'NETWORK_ERROR' } })
  // 离线回退：完全没有错误文本时使用兜底类别。
  expect(logs[5]).toMatchObject({ phase: 'fallback', error_code: 'OFFLINE_FALLBACK', data: { failure_reason: 'OFFLINE_FALLBACK' } })

  // 未映射命令：action 保持 invoke_other，data.command 为真实命令名；成功时不写 error_code。
  expect(logs[7]).toMatchObject({ action: 'invoke_other', phase: 'success', data: { command: 'list_all_custom_schedule_courses' } })
  expect(logs[7].error_code).toBeUndefined()
  expect(logs[6]).toMatchObject({ action: 'invoke_other', data: { command: 'list_all_custom_schedule_courses' } })

  // 业务失败：上游结构化错误码优先；否则按错误文本分类。
  expect(logs[9]).toMatchObject({ phase: 'failure', error_code: 'NETWORK_ERROR', data: { failure_reason: 'NETWORK_ERROR' } })
  expect(logs[11]).toMatchObject({ phase: 'failure', error_code: 'UPSTREAM_FAILED', data: { failure_reason: 'UPSTREAM_FAILED' } })

  // 不记录原始错误文本、会话信息或学号等隐私内容。
  const json = JSON.stringify(logs)
  expect(json).not.toMatch(/登录页|网络请求失败|服务端错误|会话失效/)
})
