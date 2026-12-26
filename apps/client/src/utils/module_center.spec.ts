import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MODULE_CENTER,
  buildModuleCenterCards,
  normalizeModuleCenterChannel
} from './module_center'

describe('module center cards', () => {
  it('returns no modules when cloud data is absent or empty', () => {
    expect(DEFAULT_MODULE_CENTER.modules).toEqual([])
    expect(buildModuleCenterCards({ channel: 'main' })).toEqual([])
    expect(
      buildModuleCenterCards({
        channel: 'main',
        configuredModules: [],
        catalogModules: []
      })
    ).toEqual([])
  })

  it('returns only cloud-configured games in their configured order', () => {
    const cards = buildModuleCenterCards({
      channel: 'main',
      configuredModules: [
        { id: 'hbut_gomoku', name: '湖工五子棋', order: 2 },
        { id: 'hecheng_hugongda', name: '合成湖工大', order: 1 }
      ]
    })

    expect(cards.map((item) => item.id)).toEqual(['hecheng_hugongda', 'hbut_gomoku'])
    expect(cards.map((item) => item.order)).toEqual([1, 2])
  })

  it('merges cloud catalog metadata into configured games', () => {
    const cards = buildModuleCenterCards({
      channel: 'main',
      configuredModules: [
        { id: 'hecheng_hugongda', name: '云端名称', order: 1 }
      ],
      catalogModules: [
        {
          id: 'hecheng_hugongda',
          name: 'catalog 名称',
          manifest_url: 'https://example.com/modules/main/hecheng_hugongda/manifest.json',
          order: 1
        }
      ]
    })

    expect(cards.map((item) => item.id)).toEqual(['hecheng_hugongda'])
    expect(cards[0].name).toBe('云端名称')
    expect(cards[0].manifest_url).toBe(
      'https://example.com/modules/main/hecheng_hugongda/manifest.json'
    )
  })

  it('adds cloud catalog modules that are not present in the configured list', () => {
    const cards = buildModuleCenterCards({
      channel: 'main',
      catalogModules: [
        { id: 'hbut_stack', name: '湖工叠塔', order: 9 },
        { id: 'hbut_parking', name: '湖工挪车', order: 10 }
      ]
    })

    expect(cards.map((item) => item.id)).toEqual(['hbut_stack', 'hbut_parking'])
    expect(cards[0].manifest_url).toBe(
      'https://hbut.6661111.xyz/modules/main/hbut_stack/manifest.json'
    )
  })

  it('preserves configured internal modules alongside configured remote modules', () => {
    const cards = buildModuleCenterCards({
      channel: 'main',
      configuredModules: [
        {
          id: 'shuake',
          name: '学习记录',
          kind: 'internal',
          view: 'more_shuake',
          key_required: true,
          order: 1
        },
        {
          id: 'hecheng_hugongda',
          name: '合成湖工大',
          order: 2
        }
      ],
      catalogModules: [
        {
          id: 'hecheng_hugongda',
          name: '合成湖工大',
          manifest_url: 'https://example.com/modules/main/hecheng_hugongda/manifest.json',
          order: 2
        }
      ]
    })

    expect(cards.map((item) => item.id)).toEqual(['shuake', 'hecheng_hugongda'])
    expect(cards[0]).toMatchObject({
      id: 'shuake',
      kind: 'internal',
      view: 'more_shuake',
      key_required: true,
      manifest_url: ''
    })
    expect(cards.find((item) => item.id === 'hecheng_hugongda')?.manifest_url).toBe(
      'https://example.com/modules/main/hecheng_hugongda/manifest.json'
    )
  })

  it('normalizes unsupported module center channels to main', () => {
    expect(normalizeModuleCenterChannel('latest')).toBe('latest')
    expect(normalizeModuleCenterChannel('unknown')).toBe('main')
  })
})
