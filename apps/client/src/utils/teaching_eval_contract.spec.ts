import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { BASE_MODULES } from '../config/dashboard_modules'
import { OFFICIAL_EVAL_URL } from '../features/academic/teachingEvaluation'
import { ensureLocaleMessages, messages } from './app_i18n'

const root = path.resolve(__dirname, '../..')
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')

describe('学生评教 (#439) 跨端契约', () => {
  it('账号入口、原生命令与权限保持可用', () => {
    expect(BASE_MODULES.find(entry => entry.id === 'teaching_eval')).toMatchObject({
      name: 'home.module.teaching_eval', available: true, requiresLogin: true
    })
    const capability = JSON.parse(read('src-tauri/capabilities/main.json'))
    for (const verb of ['list', 'form', 'submit']) {
      expect(capability.permissions).toContain('allow-teaching-eval-' + verb)
      expect(read('src-tauri/src/lib.rs')).toContain('transport::tauri::teaching_eval::teaching_eval_' + verb)
    }
  })

  it('所有状态与错误在三种语言下均有文案', async () => {
    const status = ['pending', 'done', 'unknown', 'paused', 'closed', 'upcoming', 'unrated', 'draft', 'reviewing', 'submitted']
    const errors = ['need_login', 'denied', 'unavailable', 'invalid_response', 'session_changed', 'not_found', 'client_only', 'open']
    for (const locale of ['zh-CN', 'en', 'ja'] as const) {
      await ensureLocaleMessages(locale)
      for (const key of [...status.map(s => 'eval.status.' + s), ...errors.map(s => 'eval.error.' + s)]) {
        expect(messages[locale][key]?.trim(), locale + ' ' + key).toBeTruthy()
      }
    }
  })

  it('协议、官方入口与旧命令的安全行为有记录', () => {
    const doc = read('../../docs/protocol/teaching-eval.md')
    expect(doc).toContain('#439')
    expect(doc).toContain(OFFICIAL_EVAL_URL)
    expect(doc).toContain('protocol_ready')
    expect(doc).toContain('teaching_eval_submit')
    expect(doc).toContain('official_required')
  })
})
