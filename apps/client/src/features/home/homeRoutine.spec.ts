import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import {
  clearHomeRoutine, readHomeRoutine, recordHomeService, routineForDay, routineStorageKey,
  suggestHomeService, writeHomeRoutine
} from './homeRoutine'
import { applyHomeTarget } from '../../app/coordinators/homeNavigation'
import { useHomeRoutine } from './useHomeRoutine'

const at = (day: number, hour = 12) => new Date(2026, 11, day, hour, 15)
const allowed = new Set(['calendar', 'library', 'campus_map'])
const store = new Map<string, string>()
const key = () => routineStorageKey('example', 'student')
const use = (day: number, id = 'calendar', hour = 12) => recordHomeService('example', 'student', id, at(day, hour))
const pick = (day: number, hour = 12, pins: string[] = []) =>
  suggestHomeService(readHomeRoutine(key(), at(day, hour)), at(day, hour), allowed, new Set(pins))
const enable = () => writeHomeRoutine(key(), routineForDay({ enabled: true }, at(1)), at(1))

beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k)
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('home services by time of day', () => {
  it('does not record, read queries or suggest anything by default', () => {
    for (const day of [1, 2, 3]) use(day)
    expect(pick(4)).toBeNull()
    expect(store.size).toBe(0)
    expect(readHomeRoutine(key(), at(1)).gap).toBe(true)
  })
  it('requires three separate dates in the same time band and suppresses things already used or pinned', () => {
    enable()
    for (let i = 0; i < 20; i++) use(1)
    use(2)
    use(3, 'calendar', 17)
    expect(pick(3)).toBeNull()
    use(3)
    expect(pick(3)).toBeNull()
    expect(pick(4, 10)).toBeNull()
    expect(pick(4, 12, ['calendar'])).toBeNull()
    expect(pick(4)).toBe('calendar')
    expect(suggestHomeService(readHomeRoutine(key(), at(4)), at(4), new Set(), new Set())).toBeNull()
    use(4)
    expect(pick(4)).toBeNull()
    expect(pick(12)).toBeNull()
    expect(pick(18)).toBeNull()
    expect(JSON.parse(store.get(key())!).visits).toEqual({})
  })
  it('weights recent activity and suppresses recommendations for the rest of today', () => {
    enable()
    for (const d of [1, 2, 3]) use(d)
    for (const d of [4, 5, 6]) use(d, 'library')
    expect(pick(7)).toBe('library')
    writeHomeRoutine(key(), { ...readHomeRoutine(key(), at(7)), hiddenToday: true }, at(7))
    expect(pick(7)).toBeNull()
    expect(pick(8)).toBe('library')
    expect(pick(5)).toBeNull()
  })
  it('only permits explicitly opened services and ignores redirected or prefilled navigation', () => {
    enable()
    const state = {
      studentId: ref('example'), role: ref('student'), currentView: ref('calendar'), isLoggedIn: ref(false)
    } as unknown as Parameters<typeof applyHomeTarget>[0]
    applyHomeTarget(state, 'calendar', null)
    state.isLoggedIn.value = true
    applyHomeTarget(state, 'library', null)
    applyHomeTarget(state, 'calendar', { tab: 'ignored' })
    expect(JSON.parse(store.get(key())!).visits).toEqual({})
    applyHomeTarget(state, 'calendar', null)
    for (const id of ['campus_map', 'campus_guide', 'towergo', 'search term', '__proto__', 'constructor']) use(3, id)
    expect(Object.keys(JSON.parse(store.get(key())!).visits)).toEqual(['calendar'])
  })
  it('isolates accounts, roles and temporary sessions and clears all activity when turned off or signed out', () => {
    enable()
    use(1)
    expect(readHomeRoutine(routineStorageKey('other', 'student'), at(1)).enabled).toBe(false)
    expect(routineStorageKey('example', 'teacher')).toBe('')
    expect(routineStorageKey('', 'student')).toBe('')
    store.set('hbu_login_temporary', '1')
    expect(key()).toBe('')
    store.clear()
    enable()
    use(1)
    writeHomeRoutine(key(), { ...readHomeRoutine(key(), at(2)), enabled: false, gap: false }, at(2))
    expect(JSON.parse(store.get(key())!).visits).toEqual({})
    expect(readHomeRoutine(key(), at(3)).gap).toBe(false)
    clearHomeRoutine('example')
    expect(store.size).toBe(0)
  })
  it('drops malformed, unlisted, oversized and stale input and tolerates storage failures', () => {
    for (const corrupt of ['{', 'null', '[]', 'x'.repeat(4097), '{"enabled":"true"}']) {
      store.set(key(), corrupt)
      expect(readHomeRoutine(key(), at(1)).enabled).toBe(false)
    }
    const now = routineForDay(null, at(1))
    store.set(key(), JSON.stringify({ ...now, enabled: true, visits: {
      calendar: [null, -7, 65536, 'unknown'], library: [1, 2], campus_map: [1, 2, 3, 4]
    } }))
    expect(readHomeRoutine(key(), at(1)).visits).toEqual({})
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked') } })
    expect(() => use(4)).not.toThrow()
  })
  it('does not save a cancelled edit or transfer a draft to another user', () => {
    const account = ref('example')
    const editor = ref(false)
    const scope = effectScope()
    const prefs = scope.run(() => useHomeRoutine({
      account: () => account.value, role: ref('student'), today: ref(new Date()), editor,
      allowed: ref(allowed), pins: ref([]), t: k => k
    }))!
    editor.value = true
    prefs.draft.value.enabled = true
    editor.value = false
    editor.value = true
    expect(prefs.draft.value.enabled).toBe(false)
    prefs.draft.value.enabled = true
    prefs.save()
    expect(JSON.parse(store.get(key())!).enabled).toBe(true)
    account.value = 'other'
    expect(editor.value).toBe(false)
    editor.value = true
    expect(prefs.draft.value.enabled).toBe(false)
    scope.stop()
  })
})
