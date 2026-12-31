// 构建经过人工选择的既有第一方游戏，不复制/重写游戏逻辑。
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GAMES } from './game-proxy.js'

const sdkRoot = fileURLToPath(new URL('../', import.meta.url))
const outRoot = resolve(process.env.PLAYGROUND_GAMES_DIST || resolve(sdkRoot, 'games-dist'))
const args = process.argv.slice(2)
const ids = args.length ? args : ['hbut_stack']
if (new Set(ids).size !== ids.length || ids.some(id => !Object.hasOwn(GAMES, id))) throw new Error('Select an approved V2 game ID')
const npmExec = process.env.npm_execpath
if (!npmExec) throw new Error('Use npm run build:games -- <game_id>')
mkdirSync(outRoot, { recursive: true })
async function runNpm(cwd, command) {
  await new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, [npmExec, ...command], { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    child.stdout.pipe(process.stdout); child.stderr.pipe(process.stderr)
    const timer = setTimeout(() => { child.kill(); reject(new Error('Game build timed out')) }, 60000)
    child.once('error', error => { clearTimeout(timer); reject(error) })
    child.once('close', status => { clearTimeout(timer); status === 0 ? resolveRun() : reject(new Error('Game build exited ' + status)) })
  })
}
for (const id of ids) {
  const project = resolve(sdkRoot, '../modules-src', id, 'project')
  const dest = resolve(outRoot, id)
  if (existsSync(dest)) throw new Error('Build output already exists; choose a separate clean build checkout for release')
  for (const command of [['ci', '--no-audit', '--no-fund'], ['run', 'build', '--', '--outDir', dest]]) {
    await runNpm(project, command)
  }
  if (!existsSync(resolve(dest, 'index.html'))) throw new Error('Game build did not produce index.html: ' + id)
}
