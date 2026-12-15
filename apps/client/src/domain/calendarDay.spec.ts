import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { calendarDay } from './calendarDay'
import { formatLocalDateKey } from './civilDate'

const fixtures = new URL('../../src-tauri/crates/hbut-domain/fixtures/calendar-days.json', import.meta.url)
const examples: [unknown, string, unknown, string | null][] = JSON.parse(readFileSync(fixtures, 'utf8'))

describe('shared calendar dates', () => {
  it.each(examples)('%s %s %s corresponds to %s', (ny, key, value, expected) => {
    const { label, date } = calendarDay(ny, key, value)
    expect(date && formatLocalDateKey(date)).toBe(expected)
    if (expected) expect(label).toBe(String(Number(expected.slice(-2))))
  })

  it('retains a day label without guessing a lunar date when the month is missing', () => {
    expect(calendarDay(null, 'monday', '07')).toEqual({ label: '7', date: null })
  })
})
