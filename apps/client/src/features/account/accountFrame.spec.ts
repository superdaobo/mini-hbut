import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

// 运行原生插件实际注入的脚本，避免用预置的主窗口标记掩盖 iOS 空路径。
const rust = readFileSync('src-tauri/src/account.rs', 'utf8')
const source = rust.match(/let script = format!\(\s*r#"([\s\S]*?)"#/)![1]

function injected(address: string, child = false, label = 'main', view = 'main', debug = false) {
  const window = { top: {} as unknown, __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label }, currentWebview: { label: view } }
  } }
  if (!child) window.top = window
  const script = source.replace('{}', String(debug)).replace('{}', 'fixture')
    .replace(/\{\{/g, '{').replace(/\}\}/g, '}')
  runInNewContext(script, { window, location: new URL(address) }, { timeout: 1000 })
  return Object.prototype.hasOwnProperty.call(window, '__HBUT_ACCOUNT_FRAME__')
}

describe('本人操作的主窗口边界', () => {
  it.each(['tauri://localhost', 'tauri://localhost#me', 'tauri://localhost/',
    'tauri://localhost/index.html', 'http://tauri.localhost/', 'https://tauri.localhost/'])(
    '正式包主窗口 %s 可取得标记', url => expect(injected(url)).toBe(true)
  )
  it('拒绝子窗口、嵌入页、其他文件和非本地来源', () => {
    const main = 'tauri://localhost'
    expect(injected(main, true)).toBe(false)
    expect(injected(main, false, 'app')).toBe(false)
    expect(injected(main, false, 'main', 'other')).toBe(false)
    for (const url of ['https://example.invalid/', 'tauri://localhost/other.html',
      'tauri://localhost:8000', 'tauri://localhost.invalid', 'tauri://user@localhost',
      'http://localhost:5173/', 'http://127.0.0.1:5173/']) expect(injected(url)).toBe(false)
    expect(injected('http://127.0.0.1:5173/', false, 'main', 'main', true)).toBe(true)
  })
})
