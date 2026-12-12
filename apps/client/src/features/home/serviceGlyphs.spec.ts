import { describe, expect, it } from 'vitest'
import { BASE_MODULES, QUICK_ENTRY_META } from '../../config/dashboard_modules'
import { TEACHER_FEATURE_CATALOG } from '../../config/teacher_feature_catalog'
import { serviceGlyph } from './serviceGlyphs'

describe('home service icons', () => {
  it('covers the built-in student and teacher catalogs and their quick actions', () => {
    const names = new Set([
      ...BASE_MODULES.map(entry => entry.id),
      ...TEACHER_FEATURE_CATALOG.map(entry => entry.viewId),
      ...Object.keys(QUICK_ENTRY_META), 'app_center'
    ])
    expect([...names].filter(name => !serviceGlyph(name))).toEqual([])
  })
  it('uses the same marks for equivalent actions across roles', () => {
    expect(serviceGlyph('teacherexams')).toBe(serviceGlyph('exams'))
    expect(serviceGlyph('teachercampuscode')).toBe(serviceGlyph('campus_code'))
    expect(serviceGlyph('teacherroomschedule')).toBe(serviceGlyph('classroom'))
  })
  it('keeps the existing fallback for unknown entries', () => {
    for (const name of ['', 'unlisted-service', 'toString', 'constructor']) {
      expect(serviceGlyph(name)).toBeUndefined()
    }
  })
})
