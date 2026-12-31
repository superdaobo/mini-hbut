import { expect, it } from 'vitest'
import { classifyScan } from './scanResult'

it('登录码只返回待确认字段，旧身份或损坏登录码不得预览', () => {
  const requestId = 'slr_' + 'A'.repeat(22)
  const code = 'B'.repeat(22)
  expect(classifyScan(`minihbut://school-login?request_id=${requestId}&code=${code}`))
    .toEqual({ kind: 'login', request: { requestId, code } })
  for (const v of ['minihbut://school-login?code=bad', 'minihbut://identity?handoff=secret', ' ', '\0']) {
    expect(classifyScan(v)).toEqual({ kind: 'invalid' })
  }
})

it('普通网址预览完整地址与域名，文本保留换行', () => {
  const text = 'https://example.org:8888/path?x=1#detail'
  expect(classifyScan(text)).toEqual({ kind: 'url', host: 'example.org:8888', text })
  expect(classifyScan(' HTTP://EXAMPLE.ORG ')).toMatchObject({ kind: 'url', host: 'example.org' })
  expect(classifyScan('图书馆\n二楼')).toEqual({ kind: 'text', text: '图书馆\n二楼' })
})

it.each(['javascript:alert(1)', 'data:text/html,abc', 'file:///etc', '//example.org', '<img src=x>',
  'https://school.test@other.test/', 'https://school.test/\u202eabc', 'https://bad host', 'https://'])
('内容不提供打开操作 %s', raw => expect(classifyScan(raw)).toEqual({ kind: 'text', text: raw }))
