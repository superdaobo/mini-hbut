import { beforeEach, describe, expect, it } from 'vitest'
import { setAcademicAccount } from '../academic/academicSession'
import { rememberUsage, usageEstimate } from './meterHistory'

const at = new Date(2026, 11, 8, 20).getTime()
const verified = {
  success: true, source: 'selected', meter_verified: true, room_verify: 'light',
  points: [5,6,7].map(day => ({ label: '2026-12-0' + day, value: 4 }))
}
beforeEach(() => {
  setAcademicAccount('')
  setAcademicAccount('A')
})

describe('short-lived usage estimates', () => {
  it('returns an estimate only for the exact meter, active login and fresh balance', () => {
    expect(rememberUsage('A', 'A-light', 'light', verified, at)).toBe(true)
    expect(usageEstimate('A-light', 18, at, at)).toMatchObject({ days: 4.5, average: 4, count: 3 })
    expect(usageEstimate('A-ac', 18, at, at)).toBeNull()
    expect(usageEstimate('A-light', null, at, at)).toBeNull()
    expect(usageEstimate('A-light', 18, at - 900_000, at)).toBeNull()
    expect(usageEstimate('A-light', 18, at, at + 900_000)).toBeNull()
    setAcademicAccount('B')
    setAcademicAccount('A')
    expect(usageEstimate('A-light', 18, at, at)).toBeNull()
  })
  it('removes a previous estimate when the next reading lacks meter identity or is offline', () => {
    for (const patch of [{ success: false },{ source: 'bound' },{ meter_verified: false },{ room_verify: 'other' },{ offline: true }]) {
      rememberUsage('A','A-light','light',verified,at)
      expect(rememberUsage('A','A-light','light',{ ...verified, ...patch },at)).toBe(false)
      expect(usageEstimate('A-light', 18, at, at)).toBeNull()
    }
  })
  it('expires at local midnight', () => {
    const late = new Date(2026, 11, 8, 23, 59).getTime()
    rememberUsage('A','A-light','light',verified,late)
    expect(usageEstimate('A-light',18,late,late)?.days).toBe(4.5)
    expect(usageEstimate('A-light',18,late,late+61_000)).toBeNull()
  })
})
