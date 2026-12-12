import { describe, expect, it } from 'vitest'
import { courseBuildingFrom, courseBuildingId, resolveCourseBuilding } from './courseBuilding'
import type { CampusBuilding } from '../types'

describe('campus building handoff', () => {
  it.each([
    ['一教 301', 'j1'], ['第二教学楼Ｂ２０５', 'j2'], ['教学3号楼-405室', 'j3'],
    ['4教301', 'j4'], ['图书馆', 'library'], ['体育馆', 'gym'],
    ['1号学生公寓', null], ['301', null], ['一教 101 二教 205', null],
    ['图书馆旁', null], ['工程实训中心 B201', null], ['一教室外', null], ['南区体育馆', null]
  ])('only recognizes an unambiguous room %s', (room, id) => {
    expect(courseBuildingId(room!)).toBe(id)
  })

  it('only extracts a directory identifier', () => {
    expect(courseBuildingFrom({ buildingId: 'j1', query: 'unrelated' })).toBe('j1')
    for (const value of ['j1', null, { buildingId: 'dorm-1' }, { buildingId: '../j1' }, { buildingId: 1 }]) {
      expect(courseBuildingFrom(value)).toBeNull()
    }
  })

  it('does not open a stale id, ambiguous building or unrelated category in an updated directory', () => {
    const place: CampusBuilding = { id: 'new', name: '第一教学楼', lat: 1, lng: 2, category: 'teaching' }
    expect(resolveCourseBuilding([place], 'j1')).toBe(place)
    expect(resolveCourseBuilding([place, { ...place, id: 'b' }], 'j1')).toBeNull()
    expect(resolveCourseBuilding([place, { ...place, id: 'j1', name: '其他' }], 'j1')).toBeNull()
    expect(resolveCourseBuilding([{ ...place, category: 'dormitory' }], 'j1')).toBeNull()
    expect(resolveCourseBuilding([place], null)).toBeNull()
  })
})
