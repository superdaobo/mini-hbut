import { describe, expect, it } from 'vitest'
import { glassBox, sample, springAt } from './springMotion'
import { pickerFrame, rewind, stretchMs } from './pickerMotion'

describe('liquid response', () => {
  it('starts at rest, reacts immediately and settles in all damping regimes', () => {
    for (const damping of [.58, 1, 1.03, 1.89]) {
      expect(springAt(0, 15, damping)).toBe(0)
      expect(springAt(.016, 15, damping)).toBeGreaterThan(0)
      expect(springAt(2, 15, damping)).toBeCloseTo(1, 3)
    }
    expect(springAt(.225, 16, .58)).toBeGreaterThan(1)
    expect(springAt(.225, 16)).toBeLessThan(1)
  })

  it('holds the control and the near rim until the two halves separate', () => {
    const early = pickerFrame(.1)
    expect(early.open).toBeCloseTo(.301, 2)
    expect(early.neck).toBeGreaterThan(.9)
    expect(early.near).toBeGreaterThan(.6)
    expect(pickerFrame(.17).sag).toBeGreaterThan(3)
    expect(pickerFrame(.36).sag).toBeLessThan(0)
    expect(pickerFrame(.36).neck).toBe(0)
    const frames = sample(stretchMs / 1000, pickerFrame)
    expect(frames.at(-1)).toMatchObject({ open: 1, neck: 0, sag: 0, squeeze: 0 })
    expect(stretchMs / rewind).toBeCloseTo(305, -1)
  })

  it('fits the bevel to the travelling height and width independently', () => {
    const box = glassBox(200, 400, 10, 5, 100, 40, 28)
    expect(box.borderRadius).toBe('40px / 200px')
    expect(box.transform).toContain('scale(0.5,0.1)')
  })
})
