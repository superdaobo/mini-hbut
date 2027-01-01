import { describe, expect, it } from 'vitest'
import { sheetGeometry } from './sheetMotion'
import { searchOrigin } from './searchSurface'
import { shouldDismiss } from './sheetPull'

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
