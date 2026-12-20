import {
  Callout,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
} from '@/components/docs/Doc';
import { CLIENT_SCALE_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';

interface NotificationFeature {
  id: string;
  title: string;
  entry: string;
  sources: string[];
  usage: string[];
  boundaries: string[];
}

const notificationFeatures: NotificationFeature[] = [
  {
    id: 'top-announcement-and-center',
    title: '1. 顶部公告中心与底部「通知」主 Tab',
    entry: '首页右上角「带绿点铃铛」公告入口；底部主 Tab → 通知',
    sources: [
      'apps/client/src/components/NotificationView.vue',
      'apps/client/src/utils/notify_center.ts',
      'apps/client/src/utils/notify_center_checks.ts',
      'apps/client/src/platform/notification_actions.ts',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/notification.rs',
    ],
    usage: [
      '首页右上角常驻带在线状态绿点的「公告与消息入口」，用于及时触达版本更新提示、教务选课/维护通告与校内信箱未读提醒。',
      '底部「通知」主 Tab 是本地智能巡检中枢：集中管理成绩出分提醒、近期考试倒计时提醒、寝室低电量预警以及支持自定义提前分钟数的课前上课提醒。',
      '页面实时展示系统通知权限状态、今日剩余课程摘要、绑定寝室电量监控卡片与最近通知历史，并提供「发送测试通知」按钮一键检验系统横幅与声音通道。',
    ],
    boundaries: [
      '出分通知内置签名级去重（hbu_notify_grade_signature），仅在检测到新增科目或分数变动时推送，杜绝重复打扰。',
      '点击系统通知横幅会经 notification_actions.ts 白名单路由安全唤起对应视图（如低电量通知直跳电费页，出分通知直跳通知/成绩页）。',
      '开启低电量巡检前需先在「电费查询」模块选定一次宿舍房间；教职工登录态下会通过 notify_teacher_scope.ts 自动收敛为适配教师角色的通知范围。',
    ],
  },
  {
    id: 'native-background-plugin',
    title: '2. 自研跨平台后台巡检引擎（WorkManager / BGTask）',
    entry: '通知 Tab → 后台自动检查开关（系统后台自动调度）',
    sources: [
      'apps/client/src-tauri/plugins/tauri-plugin-hbut-background/Cargo.toml',
      'apps/client/src/utils/background_notification.ts',
      'apps/client/src/utils/local_reminder_scheduler.ts',
    ],
    usage: [
      '移动端全面采用仓库自研的 Tauri v2 原生后台插件 tauri-plugin-hbut-background，不再依赖任何旧式混合容器第三方后台调度库。',
      'Android 端接入系统级 WorkManager 周期任务，iOS 端接入 BGTaskScheduler 后台刷新通道，结合本地课前准点提醒调度器（local_reminder_scheduler.ts），在低功耗前提下完成静默数据比对与通知派发。',
    ],
    boundaries: [
      '国产定制 Android 系统（HyperOS / OriginOS / ColorOS / HarmonyOS 等）对后台唤醒管控严格：若希望锁屏后持续收到出分或低电量推送，请按页面引导将 Mini-HBUT 加入系统「自启动 / 后台省电无限制白名单」。',
      'iOS 系统的 BGTask 触发时机由系统根据用户日常打开应用的习惯动态分配，无法承诺分钟级绝对准点后台拉取（课前提醒优先通过本地预排程通知保障准时）。',
    ],
  },
  {
    id: 'frosted-widgets',
    title: '3. Android & iOS 多尺寸毛玻璃桌面小组件',
    entry: '手机长按系统主屏幕 → 添加小组件 → 搜索 Mini-HBUT',
    sources: [
      'apps/client/src/utils/widget_snapshot.ts',
      'apps/client/src/utils/widget_bridge.ts',
      'apps/client/src/utils/widgetAppearance.ts',
      'apps/client/scripts/patch_android_widget.py',
    ],
    usage: [
      '支持在 Android 与 iOS 手机主屏幕添加多种尺寸的毛玻璃质感原生小组件，涵盖「今日/明日课表」「双计费寝室电费（展示可读楼栋房间名）」与「近期考试倒计时」。',
      '每次在应用内刷新课表、考试或电费数据（以及后台巡检成功）时，widget_snapshot.ts 会自动校验 Schema 并经 widget_bridge.ts 同步更新桌面小组件快照。',
      '点击课表小组件中的具体课程格子，可通过深链直接唤起客户端「课表」Tab 并精准定位到对应日期与节次。',
    ],
    boundaries: [
      '首次安装后请先打开客户端完成一次课表同步与宿舍房间绑定，桌面小组件即可立即填充最新数据；切换深浅色或外观设置后小组件视觉也会同步刷新。',
    ],
  },
];

const forumBoundaryItems: Array<{ term: string; desc: string }> = [
  {
    term: '主导航精简收敛',
    desc: `客户端底部主导航已统一固定为「${CLIENT_SCALE_FACTS.mainTabs.join(' / ')}」四大高频核心栏，早期版本的底部「论坛」主 Tab 已正式移除。`,
  },
  {
    term: '移动端包体裁剪策略',
    desc: 'Android 与 iOS 生产构建默认注入 VITE_EXCLUDE_HIDDEN_VIEWS=1 编译宏，在打包期直接从前端产物体积中剔除隐藏的 ForumView 块，专注保障核心教务与校园生活体验；App Store 合规渠道亦不暴露未审核 UGC 发帖入口。',
  },
  {
    term: '桌面端与自部署保留源码',
    desc: '仓库仍完整保留 apps/client/src/components/ForumView.vue、apps/client/src/features/forum/ 与 apps/client/src/utils/forum_api.js，供桌面端完整特性构建（mobile-full）或社团二次开发研究。',
  },
];

export default function CommunityNotifications() {
  return (
    <>
      <DocHeader
        section="用户文档"
        title="社区与通知全量指南"
        lead={`本页说明 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）的通知巡检体系、自研移动端后台插件、Android / iOS 毛玻璃桌面小组件，以及校园论坛模块在当前版本中的导航收敛与裁剪边界。`}
      />

      <DocSection id="notification-system" title="通知中心、后台巡检与桌面小组件">
        {notificationFeatures.map((feature) => (
          <div key={feature.id} className="mb-10 last:mb-0">
            <h3 id={feature.id}>{feature.title}</h3>
            <p>
              <strong>入口与触发方式：</strong>
              {feature.entry}
            </p>
            <p className="text-[14px] leading-7 text-ink-subtle">
              <strong>受控源码路径：</strong>
              {feature.sources.map((path, i) => (
                <span key={path}>
                  {i > 0 ? '、' : null}
                  <code>{path}</code>
                </span>
              ))}
            </p>
            <h4>核心能力与用法</h4>
            <ul>
              {feature.usage.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <h4>去重策略与系统边界</h4>
            <ul>
              {feature.boundaries.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ))}
      </DocSection>

      <DocSection id="forum-status" title="校园论坛现状与编译裁剪说明">
        <Callout tone="info" title="为什么底部导航栏没有「论坛」按钮了？">
          为提升冷启动速度、严守应用商店审核合规并聚焦师生高频刚需，底部主导航栏已收敛为「首页、课表、通知、我的」四栏；校园休闲互动现主要由<strong>「湖工游乐场（含漂流瓶与排行榜）」</strong>及<strong>「应用中心」</strong>承载。
        </Callout>
        <DefinitionList items={forumBoundaryItems} />
      </DocSection>

      <DocSection id="source-evidence" title="源码证据索引">
        <ul>
          <li>
            <strong>通知调度与分模块检查</strong>：<code>apps/client/src/utils/notify_center.ts</code>、<code>apps/client/src/utils/notify_center_checks.ts</code>、<code>apps/client/src/utils/notify_center_electricity.ts</code>、<code>apps/client/src/utils/notify_center_inbox.ts</code>、<code>apps/client/src/utils/notify_teacher_scope.ts</code>。
          </li>
          <li>
            <strong>Tauri v2 自研移动后台插件</strong>：<code>apps/client/src-tauri/plugins/tauri-plugin-hbut-background/Cargo.toml</code> 与 Android 构建补丁 <code>apps/client/scripts/patch_android_background.py</code>。
          </li>
          <li>
            <strong>原生桌面小组件桥接与 Schema</strong>：<code>apps/client/src/utils/widget_snapshot.ts</code>、<code>apps/client/src/utils/widget_snapshot_schema.ts</code>、<code>apps/client/src/utils/widget_bridge.ts</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid>
        <DocCard title="阅读扩展模块与湖工游乐场" href="/docs/extensions">
          了解学习通 6 Tab 课程中心、湖工游乐场 12 款签名游戏、漂流瓶与应用中心。
        </DocCard>
        <DocCard title="查看设置与数据管理" href="/docs/settings-data">
          了解多语言切换、云端加密同步、导出中心、隐私备份与授权记录管理。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
