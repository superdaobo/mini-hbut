import { describe, expect, it } from 'vitest'
import { pickerEdge, sheetGeometry } from './sheetMotion'
import { pickerPosition, sheetAction } from './sheetFrames'
import { searchOrigin } from './searchSurface'
import { shouldDismiss } from './sheetPull'

describe('motion follows the kind of action', () => {
  it('keeps an editor on a stable plane and unfolds tools at their controls', () => {
    expect(sheetAction('arrangement')).toBe('dialog')
    expect(sheetAction('detail')).toBe('dialog')
    expect(sheetAction('search')).toBe('search')
    expect(sheetAction('weather')).toBe('popover')
    expect(sheetAction('notices')).toBe('popover')
    expect(sheetAction('schedule-tools')).toBe('drawer')
    expect(sheetAction('notification-settings')).toBe('drawer')
    expect(sheetAction('choices')).toBe('select')
  })

  it('puts a short list on the free side without covering its trigger', () => {
    const box = { left: 180, top: 44, width: 120, height: 44 }
    expect(pickerPosition(box, 3, false, 640)).toMatchObject({ compact: true, above: false, top: 96 })
    expect(pickerPosition({ ...box, top: 526 }, 3, false, 640))
      .toMatchObject({ compact: true, above: true, bottom: 122 })
    expect(pickerPosition(box, 3, false, 300).compact).toBe(false)
    expect(pickerPosition(box, 3, true, 640).compact).toBe(false)
    expect(pickerPosition(box, 20, false, 640).compact).toBe(false)
  })

  it('keeps the seven reminder times by their value but gives a long form its own sheet', () => {
    const value = { left: 198, top: 426, width: 105, height: 44 }
    expect(pickerPosition(value, 7, false, 640, 362)).toMatchObject({ compact: true, above: true })
    expect(pickerPosition(value, 7, false, 640).compact).toBe(false)
    expect(pickerPosition({ ...value, top: 96 }, 7, false, 240, 362).compact).toBe(false)
  })

  it('starts attached choices on the rim, clear of the current value', () => {
    const value = { top: 200, left: 130, width: 100, height: 44 }
    const above = pickerEdge(value, true)
    const below = pickerEdge(value, false)
    expect(above.left + above.width / 2).toBe(180)
    expect(above.top + above.height).toBeLessThan(210)
    expect(below.top).toBeGreaterThan(234)
    expect(pickerEdge({ ...value, width: 360 }, false).width).toBe(112)
  })

  it('drops a value menu below the selected value unless it needs the upper space', () => {
    const button = { left: 220, top: 340, width: 96, height: 44 }
    expect(pickerPosition(button, 3, false, 640, 206))
      .toMatchObject({ compact: true, above: false, top: 396 })
    expect(pickerPosition(button, 3, false, 640, 290))
      .toMatchObject({ compact: true, above: true, bottom: 312 })
    expect(pickerPosition({ ...button, top: 130 }, 3, false, 340, 206))
      .toMatchObject({ compact: true, above: false, top: 186 })
  })
})

describe('sheet grip', () => {
  it('settles on a short or upward pull, dismisses on a long pull or deliberate flick', () => {
    expect(shouldDismiss(20, 16, 210)).toBe(false)
    expect(shouldDismiss(-110, 80, 220)).toBe(false)
    expect(shouldDismiss(48, 480, 210)).toBe(false)
    expect(shouldDismiss(48, 55, 500)).toBe(true)
    expect(shouldDismiss(110, 420, 720)).toBe(true)
  })
})

describe('glass sheet origins', () => {
  const sheet = { left: 16, top: 68, width: 358, height: 510 }
  it('grows away from the input without moving it to another edge', () => {
    const top = { top: 110, bottom: 158, height: 48 }
    const bottom = { top: 490, bottom: 538, height: 48 }
    expect(searchOrigin(top, 844, false)).toEqual({ up: false, y: 134 })
    expect(searchOrigin(bottom, 844, false)).toEqual({ up: true, y: 514 })
    expect(searchOrigin(top, 844, true)).toEqual({ up: true, y: 844 })
  })

  it('keeps shortcut search on screen when the trigger is scrolled away', () => {
    expect(searchOrigin(null, 600, false)).toEqual({ up: false, y: 0 })
    expect(searchOrigin({ top: -110, bottom: -62, height: 48 }, 600, false)).toEqual({ up: false, y: 0 })
  })
  it('lines up the leading edge of a search field without stretching the content', () => {
    const search = { left: 16, top: 408, width: 358, height: 46 }
    expect(sheetGeometry(search, sheet, false)).toEqual({
      dx: 0, dy: 340, insets: [0, 0, 464, 0], radius: 23
    })
  })

  it('anchors a bottom search field at the lower edge above a keyboard', () => {
    const search = { left: 20, top: 702, width: 350, height: 44 }
    expect(sheetGeometry(search, sheet, true)).toEqual({
      dx: 0, dy: 168, insets: [466, 4, 0, 4], radius: 22
    })
  })

  it('keeps the right-hand bell centered when the dialog has larger margins', () => {
    const bell = { left: 348, top: 22, width: 44, height: 44 }
    expect(sheetGeometry(bell, sheet, false)).toEqual({
      dx: 18, dy: -46, insets: [0, 0, 466, 314], radius: 22
    })
  })

  it('clips a wide desktop trigger symmetrically to the narrow sheet bounds', () => {
    const trigger = { left: 60, top: 170, width: 720, height: 50 }
    expect(sheetGeometry(trigger, { left: 196, top: 40, width: 448, height: 40 }, false))
      .toEqual({ dx: 0, dy: 135, insets: [0, 0, 0, 0], radius: 20 })
  })
})
