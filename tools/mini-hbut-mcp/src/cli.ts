import { resolve } from 'node:path'
import type { Options } from './model'

const help = [
  'Mini-HBUT 日程 MCP',
  '  node mini-hbut-mcp.mjs --demo                 仅用模拟课表和排考',
  '  node mini-hbut-mcp.mjs --local                只读本机已登录账号的教务缓存',
  '  加 --with-locations 可把教室和考场提供给 AI 客户端。',
  '  加 --print-config codex、--print-config claude 或 --print-config cursor 仅打印配置。',
  '  例  node mini-hbut-mcp.mjs --demo --print-config codex',
  '  请勿向 AI 发送令牌、账号或密码。本机模式的查询结果可能被客户端发给云端模型。',
].join('\n')

// 只有独立的配置输出命令才写普通文本，stdio 服务的 stdout 留给 MCP。
function printConfig(client: string, options: Options) {
  const path = (value: string) => process.platform === 'win32' ? value.replaceAll('\\', '/') : value
  const command = path(process.execPath)
  const args = [path(resolve(process.argv[1])), '--' + options.mode]
  if (options.locations) args.push('--with-locations')
  if (client === 'codex') {
    console.log([
      '[mcp_servers.mini-hbut]',
      'command = ' + JSON.stringify(command),
      'args = ' + JSON.stringify(args),
      'default_tools_approval_mode = "prompt"',
    ].join('\n'))
  } else if (client === 'claude' || client === 'cursor') {
    console.log(JSON.stringify({ mcpServers: { 'mini-hbut': { command, args } } }, null, 2))
  } else {
    console.error(help)
    process.exitCode = 2
  }
}

export function parseOptions(args: string[]): Options | null {
  if (args.length === 1 && args[0] === '--help') {
    console.log(help)
    return null
  }
  const index = args.indexOf('--print-config')
  const flags = index === -1 ? args : args.filter((_, i) => i !== index && i !== index + 1)
  const modes = flags.filter(arg => arg === '--local' || arg === '--demo')
  if (modes.length !== 1 || flags.some(arg => !['--local', '--demo', '--with-locations'].includes(arg))) {
    console.error(help)
    process.exitCode = 2
    return null
  }
  const options: Options = { mode: modes[0] === '--local' ? 'local' : 'demo', locations: flags.includes('--with-locations') }
  if (index === -1) return options
  printConfig(args[index + 1], options)
  return null
}
