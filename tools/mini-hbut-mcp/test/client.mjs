import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

export const bundle = fileURLToPath(new URL('../dist/mini-hbut-mcp.mjs', import.meta.url))

export async function runClient({ args = ['--demo'], tokenFile, port, env }, run) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [bundle, ...args],
    env: {
      // 即使测试意外走入本地模式也不能使用本机真实配置。
      HBUT_LOCAL_AGENT_TOKEN_PATH: tokenFile ?? 'no-fixture',
      HBUT_HTTP_BRIDGE_PORT: String(port ?? 0),
      ...env,
    },
    stderr: 'pipe',
  })
  let stderr = ''
  transport.stderr.on('data', chunk => { stderr += chunk })
  const client = new Client({ name: 'mini-hbut-offline-test', version: '1.0.0' })
  const call = (name, input = {}, options = {}) => client.callTool({ name, arguments: input }, { timeout: 6500, ...options })
  const ok = async (name, input) => {
    const result = await call(name, input)
    assert.ok(!result.isError, result.content[0]?.text)
    assert.equal(result.content.length, 1)
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
    return result.structuredContent
  }
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    await run({ tools, call, ok, client })
  } finally {
    await client.close()
    assert.equal(stderr, '', '服务不应写诊断信息或用户数据到 stderr')
  }
}
