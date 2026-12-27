// Non-runtime, offline release check. No second mutable catalog in the SDK.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const backend = process.argv[2]
if (!backend) throw new Error('Usage: node tests/arcade-contract-crosscheck.mjs <OCR-services checkout>')
const doc = readFileSync(resolve(root, 'docs/game-platform/game-registry.md'), 'utf8')
const block = /<!-- arcade-contracts:v1 -->\s*```json\s*([\s\S]*?)\s*```\s*<!-- \/arcade-contracts:v1 -->/.exec(doc)
assert.ok(block, 'Missing arcade contract block in game-registry.md')
const expected = JSON.parse(block[1])
// Read ONLY the requested registry from the requested local checkout. No DB, network, or writes.
const extract = `
import json
from modules.game_platform.registry import list_games
out = []
for g in list_games(include_disabled=False):
    if g.game_id == 'hbut_monopoly':
        continue
    snap = g.public_snapshot()
    snap.pop('min_client_version')
    snap.update(order=g.order, extra_schema=g.extra_schema, economy_enabled=g.economy_enabled)
    out.append(snap)
print(json.dumps(out, ensure_ascii=True))
`
const run = spawnSync(process.env.PYTHON || 'python', ['-B', '-c', extract], {
  cwd: resolve(backend), encoding: 'utf8', timeout: 10000, windowsHide: true
})
if (run.status !== 0) throw new Error('Cannot read the OCR registry: ' + (run.error?.message || run.stderr))
assert.deepEqual(JSON.parse(run.stdout), expected, 'OCR registry differs from the frozen contract')
for (const entry of expected) {
  const m = JSON.parse(readFileSync(resolve(root, 'website/modules-src', entry.game_id, 'module.json'), 'utf8'))
  assert.equal(m.order, entry.order)
  assert.equal(m.id, entry.game_id)
  if (entry.order >= 12) assert.deepEqual(m.arcade_contract, entry)
}
console.log('Cross-check OK: ' + expected.length + ' identical registry declarations; 2 new self-describing manifests')
