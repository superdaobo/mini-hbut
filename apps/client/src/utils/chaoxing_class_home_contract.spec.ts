import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { HOME_MODULE_ORDER_DEFAULT } from '../config/ui_settings'
import { buildHomeSearchSections } from './home_search'
import { readAppContractSources, readVueContractSource } from './contract_source_test'

const read = (relativePath: string) =>
  readFileSync(new URL(`../../${relativePath}`, import.meta.url), 'utf8')
const readTree = (relativePath: string, extensionPattern: RegExp) => {
  const root = path.join(process.cwd(), relativePath)
  if (!existsSync(root)) return ''
  const files: string[] = []
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name)
      if (entry.isDirectory()) walk(absolute)
      else if (entry.isFile() && extensionPattern.test(entry.name)) files.push(absolute)
    }
  }
  walk(root)
  return files.sort().map((file) => readFileSync(file, 'utf8')).join('\n')
}

describe('chaoxing_class home integration contract', () => {
  it('registers 资料分享 (chaoxing_class) module in layout, dashboard, app and icon map', () => {
    // #1021：首页模块表 / 分类表已抽到 config/dashboard_modules.ts，首页契约随之覆盖该文件
    const dashboard =
      readVueContractSource('src/components/Dashboard.vue') + '\n' + read('src/config/dashboard_modules.ts')
    const app = readAppContractSources() + '\n' + readTree('src/app', /\.(?:ts|vue)$/)
    const icon = read('src/components/icons/ThemeModuleIcon.vue')
    const view =
      readVueContractSource('src/components/ChaoxingClassView.vue') +
      '\n' +
      readTree('src/features/chaoxing', /\.(?:ts|vue)$/)
    const rustCoreMod = read('src-tauri/crates/mini-hbut-core/src/modules/mod.rs')
    const rustMod = read('src-tauri/src/modules/mod.rs')
    const rustLib =
      read('src-tauri/src/lib.rs') +
      '\n' +
      readTree('src-tauri/src/transport/tauri', /\.rs$/)
    const protocol = read('../../docs/chaoxing-protocol.md')

    expect(HOME_MODULE_ORDER_DEFAULT).toContain('chaoxing_class')
    expect(HOME_MODULE_ORDER_DEFAULT).toContain('chaoxing_hub')
    // i18n 迁移（#786）：baseModules 的 name 与分组 title 均存 i18n key
    expect(dashboard).toContain("{ id: 'chaoxing_class', name: 'home.module.chaoxing_class'")
    expect(dashboard).toContain("title: 'home.cat.chaoxing'")
    expect(dashboard).toContain("'chaoxing_class'")
    expect(app).toContain("const loadChaoxingClassView: Loader = () => import('../components/ChaoxingClassView.vue')")
    expect(app).toContain('chaoxing_class: loadChaoxingClassView')
    expect(app).toContain("'chaoxing_class'")
    expect(app).toContain("'chaoxing_hub'")
    expect(icon).toContain("chaoxing_class: 'menu_book'")
    expect(view).toContain("chaoxing_class_ensure_sso")
    expect(view).toContain("chaoxing_class_preview_invite")
    expect(view).toContain("chaoxing_class_accept_invite")
    expect(view).toContain("chaoxing_class_list_resources")
    // #360：配置驱动邀请码；新人欢迎入班，仅退课历史才 needsRejoin
    expect(view).toContain('getChaoxingClassConfig')
    expect(view).toContain('fetchRemoteConfig')
    expect(view).toContain('enterNotJoinedState')
    expect(view).toContain('needsRejoin')
    // #792 i18n：欢迎入班文案已迁移至 t('chaoxing.class.rejoin') 等 key，
    // 断言改为检查 i18n key 引用（字典 zh-CN/en 双侧补齐由 app_i18n.spec 保证）
    expect(view).toContain("t('chaoxing.class.rejoin')")
    expect(view).toContain("t('chaoxing.class.joinAndView')")
    expect(view).toContain("t('chaoxing.class.joinQuestion')")
    expect(view).toContain('rejoinOnNotJoined')
    expect(view).toContain("data-theme='graphite_night'")
    expect(view).toContain('html.dark')
    // #792 i18n：门户 SSO 文案迁移至 t('chaoxing.class.bootFirstSso')（zh-CN 字典保留「门户 SSO」原文）
    expect(view).toContain('bootFirstSso')
    expect(read('src/utils/i18n/messages/zh-CN.ts')).toContain('门户 SSO')
    expect(view).toContain('handleOpenFolder')
    expect(view).toContain('showPreviewModal')
    expect(view).not.toContain('get-preview-url') // 前端不直连
    // #792 i18n：官方预览文案迁移至 t('chaoxing.class.openOfficial') / previewKickerOfficial
    expect(view).toContain('openOfficial')
    expect(view).toContain('cx-nimbus-head')
    expect(view).toContain('filterChip')
    expect(view).toContain('thumbnail_url')
    expect(view).toContain('previewModalMode')
    expect(view).toContain('cx-preview-image')
    expect(view).toContain('switchMethod')
    expect(view).toContain('previewOpenMethods')
    expect(view).toContain('handlePreviewDownload')
    expect(rustCoreMod).toContain('pub mod chaoxing_class;')
    expect(rustCoreMod).toContain('pub mod chaoxing_sso;')
    expect(rustMod).toContain('chaoxing_class')
    expect(rustMod).toContain('chaoxing_sso')
    expect(rustLib).toContain('chaoxing_class_ensure_sso')
    expect(rustLib).toContain('chaoxing_class_accept_invite')
    expect(rustLib).toContain('spawn_chaoxing_sso_warmup')
    expect(rustLib).toContain('chaoxing_sso_get_diag')
    const classRs =
      read('src-tauri/crates/mini-hbut-core/src/modules/chaoxing_class.rs') +
      '\n' +
      readTree('src-tauri/crates/mini-hbut-core/src/modules/chaoxing_class', /\.rs$/)
    expect(classRs).toContain('get-preview-url')
    expect(classRs).toContain('tch-courseware')
    expect(classRs).toContain('getStudentCourseWareList')
    expect(classRs).toContain('thumbnail_url')
    expect(classRs).toContain('try_fetch_image_data_url')
    expect(classRs).toContain('preview_mode')
    expect(classRs).toContain('150_150c')
    expect(classRs).toContain('get_text_with_retry')
    expect(classRs).toContain('is_transient_reqwest_error')
    expect(classRs).toContain('membership')
    expect(classRs).toContain('infer_list_membership_from_html')
    expect(classRs).toContain('is_student_enrolled_in_clazz')
    expect(classRs).toContain('backclazzdata')
    expect(classRs).toContain('looks_like_not_joined_html')
    expect(classRs).toContain('resolve_membership')
    expect(view).toContain('loadSeq')
    expect(view).toContain('retryLoad')
    // #351：热路径 last-class 秒开壳 + 并行 SSO；冷路径明确 loading；keep-alive 补票
    expect(view).toContain('ssoPromise')
    expect(view).toContain('syncMaterials')
    expect(view).toContain('bootFirstSso')
    expect(rustLib).toContain('keep-alive 学习通补票')
    expect(rustLib).toContain('spawn_chaoxing_sso_warmup')
    const remote =
      read('src/utils/remote_config.ts') + '\n' + read('src/utils/remote_config_defaults.ts')
    expect(remote).toContain('chaoxing_class')
    expect(remote).toContain('getChaoxingClassConfig')
    expect(remote).toContain("invite_code: '18853572'")
    expect(remote).toContain('persistChaoxingInviteCode')
    expect(remote).toContain('DEFAULT_CHAOXING_INVITE_CODE')
    const configEditor = read('src/components/ConfigEditor.vue')
    expect(configEditor).toContain('学习通资料库')
    expect(configEditor).toContain('chaoxing_class')
    expect(configEditor).toContain('invite_code')
    expect(configEditor).toContain('18853572')
    expect(classRs).toContain('fetch_datalist_student_or_teacher')
    const ssoRs = read('src-tauri/crates/mini-hbut-core/src/modules/chaoxing_sso.rs')
    expect(ssoRs).toContain('60 * 60')
    expect(ssoRs).toContain('cookie_reuse')
    // #367：首页绿灯 ≠ 学习通 SSO；Web 备份密码注入 + cookie hydrate
    expect(view).toContain('loadPortalRememberedPassword')
    expect(view).toContain('ssoPayload')
    expect(view).toContain('portal_password')
    // #792 i18n：教务会话提示文案迁移至 t('chaoxing.class.ssoErrorPortalOk')（zh-CN 字典保留原中文）
    expect(view).toContain('ssoErrorPortalOk')
    expect(read('src/utils/i18n/messages/zh-CN.ts')).toContain('教务会话可能仍可用')
    expect(rustLib).toContain('portal_password')
    expect(classRs).toContain('portal_password')
    expect(ssoRs).toContain('portal_password')
    expect(ssoRs).toContain('hydrate_session_cookies_from_store')
    expect(ssoRs).toContain('tgt_expired_no_password')
    // #375：禁止仅凭教务 jw 假复用；邀请码 HTML 响应重桥接
    expect(ssoRs).toContain('缺少学习通 UID')
    expect(classRs).toContain('looks_like_html_document')
    expect(classRs).toContain('is_invite_session_error_message')
    expect(classRs).toContain('force: true')
    expect(view).toContain('portal_password')
    // #376：FYSSO 后优先 mooc1 中间页，不依赖 i.chaoxing.com Web 会话
    expect(classRs).toContain('fetch_invite_via_mooc_middleview')
    expect(classRs).toContain('pcqrcodemiddleview')
    const sessionRs = read('src-tauri/crates/mini-hbut-core/src/http_client/session.rs')
    expect(sessionRs).toContain('勿假成功')
    // 详细错误日志
    expect(classRs).toContain('invite_err')
    expect(classRs).toContain('invite_session_diag')
    expect(classRs).toContain('邀请码/i站getInviteCode')
    expect(classRs).toContain('邀请码/双路径失败')
    expect(classRs).toContain('has_uid={} has_token={} has_jw={}')
    expect(view).toContain("pushDebugLog('ChaoxingInvite'")
    expect(protocol).toContain('getInviteCode')
    expect(protocol).toContain('participateCls')
    expect(protocol).toContain('stu-datalist')
    expect(protocol).toContain('objectshowpreview')
    expect(protocol).toContain('150_150c')
  })

  it('makes 学习通 searchable by invite-code keywords', () => {
    const sections = buildHomeSearchSections({
      query: '邀请码',
      modules: [
        {
          id: 'chaoxing_class',
          name: '学习通',
          desc: '邀请码入班与班级资料',
          iconKey: 'chaoxing_class',
          color: '#3b82f6'
        }
      ]
    })

    expect(sections[0]?.items[0]).toMatchObject({
      id: 'chaoxing_class',
      title: '学习通',
      target: 'chaoxing_class'
    })
  })
})
