import { describe, expect, it } from 'vitest'
import { moduleOriginForLog, sanitizeModuleLaunchUrl } from './launch_url'

describe('public module launch addresses', () => {
  it.each([
    ['index.html?StUDent%5FId=a&theme=dark&studentId=b&player_name=c', 'index.html?theme=dark'],
    ['https://example.org/?ticket=old&gpt=old&major=math&class_name=1', 'https://example.org/'],
    ['http://localhost:4398/a#/?className=one&entry=home', 'http://localhost:4398/a#/?entry=home'],
    ['tauri://localhost/p?x=1#player_name=person&student_id=1', 'tauri://localhost/p?x=1'],
    ['index.html?player_name=a&sideless=a%20b%2Bc&x=2#intro', 'index.html?sideless=a%20b%2Bc&x=2#intro'],
    ['https://example.org/?sig=a%20b%2Bc&x&x=2#before', 'https://example.org/?sig=a%20b%2Bc&x&x=2#before'],
    ['https://user@example.org/x', ''],
    ['javascript:void(0)', ''],
    ['data:text/plain,hello', ''],
    ['https://[invalid', '']
  ])('cleans stale context without re-encoding the rest of %s', (input, output) => {
    expect(sanitizeModuleLaunchUrl(input)).toBe(output)
    expect(sanitizeModuleLaunchUrl(output)).toBe(output)
  })

  it('keeps user data, tickets and query parameters out of diagnostic origins', () => {
    expect(moduleOriginForLog('https://example.org/game/abc?gpt=test#player_name=other')).toBe('https://example.org')
    expect(moduleOriginForLog('/relative?gpt=test')).toBe('')
  })
})
