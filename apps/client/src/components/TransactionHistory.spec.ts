import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const source = readFileSync(new URL('./TransactionHistory.vue', import.meta.url), 'utf8')

function extractLoadTransactionPages(invoke: ReturnType<typeof vi.fn>) {
  const start = source.indexOf('const campusTransactionRange =')
  const end = source.indexOf('const initLoad =')
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  const script = source.slice(start, end)
  return runInNewContext(`${script}\n;loadTransactionPages`, {
    invoke,
    formatCampusDate: () => '2026-12-04',
    t: (key: string) => key
  }) as (command: string, fields?: Record<string, unknown>) => Promise<{
    rows: unknown[]
    offline: boolean
    syncTime: string
  }>
}

describe('TransactionHistory 分页与离线缓存回归', () => {
  it('余额明细按 totalCount / totalPage 收敛，不把 pageSize(count) 误当作总条数', async () => {
    const items = Array.from({ length: 8 }, (_, idx) => ({ journo: `b-${idx}`, amt: '10.00' }))
    const invoke = vi.fn().mockResolvedValueOnce({
      success: true,
      code: '',
      offline: false,
      sync_time: '2026-12-04T13:32:18+08:00',
      resultData: {
        count: 1000,
        list: items,
        page: 0,
        totalCount: 8,
        totalPage: 1
      }
    })
    const loadTransactionPages = extractLoadTransactionPages(invoke)
    const result = await loadTransactionPages('fetch_balance_trade_list', { tradeType: '' })

    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledWith('fetch_balance_trade_list', expect.objectContaining({
      pageNo: 1,
      pageSize: 1000,
      startDate: '2025-12-04',
      endDate: '2026-12-04'
    }))
    expect(result.rows).toHaveLength(8)
    expect(result.offline).toBe(false)
  })

  it('消费流水纯数组响应可拉取多页并在空页正常收敛', async () => {
    const page1 = [{ journo: 't-1', amt: '-12.00' }, { journo: 't-2', amt: '-8.00' }]
    const invoke = vi.fn()
      .mockResolvedValueOnce({ success: true, resultData: page1, offline: false, sync_time: '2026-12-04T13:32:06+08:00' })
      .mockResolvedValueOnce({ success: true, resultData: [], offline: false, sync_time: '2026-12-04T13:32:07+08:00' })
    const loadTransactionPages = extractLoadTransactionPages(invoke)
    const result = await loadTransactionPages('fetch_transaction_history')

    expect(invoke).toHaveBeenCalledTimes(2)
    expect(result.rows).toEqual(page1)
  })

  it('离线仅命中首页缓存时保留已有缓存数据，不因第 2 页无缓存而报错清空', async () => {
    const cachedPage = [{ journo: 'c-1', amt: '-5.00' }]
    const invoke = vi.fn()
      .mockResolvedValueOnce({ success: true, resultData: cachedPage, offline: true, sync_time: '2026-12-03T12:00:00+08:00' })
      .mockRejectedValueOnce(new Error('network down'))
    const loadTransactionPages = extractLoadTransactionPages(invoke)
    const result = await loadTransactionPages('fetch_transaction_history')

    expect(result.rows).toEqual(cachedPage)
    expect(result.offline).toBe(true)
  })
})
