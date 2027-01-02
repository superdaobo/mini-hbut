import { describe, expect, it } from 'vitest'
import { sheetTiming, surfaceFrame } from './sheetFrames'
import { glassBox, sample, springAt } from './springMotion'
import { searchProgress } from './searchSurface'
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
    expect(frames[frames.length - 1]).toMatchObject({ open: 1, neck: 0, sag: 0, squeeze: 0 })
    expect(stretchMs / rewind).toBeCloseTo(305, -1)
  })

  it('leaves most of the search travel for after the first 100 ms', () => {
    expect(searchProgress(.1 / .76, true)).toBeLessThan(.3)
    for (const opening of [true, false]) {
      const phases = Array.from({ length: 51 }, (_, i) => searchProgress(i / 50, opening))
      expect(phases[0]).toBe(0)
      expect(phases[50]).toBe(1)
      expect(phases).toEqual([...phases].sort((a, b) => a - b))
    }
  })

  it('presses, stretches and lands a popover independently of a dialog or drawer', () => {
    const at = (t: number) => surfaceFrame('popover', t, false, false)
    expect(at(.06)).toMatchObject({ lead: 0, cross: 0, ink: 0 })
    expect(at(.16).lead).toBeGreaterThan(at(.16).cross + .22)
    expect(at(.2).lift).toBeGreaterThan(.75)
    expect(at(.25).ink).toBe(0)
    expect(at(.36).ink).toBeGreaterThan(.25)
    expect(at(.5).ink).toBe(1)
    expect(surfaceFrame('popover', .055, true, false).travel).toBe(1)
    expect(at(.33).cross).toBeGreaterThan(1.08)
    expect(at(.72).lift).toBeLessThan(.07)
    expect(surfaceFrame('drawer', .06, false, false).lead).toBeGreaterThan(.25)
    expect(surfaceFrame('popover', .43, true, true)).toMatchObject({ travel: 0, ink: 0 })
    expect(sheetTiming('weather', false)).toEqual(sheetTiming('notices', false))
    expect(sheetTiming('detail', false)[1]).toBeLessThan(sheetTiming('weather', false)[1])
    expect(sheetTiming('choices', true)[0]).toBe(stretchMs)
  })

  it.each(['drawer', 'select', 'popover'] as const)('keeps the %s content clear of the changing corners', action => {
    const entry = { drawer: 'schedule-tools', select: 'choices', popover: 'weather' }[action]
    for (const close of [false, true]) {
      const duration = sheetTiming(entry, false)[close ? 1 : 0]
      const frames = sample(duration / 1000, (t, end) => surfaceFrame(action, t, close, end))
      expect(frames.some(f => f.ink > .5)).toBe(true)
      expect(frames.some(f => f.round < .5)).toBe(true)
      for (const frame of frames) {
        if (frame.ink > .01) expect(frame.round).toBe(1)
      }
    }
  })

  it.each(['drawer', 'select'] as const)('carries the %s title with the glass and lands once', action => {
    const [enter, exit] = sheetTiming(action === 'select' ? 'choices' : 'notification-settings', false)
    for (const tall of [true, false]) {
      const frames = sample(enter / 1000, (t, end) => surfaceFrame(action, t, false, end, tall))
      const centres = frames.map(f => f.travel)
      expect(centres[0]).toBe(0)
      expect(centres[centres.length - 1]).toBe(1)
      expect(centres).toEqual([...centres].sort((a, b) => a - b))
      // A 44 px trigger near the top of a 760 px drawer or a 268 px menu.
      // Use the same centre and independent edge scales as the rendered box.
      const height = tall ? 760 : 268
      const title = frames.filter(f => f.ink > .1).map(f =>
        (height / 2 - 32) * (1 - (tall ? f.lead : f.cross)) -
        (height / 2 - 44) * (1 - f.travel))
      expect(title[0]).toBeGreaterThan(5)
      expect(title[title.length - 1]).toBe(0)
      expect(title).toEqual([...title].sort((a, b) => b - a))
      const rebound = Math.max(...frames.map(f => f.cross))
      if (tall) expect(rebound).toBeGreaterThan(1)
      else expect(rebound).toBe(1)
      expect(rebound).toBeLessThan(1.016)
    }
    const closing = sample(exit / 1000, (t, end) => surfaceFrame(action, t, true, end))
    expect(closing[0]).toMatchObject({ lead: 1, cross: 1, ink: 1 })
    expect(closing[closing.length - 1]).toMatchObject({ lead: 0, cross: 0, ink: 0 })
  })

  it('fits the bevel to the travelling height and width independently', () => {
    const box = glassBox(200, 400, 10, 5, 100, 40, 28)
    expect(box.borderRadius).toBe('40px / 200px')
    expect(box.transform).toContain('scale(0.5,0.1)')
  })
})
