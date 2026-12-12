import { describe, expect, it } from 'vitest'
import { courseLocation } from './courseLocation'

describe('courseLocation', () => {
  it.each([
    [{ building: '第一教学楼', location: '一教 301', room_code: '030001' }, '一教 301'],
    [{ building: '第一教学楼', location: ' 301 ', room_code: '030001' }, '第一教学楼 301'],
    [{ building: '实训楼', room: 'B-202室' }, '实训楼 B-202室'],
    [{ building: '自定义', room_code: '301' }, '301'],
    [{ building: '体育馆', room_code: '-' }, '体育馆'],
    [{ room_code: 120 }, '120'],
    [{ location: '线上', building: '教学楼' }, '线上'],
    [{ location: 'Online', building: 'A' }, 'Online'],
    [{ room: 'Block A 209', building: 'Block A' }, 'Block A 209'],
    [{ room: {}, building: [] }, ''],
    [null, '']
  ])('formats %j for the timetable and home pages', (raw, expected) => {
    expect(courseLocation(raw)).toBe(expected)
  })
})
