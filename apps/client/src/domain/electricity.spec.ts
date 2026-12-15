import { describe, expect, it } from 'vitest'
import { dormLayers, meterCacheKey, meterReading, parseMeterFields } from './electricity'

describe('electricity reading adapter', () => {
  it('never replaces missing or invalid fields with zero', () => {
    for (const data of [null, [], {}, [null], [{ code: 'quantity', value: false }, { code: 'balance', value: 'bad' }]]) {
      expect(parseMeterFields(data)).toEqual({ quantity: null, balance: null })
    }
    expect(parseMeterFields([{ code: 'balance', value: '0.00' }])).toEqual({ quantity: null, balance: '0.00' })
    expect(parseMeterFields([{ code: 'quantity', value: 0 }])).toEqual({ quantity: '0', balance: null })
  })
})

describe('表号和用量', () => {
  it('同楼层不同表号各有缓存，保留原有键格式', () => {
    expect(dormLayers('9')).toEqual({ lightLayerId: '9', acLayerId: null })
    expect(dormLayers('merged_5_31_32')).toEqual({ lightLayerId: '31', acLayerId: '32' })
    expect(dormLayers('merged_')).toEqual({ lightLayerId: null, acLayerId: null })
    expect(dormLayers('merged_5_31_')).toEqual({ lightLayerId: '31', acLayerId: null })
    expect(dormLayers('merged_5__32')).toEqual({ lightLayerId: '32', acLayerId: null })
    expect(meterCacheKey('s', 2, 3, 31, '0042')).toBe('electricity:s:2-3-31-0042')
    expect(meterCacheKey('s', 2, 3, 32, '0042')).not.toBe('electricity:s:2-3-31-0042')
  })
  it('无读数与零余额不同，也支持负数欠费', () => {
    for (const bad of [null, undefined, '', '  ', false, NaN, '0x0', '1a', ['1']]) {
      expect(meterReading(bad)).toBeNull()
    }
    expect(meterReading(' 0.00 ')).toBe(0)
    expect(meterReading('-2.11')).toBe(-2.11)
    expect(meterReading(0)).toBe(0)
  })
})
