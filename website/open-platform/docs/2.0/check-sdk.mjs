// 从消费工程解析已安装的候选包，防止误用仓库源码或全局安装。
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(process.argv[2] ?? '.')
const consumer = createRequire(resolve(root, 'package.json'))
const name = '@mini-hbut/campus-sdk'
const pkg = resolve(root, 'node_modules', name)
const manifest = JSON.parse(await readFile(resolve(pkg, 'package.json'), 'utf8'))
assert.equal(manifest.name, name)
assert.equal(manifest.version, '2.0.0-rc.1')
for (const [suffix, file] of [['', 'browser'], ['/browser', 'browser'], ['/server', 'server']]) {
  const entry = consumer.resolve(name + suffix)
  assert.equal(entry, resolve(pkg, 'src', file + '.js'))
  const types = manifest.exports['.' + suffix].types
  assert.equal(resolve(pkg, types), resolve(pkg, 'src', file + '.d.ts'))
  await readFile(resolve(pkg, types))
  const sdk = await import(pathToFileURL(entry))
  if (file === 'server') {
    assert.equal(typeof sdk.createNodeAuth, 'function')
    assert.equal(typeof sdk.createCampusAuth, 'function')
  } else {
    const client = sdk.createMiniHbutClient()
    for (const fn of ['init', 'login', 'getSession', 'heartbeat', 'logout', 'destroy']) {
      assert.equal(typeof client[fn], 'function')
    }
    client.destroy()
  }
}
for (const [file, fn] of [['server', 'start'], ['function', 'handler']]) {
  const template = await import(pathToFileURL(resolve(pkg, 'examples/node', file + '.js')))
  assert.equal(typeof template[fn], 'function')
}
console.log('OK', name, manifest.version, 'browser / server / types / service / handler')
