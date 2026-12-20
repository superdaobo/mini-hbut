import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (relativePath: string) =>
  readFileSync(new URL(`../../${relativePath}`, import.meta.url), 'utf8')
const readTree = (relativePath: string) => {
  const root = path.join(process.cwd(), relativePath)
  if (!existsSync(root)) return ''
  const files: string[] = []
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name)
      if (entry.isDirectory()) walk(absolute)
      else if (entry.isFile() && entry.name.endsWith('.rs')) files.push(absolute)
    }
  }
  walk(root)
  return files.sort().map((file) => readFileSync(file, 'utf8')).join('\n')
}

describe('chaoxing SSO session layer contract (#324-#326)', () => {
  it('exposes unified SSO module with cache, silent relogin and diagnostics', () => {
    const sso = read('src-tauri/crates/mini-hbut-core/src/modules/chaoxing_sso.rs')
    const session = read('src-tauri/crates/mini-hbut-core/src/http_client/session.rs')
    const classMod =
      read('src-tauri/crates/mini-hbut-core/src/modules/chaoxing_class.rs') +
      '\n' +
      readTree('src-tauri/crates/mini-hbut-core/src/modules/chaoxing_class')

    expect(sso).toContain('ensure_chaoxing_sso')
    expect(sso).toContain('preheat_after_portal_login')
    expect(sso).toContain('SSO_TTL')
    expect(sso).toContain('try_silent_portal_relogin')
    expect(sso).toContain('persist_diag')
    expect(sso).toContain('invalidate_sso_cache')
    // 禁止 diag/JSON 输出明文 password 字段（#367 允许 portal_password 选项字段名）
    expect(sso).not.toMatch(/"password"\s*:/)
    expect(sso).toContain('portal_password')
    expect(sso).toContain('hydrate_session_cookies_from_store')
    expect(sso).toContain('pwd_len')

    // TGT 失效不在 bridge 内立刻清登录，留给统一层静默续期
    expect(session).toContain('交由 chaoxing_sso 统一层尝试静默重登')

    // 班级模块走统一层，不再 force 全量课程
    expect(classMod).toContain('ensure_chaoxing_sso')
    expect(classMod).toContain('portal_password')
    expect(classMod).not.toContain('chaoxing_fetch_courses(client')
  })
})
