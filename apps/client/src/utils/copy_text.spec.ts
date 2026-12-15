import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyTextWithFallback } from './copy_text'

afterEach(() => vi.unstubAllGlobals())

describe('copyTextWithFallback', () => {
  it('only writes nonempty text supplied by the caller', async () => {
    const writeText = vi.fn()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    expect(await copyTextWithFallback('  ')).toBe(false)
    expect(await copyTextWithFallback(' 一教 301 ')).toBe(true)
    expect(writeText.mock.calls).toEqual([['一教 301']])
  })

  it.each([true, false, 'throws'])('cleans up the selection if the legacy command returns %s', async result => {
    class Element {
      focus = vi.fn()
      isConnected = true
    }
    const origin = new Element()
    const temp = { value: '', style: {}, select: vi.fn(), remove: vi.fn() }
    const copy = vi.fn(() => {
      if (result === 'throws') throw new Error('denied')
      return result
    })
    vi.stubGlobal('HTMLElement', Element)
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('blocked')) } })
    vi.stubGlobal('document', {
      activeElement: origin, createElement: () => temp, body: { appendChild: vi.fn() }, execCommand: copy
    })
    expect(await copyTextWithFallback('A-101')).toBe(result === true)
    expect(copy).toHaveBeenCalledWith('copy')
    expect(temp.value).toBe('A-101')
    expect(temp.select).toHaveBeenCalledOnce()
    expect(temp.remove).toHaveBeenCalledOnce()
    expect(origin.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('returns false when both APIs are unavailable', async () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('document', undefined)
    expect(await copyTextWithFallback('A-101')).toBe(false)
  })
})
