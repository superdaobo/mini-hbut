import { readFileSync } from 'node:fs'
import { metrics, parseRows, summary } from './metrics.mjs'

const files = process.argv.slice(2)
if (!files.length) files.push('docs/validation/interaction-4fd3c025b.jsonl')
const [before, after] = files.map(file => summary(parseRows(readFileSync(file, 'utf8'))))
if (after && (after.length !== before.length ||
    before.some((row, i) => after[i].scenario !== row.scenario || after[i].n !== row.n))) {
  throw Error('对照组场景或样本数不一致')
}

console.log(['scenario', 'n', ...metrics].join('\t'))
for (const [i, row] of before.entries()) {
  const pairs = metrics.map(key => row[key].map((value, j) => {
    if (value === null) return '-'
    return after ? after[i][key][j] - value : value
  }).join('/'))
  console.log([row.scenario, row.n, ...pairs].join('\t'))
}
