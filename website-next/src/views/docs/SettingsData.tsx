import {
  Callout,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
} from '@/components/docs/Doc';
import { CLIENT_SCALE_FACTS, ENDPOINT_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';

interface SettingsModule {
  id: string;
  title: string;
  entry: string;
  sources: string[];
  usage: string[];
  states: string[];
}

const settingsModules: SettingsModule[] = [
  {
    id: 'me-hub',
    title: '1. 「我的」个人中枢与在线多账号切换',
    entry: '底部主 Tab → 我的',
    sources: [
      'apps/client/src/components/MeView.vue',
      'apps/client/src/app/AppViewHost.vue',
    ],
    usage: [
      '集中展示当前姓名、学号/工号、角色标签与在线状态，点击顶部卡片可直接进入「个人学籍档案（学生）」或「教师个人档案（教职工）」。',
      '支持在已保存的多个账号（例如本科与研究生账号、或师生调试账号）之间在线无感切换，退出当前会话会自动隔离并卸载对应角色的敏感视图缓存。',
      '下方汇聚设置中心、隐私与数据、身份授权记录、导出中心、服务统计、应用中心、校园网认证、意见反馈、官方公告与版本更新检查入口。',
    ],
    states: [
      '「配置工具（ConfigEditor）」仅在远程配置 config_admin_ids 命中当前登录账号时显式展示，对普通师生保持界面清爽。',
    ],
  },
  {
    id: 'settings-center',
    title: '2. 设置中心：三语切换、液态玻璃与主备后端测速',
    entry: '我的 → 设置中心',
    sources: [
      'apps/client/src/components/SettingsView.vue',
      'apps/client/src/utils/app_settings.ts',
      'apps/client/src/utils/ui_settings.ts',
      'apps/client/src/utils/font_settings.ts',
      'apps/client/src/utils/remote_config.ts',
    ],
    usage: [
      `多语言实时切换：原生支持「${CLIENT_SCALE_FACTS.supportedLanguages.join(' / ')}」三语界面，切换后全站导航、表单、图表与提示文案即时无刷新生效。`,
      `外观与首页定制：管理可逆「${CLIENT_SCALE_FACTS.themes.join(' / ')}」双主题、「${CLIENT_SCALE_FACTS.homeLayouts.join(' / ')}」三种首页布局、卡片密度、子集字体 CDN 预缓存，以及默认关闭的「近 14 天本地分时段快捷方式学习」。`,
      `后端容灾与调试：查看并管理远程配置（含 GitCode API v5 配置拉取通道）与 backend.groups 主备双域故障转移组（主站 ${ENDPOINT_FACTS.primaryBackend} / 备站 ${ENDPOINT_FACTS.fallbackBackend}），支持一键并发测速融合门户、教务、超星、一码通、图书馆与 OCR 延迟，以及按级别筛选复制调试日志。`,
    ],
    states: [
      '外观、布局与字体偏好持久化于本机存储；若需锁定自定义本地调试网关而不被远程配置刷新覆盖，可在后端页开启「仅使用本地配置」。',
    ],
  },
  {
    id: 'cloud-sync',
    title: '3. 跨设备加密云同步（含个人日程 Event）',
    entry: '我的 → 设置中心 → 后端与云同步区域',
    sources: [
      'apps/client/src/utils/cloud_sync.ts',
      'apps/client/src/utils/cloud_sync_payload.ts',
      'apps/client/src/utils/cloud_sync_transport.ts',
      'cloudflare/worker/',
    ],
    usage: [
      '支持将本机外观/通知偏好、自定义添加课程以及时间画布中的「个人日程（Event）」打包加密同步至云端，方便在电脑与手机/平板间无缝衔接课表与待办。',
      '传输层采用动态挑战签名机制（先拉取一次性 challenge，再附带 x-cloud-sync-challenge 请求头提交），彻底阻断抓包重放攻击，并按当前登录学号严格隔离存储槽位。',
    ],
    states: [
      '内置上传与下载冷却时间（cooldown）保护以防高频连点刷接口；教务官方成绩单始终以学校教务系统实时权威返回为准，不会被旧云端快照倒灌覆盖。',
    ],
  },
  {
    id: 'privacy-backup-and-auth-history',
    title: '4. 隐私数据加密备份、身份授权记录与服务统计',
    entry: '我的 → 隐私与数据 / 身份授权记录 / 服务统计',
    sources: [
      'apps/client/src/components/PrivacyDataView.vue',
      'apps/client/src-tauri/crates/mini-hbut-core/src/infrastructure/db/backup.rs',
      'apps/client/src/features/identity/views/IdentityAuthHistoryView.vue',
      'apps/client/src/components/ServiceStatsView.vue',
    ],
    usage: [
      `隐私与数据（PrivacyDataView）：支持分类清理本地 WebView 与业务缓存、查阅开源非官方合规声明，并支持导出 SQLite 本地数据库备份——${PRODUCT_FACTS.versionTag} 采用内存序列化直接加密封装（backup.rs），全程不在磁盘产生任何未加密明文临时库文件。`,
      '身份授权记录（IdentityAuthHistoryView）：基于本机 Ed25519 设备身份签名，透明列出当前设备在统一认证网关批准过的所有第三方校园应用、授权时间与权限范围，随时掌握数据流向。',
      '服务统计与健康度（ServiceStatsView）：实时监控远端核心网关与依赖服务健康状态（/health），并展示本机可控的个人高频模块使用统计。',
    ],
    states: [
      '操作系统原生 Keyring / AndroidKeyStore 中的教务原始密码受硬件或系统级隔离保护，不会随数据库备份文件明文导出。',
    ],
  },
  {
    id: 'export-feedback-and-admin',
    title: '5. 导出中心、意见反馈与配置草稿工具',
    entry: '我的 → 导出中心 / 意见反馈 / 官方帖子 / 配置工具',
    sources: [
      'apps/client/src/components/ExportCenterView.vue',
      'apps/client/src/components/FeedbackView.vue',
      'apps/client/src/components/OfficialView.vue',
      'apps/client/src/components/ConfigEditor.vue',
    ],
    usage: [
      '导出中心（ExportCenterView）：支持按学期或月份多选成绩、绩点排名、课表、考试安排、校历、学籍、学业完成度、培养方案、电费与一码通流水，先在应用内预览核对，再一键导出结构化 JSON 归档或高清分享长图（PNG）。',
      '意见反馈（FeedbackView）：提供官方反馈问卷直达入口，并自动提取本机最近 200 条日志中的 error 记录供一键复制粘贴，大幅缩短排障沟通链路。',
      '官方帖子与配置工具（OfficialView / ConfigEditor）：查阅最新维护与发版公告；管理员可在配置工具中可视化编辑、校验并导出 remote_config.json 本地草稿。',
    ],
    states: [
      '公开提交反馈截图或粘贴日志前，请留意核查并隐去个人敏感字段；导出长图在桌面端保存至自选目录，移动端优先调用系统原生分享面板。',
    ],
  },
];

const dataSafetySummary: Array<{ term: string; desc: string }> = [
  {
    term: '密码零上云铁律',
    desc: '融合门户、学习通与校园网密码仅保存在本机系统 Keyring / AndroidKeyStore 中，既不进云同步快照，也不进明文日志。',
  },
  {
    term: '本地统计完全可控',
    desc: '近 14 天分时段快捷方式推荐等学习能力默认关闭，开启后也支持随时暂停或一键清空全部本地频次记录。',
  },
  {
    term: '双域自动故障转移',
    desc: `OCR 与公共辅助接口由 backend.groups 在主站与备站间自动探活切换（冷却 ${ENDPOINT_FACTS.failoverCooldownSeconds} 秒自动回切），无需用户手动改地址。`,
  },
];

export default function SettingsData() {
  return (
    <>
      <DocHeader
        section="用户文档"
        title="设置与数据管理全量指南"
        lead={`本页涵盖 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）「我的」页面下的全部个性化与数据治理能力：中英日三语切换、液态玻璃与三布局设置、主备后端测速、加密云同步、内存加密数据库备份、身份授权审计与多格式数据导出。`}
      />

      <DocSection id="data-principles" title="数据主权与隐私安全基线">
        <DefinitionList items={dataSafetySummary} />
        <Callout tone="tip" title="换新手机或重装系统前怎么迁移最省心？">
          日常跨设备使用建议开启「设置中心 → 云同步」，自定义课程、个人日程与界面偏好会自动加密同步；若需完整留存多年成绩单与流水档案，可在「导出中心」导出 JSON / 长图，或在「隐私与数据」生成一份加密数据库备份包妥善保管。
        </Callout>
      </DocSection>

      <DocSection id="modules" title="五大设置与数据治理模块详解">
        {settingsModules.map((module) => (
          <div key={module.id} className="mb-10 last:mb-0">
            <h3 id={module.id}>{module.title}</h3>
            <p>
              <strong>客户端入口：</strong>
              {module.entry}
            </p>
            <p className="text-[14px] leading-7 text-ink-subtle">
              <strong>受控源码路径：</strong>
              {module.sources.map((path, i) => (
                <span key={path}>
                  {i > 0 ? '、' : null}
                  <code>{path}</code>
                </span>
              ))}
            </p>
            <h4>使用方法与功能范围</h4>
            <ul>
              {module.usage.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <h4>边界与注意事项</h4>
            <ul>
              {module.states.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ))}
      </DocSection>

      <DocSection id="source-evidence" title="源码证据索引">
        <ul>
          <li>
            <strong>三语国际化字典目录</strong>：<code>apps/client/src/utils/i18n/messages/</code>（含 <code>zh-CN.ts</code>、<code>en-US.ts</code>、<code>ja-JP.ts</code>）与响应式钩子 <code>apps/client/src/utils/app_i18n.ts</code>。
          </li>
          <li>
            <strong>远程配置与容灾状态机</strong>：<code>apps/client/remote_config.json</code>、<code>apps/client/src/utils/remote_config.ts</code>、<code>apps/client/src/utils/remote_config_defaults.ts</code>。
          </li>
          <li>
            <strong>云同步与数据库加密备份</strong>：<code>apps/client/src/utils/cloud_sync.ts</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/infrastructure/db/backup.rs</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid>
        <DocCard title="继续阅读故障排查手册" href="/docs/troubleshooting">
          遇到登录验证码、离线横幅、后台通知或本地桥接异常时按步骤快速自救。
        </DocCard>
        <DocCard title="查阅完整配置字段字典" href="/docs/configuration">
          深入了解 remote_config.json 与 backend.groups 每一个字段的技术定义。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
