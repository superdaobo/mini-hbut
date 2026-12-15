import { describe, expect, it } from 'vitest'
import { demoDormPath, dormNodes, dormTree } from './dormTree'

const label = (n: string) => 'F' + n
const dataset = (floors: unknown[]) => [{ value: 0, children: [{ value: 'b', children: floors }] }]
const rooms = (labels: string[]) => labels.map((label, i) => ({ label: label + '房间', value: i }))

describe('dormitory dataset', () => {
  it('matches only rooms present on the corresponding AC floor, including numeric zero', () => {
    const input = dataset([
      { value: 7, label: '空调3层', children: rooms(['1301', '6302', '303', '1304', '1304']) },
      { value: 6, label: '照明3层', children: rooms(['301', '302', '303', '304', '305']) },
      { value: 8, label: '普通', children: rooms(['10']) }
    ])
    const before = JSON.stringify(input)
    const tree = dormTree(input, label)
    const path = demoDormPath(tree)
    expect(path).toEqual(['0', 'b', 'merged_3_6_7', '1'])
    const nodes = dormNodes(tree, path)
    expect(nodes.room?.acRoom).toBe('1')
    expect(nodes.level?.children.map(room => room.acRoom)).toEqual(['0', '1', '2', undefined, undefined])
    expect(nodes.building?.children.map(item => item.label)).toEqual(['F3', '普通'])
    expect(JSON.stringify(input)).toBe(before)
  })

  it('preserves single-meter floors, discards malformed branches and rejects incomplete paths', () => {
    expect(dormTree({}, label)).toEqual([])
    const tree = dormTree(dataset([null, {}, { value: 0, label: '空调1层', children: rooms(['5']) }]), label)
    expect(demoDormPath(tree)).toEqual(['0', 'b', 'merged_1__0', '0'])
    expect(dormNodes(tree, ['0', 'b', 'merged_1__0']).room).toBeUndefined()
    expect(dormNodes(tree, ['0', 'b', 'merged_1__0', '1']).room).toBeUndefined()
    expect(demoDormPath([])).toEqual([])
  })
})
