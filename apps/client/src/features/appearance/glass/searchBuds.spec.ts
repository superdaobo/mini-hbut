import { describe, expect, it } from 'vitest'
import { budShape, budState } from './searchBuds'

describe('search droplets', () => {
  it('pulls back the field first and lets the closest scope detach before the others', () => {
    const early = budState(.09, 4)
    expect(early.pull).toBeGreaterThan(.1)
    expect(early.drops).toEqual([0, 0, 0, 0])
    const start = budState(.16, 4)
    expect(start.drops[0]).toBeGreaterThan(0)
    expect(start.drops.slice(1)).toEqual([0, 0, 0])
    const middle = budShape(budState(.24, 3), 270)
    expect(middle.beads[0].neck.opacity).toBeGreaterThan(.75)
    expect(middle.beads[0].ink.opacity).toBe(0)
    expect(middle.beads[1].glass.pointerEvents).toBe('none')
    const seated = budShape(budState(.82, 3, true), 270)
    expect(seated.body.transform).toBe('scaleX(1)')
    for (const { ink, neck, glass } of seated.beads) {
      expect([ink.opacity, neck.opacity, glass.opacity]).toEqual([1, 0, 1])
      expect(glass.pointerEvents).toBe('auto')
    }
  })

  it.each([.05, .16, .25, .41, .65])('melts from the exact interrupt position at %ss', moment => {
    const from = budState(moment, 2)
    expect(budState(0, 2, false, from)).toEqual(from)
    const half = budState(.125, 2, false, from)
    expect(half.pull).toBeLessThan(from.pull)
    expect(half.drops[1]).toBeLessThanOrEqual(from.drops[1])
    const closed = budShape(budState(.248, 2, true, from), 214)
    expect(closed.body.opacity).toBe(0)
    for (const { ink, neck, glass } of closed.beads) {
      expect([ink.opacity, neck.opacity, glass.opacity]).toEqual([0, 0, 0])
    }
  })
})
