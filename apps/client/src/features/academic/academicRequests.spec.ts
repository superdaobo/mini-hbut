import { afterEach, describe, expect, it, vi } from 'vitest'
import { setAcademicAccount } from './academicSession'
import { createAcademicRequests } from './academicRequests'

afterEach(() => {
  setAcademicAccount('')
  vi.unstubAllGlobals()
})

describe('academic read channels', () => {
  it('keeps parallel reads alive and aborts only the superseded one', () => {
    setAcademicAccount('a')
    const reads = createAcademicRequests(() => 'a')
    const terms = reads.begin('terms')
    const early = reads.begin('exams')
    const recent = reads.begin('exams')
    expect(early.current()).toBe(false)
    expect(early.signal?.aborted).toBe(true)
    expect(recent.current()).toBe(true)
    expect(terms.current()).toBe(true)
    reads.cancel('terms')
    expect(terms.current()).toBe(false)
    expect(recent.current()).toBe(true)
    reads.clear()
    expect(recent.signal?.aborted).toBe(true)
    const newPage = reads.begin('page')
    expect(newPage.current()).toBe(true)
    reads.dispose()
    expect(newPage.current()).toBe(false)
    expect(reads.begin('page').current()).toBe(false)
  })

  it('invalidates cross-account results even with a slow native adapter or missing abort support', () => {
    let account = 'a'
    setAcademicAccount(account)
    const reads = createAcademicRequests(() => account)
    const first = reads.begin('term')
    account = 'b'
    expect(first.current()).toBe(false)
    expect(reads.begin('new').current()).toBe(false)
    setAcademicAccount(account)
    expect(first.signal?.aborted).toBe(true)
    vi.stubGlobal('AbortController', undefined)
    const second = reads.begin('term')
    expect(second.current()).toBe(true)
    expect(second.signal).toBeUndefined()
    setAcademicAccount('')
    setAcademicAccount(account)
    expect(second.current()).toBe(false)
    reads.dispose()
  })
})
