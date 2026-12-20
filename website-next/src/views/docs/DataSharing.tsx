import Link from 'next/link';
import {
  Callout,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
} from '@/components/docs/Doc';
import { ENDPOINT_FACTS, PORT_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';

const channelMatrix: Array<readonly [channel: string, recipient: string, sharedData: string, credentialAccess: string]> = [
  [
    '1. 统一学生身份登录（Casdoor OIDC）',
    '经审核上架的第三方校园应用',
    '仅限已核验学号（name / hbut_student_id）、所属学生组（fdl-users/hbut-students）与 OIDC 标准 sub，不含真实姓名、成绩单或课表。',
    '零接触（不传输密码、不传输教务 Cookie）',
  ],
  [
    `2. 本机 Agent 只读接口（${PORT_FACTS.httpBridgeOrigin}/local/*）`,
    '用户本人电脑上持有 LocalToken 的本地脚本',
    '仅在本机回环网卡返回基本档案、成绩单与课表缓存快照，全程不出本机。',
    '零接触（只读 SQLite 快照，不触碰 Keyring）',
  ],
  [
    `3. 动态扩展模块（${PORT_FACTS.moduleContentOrigin} 沙箱）`,
    '经 Ed25519 签名校验的游乐场小游戏/模块',
    '按用户首次打开时勾选的页面级权限提供脱敏昵称/院系（排行榜强制过滤剔除学号）或受控代理请求。',
    '零接触（受控代理自动剥离 Set-Cookie）',
  ],
  [
    '4. 跨设备个人云同步（Cloud Sync）',
    '仅限用户本人登录同一学号的其他设备',
    '加密同步界面外观偏好、自定义课程与时间画布个人日程（Event），第三方应用无任何读取接口。',
    '零接触（密码永不进入云同步载荷）',
  ],
];

const schoolLoginSharedFields: Array<{ term: string; desc: string }> = [
  {
    term: 'student_id（已核验学号）',
    desc: '经校方教务系统 B1 流程证实的本人 10 位纯数字学号（当前端内 sign_login_approval 签名核验限定 10 位学号），用于在 Casdoor 组织 fdl-users 中匹配对应学生身份。',
  },
  {
    term: 'verified_at（学校核验时间戳）',
    desc: '本设备最近一次通过教务真实身份核验的时间（180 天有效期内可直接安全复用，减少对学校教务服务器的重复请求）。',
  },
  {
    term: 'approved_at（本次批准时间戳）',
    desc: '你在客户端点击「确认登录」（或命中已记住应用静默放行）时的本机签名时间（服务端强制校验 ±120 秒防重放时间窗）。',
  },
  {
    term: 'device_id（本机公钥指纹）',
    desc: '由系统原生 Keyring 保护的本机 Ed25519 公钥派生标识，用于向认证网关证明批准动作确由你已绑定的受信任设备签发。',
  },
];

const revocationControls: Array<{ term: string; desc: string }> = [
  {
    term: '审计设备历史授权（IdentityAuthHistoryView）',
    desc: '打开客户端「我的 → 身份授权记录」，通过本机设备签名实时拉取并核查当前设备曾批准过的所有应用名称、时间与共享范围。',
  },
  {
    term: '取消「记住此应用」与重置隔离容器',
    desc: '在「应用中心」点击目标应用打开详情弹窗（AppDetailModal），可随时关闭「记住此应用」无感登录开关，或点击桌面端「重登 / 清缓存」立即销毁子窗口并轮转清空该应用的全部本地 Cookie。',
  },
  {
    term: '撤销动态模块页面级权限',
    desc: '在湖工游乐场或更多模块宿主页面顶栏，可随时查看当前模块已获授的细粒度权限并一键取消勾选。',
  },
  {
    term: '轮换本机 LocalToken 或清空本地缓存',
    desc: '删除本机数据目录下的 local-agent-token 文件并重启客户端即可生成全新 64 位令牌使旧本地脚本立即失效；在「我的 → 隐私与数据」可一键清理本地缓存或退出账号。',
  },
];

export default function DataSharing() {
  return (
    <>
      <DocHeader
        section="开发者文档"
        title="数据共享与隐私最小化说明"
        lead={`本页向全体师生与第三方开发者透明阐述 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）在跨应用登录、本机 Agent 交互、动态模块沙箱与个人云同步四个场景下的数据边界、密码隔离铁律与用户撤销控制权。`}
      />

      <Callout tone="info" title="核心隐私铁律：教务密码与原始会话永不离机、永不共享">
        无论你使用「应用中心」登录哪一款第三方校园应用，你的<strong>融合门户/教务系统密码始终加密保存在本机操作系统原生 Keyring / AndroidKeyStore 中</strong>，绝不会发送给任何第三方网站、Casdoor 网关或云同步服务器；第三方网站也无法通过云端直接拉取你的成绩单或代替你执行选退课。
      </Callout>

      <DocSection id="four-channels" title="1. 四类数据交互通道全景对照">
        <p>
          现网架构已全面取消早期通过云端向第三方网站中转成绩/课表快照的旧设计，将不同场景的数据访问严格收敛至最小必需边界：
        </p>
        <table>
          <thead>
            <tr>
              <th>交互通道</th>
              <th>数据接收方</th>
              <th>允许读取的最大数据范围</th>
              <th>学校密码与 Cookie 隔离</th>
            </tr>
          </thead>
          <tbody>
            {channelMatrix.map(([channel, recipient, sharedData, credentialAccess]) => (
              <tr key={channel}>
                <td>
                  <strong>{channel}</strong>
                </td>
                <td>{recipient}</td>
                <td>{sharedData}</td>
                <td>{credentialAccess}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="oidc-minimal-fields" title="2. 统一身份登录仅共享的 4 项最小化字段">
        <p>
          当第三方应用通过 <Link href="/docs/identity-oidc">Casdoor OIDC（{ENDPOINT_FACTS.casdoorIssuer}）</Link>{' '}
          请求「使用 Mini-HBUT 登录」时，客户端 Rust 核验层（<code>school_verify/login.rs</code>）硬编码锁定白名单，仅允许确认并向认证网关提交以下 4 项基础元数据（且故意不写入学生真实姓名）：
        </p>
        <DefinitionList items={schoolLoginSharedFields} />
      </DocSection>

      <DocSection id="user-revocation" title="3. 用户的知情权、审计权与随时撤销闭环">
        <DefinitionList items={revocationControls} />
      </DocSection>

      <DocSection id="developer-compliance" title="4. 第三方校园开发者合规红线">
        <ul>
          <li>
            <strong>严禁诱导输入教务密码</strong>：接入应用中心的任何站点严禁自行伪造教务登录表单索要学生门户密码；统一身份认证一律走标准{' '}
            <code>{ENDPOINT_FACTS.casdoorIssuer}</code> OIDC + PKCE 流程。
          </li>
          <li>
            <strong>客户端密钥仅存服务端</strong>：Casdoor 应用的 <code>Client Secret</code> 必须保存在受保护的后端环境变量中，严禁打包进前端 JS、移动端安装包或公开 Git 仓库。
          </li>
          <li>
            <strong>用途透明与禁止二次分发</strong>：业务应用基于已核验学号提供校内服务时，应在页面清晰说明用途，不得将学号关联数据用于商业营销或向无关第三方转售分发。
          </li>
        </ul>
      </DocSection>

      <DocSection id="source-evidence" title="5. 受控源码证据索引">
        <ul>
          <li>
            <strong>4 项共享字段白名单强校验</strong>：<code>apps/client/src-tauri/crates/mini-hbut-core/src/school_verify/login.rs</code>（<code>KNOWN_SHARED_FIELDS</code> 常量）。
          </li>
          <li>
            <strong>授权历史审计与隐私数据管理视图</strong>：<code>apps/client/src/features/identity/views/IdentityAuthHistoryView.vue</code>、<code>apps/client/src/components/PrivacyDataView.vue</code>。
          </li>
          <li>
            <strong>应用中心记住授权与容器清理</strong>：<code>apps/client/src/features/appCenter/</code>、<code>apps/client/src-tauri/src/modules/app_center_window.rs</code>。
          </li>
          <li>
            <strong>本机密钥环隔离实现</strong>：<code>apps/client/src-tauri/crates/mini-hbut-core/src/credential_store.rs</code>、<code>apps/client/src-tauri/src/android_keyring.rs</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid cols={3}>
        <DocCard title="Casdoor OIDC 接入指南" href="/docs/identity-oidc">
          查看标准 PKCE 授权码流程、bindingRule 配置与签名校验细节。
        </DocCard>
        <DocCard title="本地 Agent 接入指南" href="/docs/local-agent">
          在本机脚本中通过 127.0.0.1:4399/local/* 安全读取只读成绩与课表。
        </DocCard>
        <DocCard title="安全与隐私架构" href="/docs/security-privacy">
          深入了解 OS Keyring、secret_envelope 与双端口沙箱工程实现。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
