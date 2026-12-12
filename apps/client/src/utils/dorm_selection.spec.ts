import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDormSelection, matchesDorm, readDorm, saveDorm } from './dorm_selection'
import { TEST_ACCOUNT } from './test_account.js'
import { setAcademicAccount } from '../features/academic/academicSession'

const path = ['a', 'b', 'merged_5_31_32', 'r']
const storage = new Map<string, string>()
const save = (k: string, v: unknown) => storage.set(k, JSON.stringify(v))

beforeEach(() => {
  setAcademicAccount('')
  setAcademicAccount(TEST_ACCOUNT.studentId)
  storage.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v)
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('account-specific dorm selection', () => {
  it('stores room, labels and meter pairs together with independent demo state', () => {
    expect(saveDorm(' A ', path, ' one ', { value: 'cool' })).toBe(true)
    saveDorm(TEST_ACCOUNT.studentId, ['x', 'y', '2', 'z'], 'Demo')
    saveDorm('B', ['a', 'c', '1', 's'], 'two', 'extra')
    expect(readDorm('B')?.acRoom).toBe('')
    expect(readDorm(TEST_ACCOUNT.studentId)?.label).toBe('Demo')
    expect(storage.size).toBe(2)
    setAcademicAccount('A')
    expect(readDorm(TEST_ACCOUNT.studentId)).toBeNull()
    expect(readDorm('A')).toEqual({ path, label: 'one', acRoom: 'cool' })
    expect(matchesDorm(readDorm('A'), path)).toBe(true)
    expect(matchesDorm(readDorm('B'), path)).toBe(false)
    expect(storage.has('last_dorm_selection')).toBe(false)
    expect(saveDorm('', path)).toBe(false)
    expect(getDormSelection('')).toEqual([])
  })

  it('restores only previously measured legacy meters and never an unowned label', () => {
    save('last_dorm_selection', ['a', { id: 'b' }, { value: path[2] }, { name: 'r' }])
    storage.set('last_dorm_selection_label', 'unowned')
    save('last_dorm_ac_room', 'cool')
    save('cache:electricity:A:a-b-31-r', { data: { quantity: 0, success: false }, timestamp: 45 })
    expect(readDorm('A')).toBeNull()
    save('cache:electricity:A:a-b-31-r', { data: { quantity: 0 }, timestamp: 45 })
    expect(readDorm('A')).toEqual({ path, label: '', acRoom: '' })
    save('cache:electricity:B:a-b-32-cool', { data: { quantity: 10 }, timestamp: 55 })
    expect(readDorm('B')).toBeNull()
    expect(readDorm('A')?.acRoom).toBe('')
    save('cache:electricity:A:a-b-32-cool', { data: { quantity: '9' }, timestamp: 66 })
    expect(readDorm('A')?.acRoom).toBe('cool')
    expect(readDorm(TEST_ACCOUNT.studentId)).toBeNull()
    saveDorm('A', [0, 'b', '7', 'r'])
    expect(getDormSelection('A')).toEqual(['0', 'b', '7', 'r'])
  })

  it('does not shift invalid segments or leak state if the store is unavailable', () => {
    for (const invalid of [[], path.slice(1), [true, 2, 3, 4], [1, 2, 'merged_', 4], ['a', {}, '2', 'c']]) {
      expect(saveDorm('A', invalid)).toBe(false)
    }
    vi.stubGlobal('localStorage', null)
    expect(readDorm('A')).toBeNull()
    expect(saveDorm('A', path)).toBe(false)
  })
})
