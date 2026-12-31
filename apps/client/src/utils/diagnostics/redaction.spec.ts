import { describe, expect, it } from 'vitest'
import { redactDiagnostic, redactText, safePath } from './redaction'

describe('诊断脱敏精确收敛 (#1574)', () => {
  it('保留业务错误码，同时对敏感键、票据字段与非错误码形状的 code 继续脱敏', () => {
    const out = redactDiagnostic({
      code: 'WIDGET_ERR_01',
      okCode: { code: 'PARSE_FAILED', low: 'sync_failed', result: '00000', numeric: 0 },
      oauth: { code: '0123456789abcdef0123456789abcdef' },
      verification: { code: '482910' },
      password: 'p', passwd: 'p', cookie: 'c', authorization: 'a', token: 't', secret: 's',
      enc: 'e', fidEnc: 'f', mAppIdEnc: 'm', seatIdEnc: 's', ticket: 'tk'
    }) as Record<string, any>

    expect(out.code).toBe('WIDGET_ERR_01')
    expect(out.okCode).toEqual({ code: 'PARSE_FAILED', low: 'sync_failed', result: '00000', numeric: 0 })
    expect(out.oauth.code).toBe('***')
    expect(out.verification.code).toBe('***')
    for (const key of ['password', 'passwd', 'cookie', 'authorization', 'token', 'secret', 'enc', 'fidEnc', 'mAppIdEnc', 'seatIdEnc', 'ticket']) {
      expect(out[key]).toBe('***')
    }
  })

  it('在字符串 code=... 中保留蛇形错误码，但继续打码 OAuth code 与 PRIVATE', () => {
    expect(redactText('widget failed: code=WIDGET_ERR_01; error_code=PARSE_FAILED')).toBe('widget failed: code=WIDGET_ERR_01; error_code=PARSE_FAILED')
    expect(redactText('code=WIDGET_ERR_01 failed on semester 2026-2027-1')).toBe('code=WIDGET_ERR_01 failed on semester 2026-2027-1')
    expect(redactText('{"code":"WIDGET_ERR_01","other":"keep"}')).toBe('{"code":"WIDGET_ERR_01","other":"keep"}')
    expect(redactText('code=PRIVATE')).toBe('code=***')
    expect(redactText('"code":"PRIVATE"')).toBe('"code":***')
    expect(redactText('https://auth.example/callback?code=PRIVATE&state=xyz')).not.toContain('PRIVATE')
    expect(redactText('GET /callback?code=PRIVATE')).not.toContain('PRIVATE')
    expect(redactText('GET /list?arbitrary=PRIVATE')).not.toContain('PRIVATE')
  })

  it('保留合法学期，同时脱敏同一字符串或缓存 key 中的完整学号', () => {
    expect(redactText('当前学期 2026-2027-1，备选 2025-2026-2')).toBe('当前学期 2026-2027-1，备选 2025-2026-2')
    expect(redactDiagnostic({ semester: '2026-2027-1' })).toEqual({ semester: '2026-2027-1' })
    const out = redactDiagnostic({
      key: 'schedule:25101234567:2026-2027-1',
      keys: ['grades:25101234567:2026-2027-1', 'cache:2026-2027-1'],
      message: 'key=schedule:25101234567:2026-2027-1'
    }) as Record<string, any>
    expect(out.key).toBe('schedule:2510***:2026-2027-1')
    expect(out.keys).toEqual(['grades:2510***:2026-2027-1', 'cache:2026-2027-1'])
    expect(out.message).toBe('key=schedule:2510***:2026-2027-1')
    expect(redactText('学期 2026-2028-1 不合法')).toContain('2026***')
  })

  it('不误伤 age_ms、duration_ms 与 JSON 中的毫秒数值，并防止 KV 正则吞掉相邻字段', () => {
    const out = redactDiagnostic({ age_ms: 2072333, duration_ms: 86400000, nested: { age_ms: 1798291123456 } }) as Record<string, any>
    expect(out).toEqual({ age_ms: 2072333, duration_ms: 86400000, nested: { age_ms: 1798291123456 } })
    expect(redactText('{"age_ms":2072333,"semester":"2026-2027-1"}')).toBe('{"age_ms":2072333,"semester":"2026-2027-1"}')
    expect(redactText('{"age_ms":1798291123456,"token":"abc","other":"keep"}')).toBe('{"age_ms":1798291123456,"token":***,"other":"keep"}')
    expect(redactText('token=abc age_ms=2072333 duration_ms=1500')).toBe('token=*** age_ms=2072333 duration_ms=1500')
    expect(redactText('age_ms=2072333&duration_ms=86400000')).toBe('age_ms=2072333&duration_ms=86400000')
    expect(redactText('耗时 2072333 ms')).toBe('耗时 2072333 ms')
  })

  it('继续打码完整学号、带前缀/分隔符学号、epoch 形状学号与 KV 中的敏感长文本', () => {
    expect(redactText('时间戳 1766777400；学号 1766777400')).toBe('时间戳 1766777400；学号 1766***')
    expect(redactDiagnostic({ studentId: '25101234567', student_id: '2510123456', 学号: '25101234567' })).toEqual({
      studentId: '2510***', student_id: '2510***', 学号: '2510***'
    })
    expect(redactText('hbut_25101234567 和 2510 1234 567')).toBe('2510*** 和 2510***')
    expect(redactText('password=multiple PRIVATE words;next=1')).toBe('password=***;next=1')
  })

  it('保留 #1576 failure_reason 与 command 的可读上下文，但其中的学号、密码、Cookie 仍脱敏', () => {
    const out = redactDiagnostic({
      failure_reason: 'sync_grades 超时（已等待 2072333 ms），学期 2026-2027-1，cookie=SESSION_PRIVATE password=secret-pass',
      command: 'sync_grades'
    }) as Record<string, any>
    expect(out.command).toBe('sync_grades')
    expect(out.failure_reason).toContain('sync_grades 超时')
    expect(out.failure_reason).toContain('2026-2027-1')
    expect(out.failure_reason).not.toContain('SESSION_PRIVATE')
    expect(out.failure_reason).not.toContain('secret-pass')

    const withId = redactDiagnostic({ failure_reason: '学号 25101234567 登录失败，请检查 password=abc123' }) as Record<string, any>
    expect(withId.failure_reason).toContain('2510***')
    expect(withId.failure_reason).toContain('登录失败')
    expect(withId.failure_reason).not.toContain('25101234567')
    expect(withId.failure_reason).not.toContain('abc123')
  })

  it('safePath 保留白名单内部协议的 host 与 pathname，剥离 userinfo、query、fragment 并降级未知协议', () => {
    expect(safePath('ipc://localhost/sync_grades')).toBe('ipc://localhost/sync_grades')
    expect(safePath('ipc://localhost/sync_grades?token=SECRET&code=PRIVATE#frag')).toBe('ipc://localhost/sync_grades')
    expect(safePath('ipc://user:pass@localhost/sync_grades?token=SECRET')).toBe('ipc://localhost/sync_grades')
    expect(safePath('asset://localhost/_assets/logo.png?v=1#icon')).toBe('asset://localhost/_assets/logo.png')
    expect(safePath('capacitor://localhost/app/index.html')).toBe('capacitor://localhost/app/index.html')
    expect(safePath('minihbut://identity/callback?code=PRIVATE&state=xyz')).toBe('minihbut://identity/callback')
    expect(safePath('ipc://localhost/user/2510123456')).toBe('ipc://localhost/user/2510***')
    expect(safePath('javascript:alert(1)')).toBe('[url]')
    expect(safePath('file:///C:/Users/yangd/secret.txt')).toBe('[url]')
    expect(safePath('custom://host/path?token=SECRET')).toBe('[url]')
    expect(safePath('https://user:pass@example.test/p?code=x#token')).toBe('https://example.test/p')
    expect(redactText('ipc://localhost/sync_grades?token=SECRET')).toBe('ipc://localhost/sync_grades')
  })
})
