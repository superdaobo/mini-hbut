import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'

// 部署时只需 Node 和这个单文件，不通过 npx 在每次调用时安装第三方依赖。
const { metafile } = await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: 'dist/mini-hbut-mcp.mjs',
  metafile: true,
  legalComments: 'inline',
})

const dependencies = new Set(Object.keys(metafile.outputs['dist/mini-hbut-mcp.mjs'].inputs)
  .map(path => path.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]).filter(Boolean))
const licenses = []
for (const name of [...dependencies].sort()) {
  const dir = 'node_modules/' + name
  const pkg = JSON.parse(await readFile(dir + '/package.json', 'utf8'))
  const license = await readFile(dir + '/LICENSE', 'utf8')
  licenses.push(name + ' ' + pkg.version + '\n\n' + license)
}
await writeFile('dist/THIRD-PARTY-NOTICES.txt', licenses.join('\n\n---\n\n'))

if (process.argv.includes('--test')) {
  await build({
    entryPoints: ['test/calendar.test.ts'], outfile: 'dist/calendar.test.mjs',
    bundle: true, platform: 'node', target: 'node22', format: 'esm',
  })
}
