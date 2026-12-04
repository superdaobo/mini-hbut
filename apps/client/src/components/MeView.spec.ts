import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = () => readFileSync(new URL('./MeView.vue', import.meta.url), 'utf8')
const zhMessages = () => readFileSync(new URL('../utils/i18n/messages/zh-CN.ts', import.meta.url), 'utf8')
const enMessages = () => readFileSync(new URL('../utils/i18n/messages/en.ts', import.meta.url), 'utf8')
const jaMessages = () => readFileSync(new URL('../utils/i18n/messages/ja.ts', import.meta.url), 'utf8')

describe('MeView account switch contract (#755)', () => {
  it('renders a 切换账号 entry in profile actions (hidden for demo sessions)', () => {
    const vue = source()

    expect(vue).toContain('@click="openAccountSwitch"')
    expect(vue).toContain('v-if="!isDemoSession"')
    expect(vue).toContain('class="btn-switch"')
  })

  it('loads the saved account list via list_saved_accounts invoke', () => {
    const vue = source()

    expect(vue).toContain("invokeNative('list_saved_accounts')")
    expect(vue).toContain('savedAccounts.value = Array.isArray(list) ? list : []')
  })

  it('switches accounts online (#1061) and emits account-switched with four-state result', () => {
    const vue = source()

    expect(vue).toContain("invokeNative('switch_active_account_online', {")
    expect(vue).toContain("emit('account-switched', {")
    expect(vue).toContain("normalizePortalAccountId(info?.student_id, role)")
    expect(vue).toContain("t('me.account.roleTeacher')")
    expect(vue).toContain("t('me.account.teacherId')")
    // 会话失效的账号禁止秒切，给出可读提示（#794 文案 t() 化后锚点同步更新）
    expect(vue).toContain("t('me.toast.sessionInvalid')")
    // #1061：只有在线就绪才提示成功，否则按原因提示需重登 / 缓存离线
    expect(vue).toContain("const onlineReady = info?.online_ready === true")
    expect(vue).toContain("tf('me.toast.switchNeedsLogin'")
    expect(vue).toContain("tf('me.toast.switchOffline'")
  })

  it('offers per-account delete but never for the current account', () => {
    const vue = source()

    expect(vue).toContain("invokeNative('delete_saved_account', {")
    expect(vue).toContain('v-if="!acc.is_current"')
    expect(vue).toContain('@click="removeAccount(acc)"')
    expect(vue).toContain('当前账号不可从弹层删除')
  })

  it('declares the account-switched emit in defineEmits', () => {
    const vue = source()

    expect(vue).toContain("'account-switched'")
  })
})

describe('MeView account switch modal title icon contract (#770)', () => {
  it('uses switch_account (in subset font) and never the non-existent swap_account', () => {
    const vue = source()

    // 回归：swap_account 不是 Material Symbols 官方图标，不在子集字体中，
    // ligature 无法解析会被浏览器渲染为普通文本（issue #770）
    // 只断言模板用法（带 class 前缀），避免误伤注释中的图标名说明
    expect(vue).not.toContain('account-switch-title-icon">swap_account<')
    // 标题图标必须是子集字体中已收录且语义匹配的 switch_account
    // （#794 文案 t() 化后标题文本改为插值，图标 ligature 锚点保持不变）
    expect(vue).toContain('material-symbols-outlined account-switch-title-icon">switch_account</span>')
  })
})

describe('MeView 开源说明富文本契约 (#862)', () => {
  it('通过真实 strong 节点强调感谢对象，不使用 v-html', () => {
    const vue = source()

    expect(vue).toContain("<strong>{{ t('me.opensource.thanksMiniHuGong.name') }}</strong>")
    expect(vue).toContain("<strong>{{ t('me.opensource.thanksFriends.name') }}</strong>")
    expect(vue).not.toContain('v-html="t(\'me.opensource')
  })

  it('三种语言的开源说明翻译值不再携带 strong 标签字面量', () => {
    for (const messages of [zhMessages(), enMessages(), jaMessages()]) {
      const openSourceBlock = messages.slice(
        messages.indexOf("'me.opensource.title'"),
        messages.indexOf("'me.sponsor.title'")
      )
      expect(openSourceBlock).not.toContain('<strong>')
      expect(openSourceBlock).not.toContain('</strong>')
    }
  })
})

describe('MeView 应用中心瓷砖与门禁契约 (#1408)', () => {
  it('将原「更多」瓷砖直接改为「应用中心」（app_center），并接入合规与角色门禁', () => {
    const vue = source()

    expect(vue).toContain("const handleOpenAppCenter = () => emit('navigate', 'app_center')")
    expect(vue).toContain("isViewAllowed('app_center', policySession())")
    expect(vue).toContain("isViewAllowedForRole('app_center', authStore.role)")
    expect(vue).toContain('v-if="showAppCenter"')
    expect(vue).toContain('@click="handleOpenAppCenter"')
    expect(vue).toContain("t('me.grid.appCenter')")

    // 旧「更多 -> more」入口已下线，不再误触自动进游乐场死循环
    expect(vue).not.toContain('handleOpenMore')
    expect(vue).not.toContain("t('me.grid.more')")

    expect(zhMessages()).toContain("'me.grid.appCenter': '应用中心'")
    expect(enMessages()).toContain("'me.grid.appCenter': 'App Center'")
    expect(jaMessages()).toContain("'me.grid.appCenter': 'アプリセンター'")
  })
})

