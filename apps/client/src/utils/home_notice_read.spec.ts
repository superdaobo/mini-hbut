import { describe, expect, it } from 'vitest'
import { buildHomeNoticeEntries } from './home_notice_center'
import { createHomeNoticeReads, findOpenedHomeNotice, homeNoticeFingerprint, HOME_NOTICE_READ_KEY } from './home_notice_read'

function memory() {
  const map = new Map<string, string>()
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) } }
}
const raw = { id: 'release', title: '通知', updated_at: '2026-01-01', summary: '摘要', content: '正文' }
const entry = (value: Record<string, unknown>) => buildHomeNoticeEntries({ list: [value] })[0]

describe('普通已读与强确认隔离', () => {
  it('只浏览列表不写；单条后其他仍未读；全部已读可恢复；不会确认强提醒', () => {
    const db = memory()
    db.setItem('hbu_announcement_confirmed', '["existing"]')
    const reads = createHomeNoticeReads(() => db)
    const other = { ...raw, id: 'blocking', require_confirm: true }
    const versions = [homeNoticeFingerprint(entry(raw)), homeNoticeFingerprint(entry(other))]
    reads.setVisible(versions)
    expect(versions.map(reads.has)).toEqual([false, false])
    expect(db.getItem(HOME_NOTICE_READ_KEY)).toBeNull()
    reads.mark([versions[0]])
    expect(versions.map(reads.has)).toEqual([true, false])
    reads.mark(versions)
    expect(versions.map(createHomeNoticeReads(() => db).has)).toEqual([true, true])
    expect(db.getItem('hbu_announcement_confirmed')).toBe('["existing"]')
  })

  it('相同 ID/时间但正文或摘要更新之后再次未读，独立时间和新 ID 均能触发', () => {
    const original = homeNoticeFingerprint(entry(raw))
    expect(original.startsWith('id:release::2026-01-01::')).toBe(true)
    expect(homeNoticeFingerprint(entry({ ...raw }))).toBe(original)
    for (const change of [{ content: '新版' }, { summary: '新摘要' }, { updated_at: '2026-01-02' }, { id: 'new' }]) {
      expect(homeNoticeFingerprint(entry({ ...raw, ...change }))).not.toBe(original)
    }
    const long = '甲'.repeat(10000)
    expect(homeNoticeFingerprint(entry({ ...raw, content: long + 'A' }))).not.toBe(homeNoticeFingerprint(entry({ ...raw, content: long + 'B' })))
  })

  it('搜索副本使用列表中的真实版本：即使索引填充摘要也能标记，但旧正文不会误读新版', () => {
    const one = entry({ title: '无 ID', content: '# 无 ID\n消息' })
    const two = entry(raw)
    const list = [one, two]
    expect(findOpenedHomeNotice(list, { ...one.raw, summary: '索引补充摘要' })).toBe(one)
    expect(findOpenedHomeNotice(list, raw)).toBe(two)
    expect(findOpenedHomeNotice(list, { ...raw, content: '上一个版本' })).toBeUndefined()
    expect(findOpenedHomeNotice(list, null)).toBeUndefined()
  })

  it('500 条 FIFO 去重落盘；一次全读超过 500 条，当屏也立即全清', () => {
    const db = memory()
    const reads = createHomeNoticeReads(() => db)
    const all = Array.from({ length: 503 }, (_, i) => 'f-' + i)
    reads.setVisible(all); reads.mark(all); reads.mark([all[502]])
    expect(all.every(reads.has)).toBe(true)
    expect(JSON.parse(db.getItem(HOME_NOTICE_READ_KEY)!)).toEqual(all.slice(-500))
    expect(createHomeNoticeReads(() => db).has(all[0])).toBe(false)
  })

  it('损坏、禁用或超额存储不影响本页操作', () => {
    const db = memory()
    db.setItem(HOME_NOTICE_READ_KEY, '{invalid')
    const first = createHomeNoticeReads(() => db)
    first.setVisible(['a']); first.mark(['a'])
    expect(first.has('a')).toBe(true)
    const blocked = createHomeNoticeReads(() => { throw new Error('storage denied') })
    blocked.setVisible(['one', 'two']); blocked.mark(['two']); blocked.refresh()
    expect(blocked.has('two')).toBe(true)
    expect(blocked.has('one')).toBe(false)
  })

  it('两个窗口顺序标记不会覆盖对方刚写入的指纹', () => {
    const db = memory()
    const a = createHomeNoticeReads(() => db), b = createHomeNoticeReads(() => db)
    a.mark(['a']); b.mark(['b']); a.refresh()
    expect([a.has('a'), a.has('b'), b.has('a')]).toEqual([true, true, true])
  })
})
