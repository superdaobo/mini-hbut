import { DefinitionList, DocCard, DocCardGrid, DocHeader, DocSection } from '@/components/docs/Doc';

interface CommunityModule {
  id: string;
  title: string;
  entry: string;
  source: string;
  usage: string[];
  states: string[];
}

const communityModules: CommunityModule[] = [
  {
    id: 'forum',
    title: '论坛',
    entry: '底部主 Tab -> 论坛。',
    source: 'apps/client/src/components/ForumView.vue、apps/client/src/utils/forum_api.js、apps/client/src/utils/forum_cache.js',
    usage: [
      '论坛按版块组织内容，默认覆盖校园生活、学习互助、失物招领、软件反馈等场景。用户可以浏览帖子、热帖、搜索帖子、进入详情页。',
      '登录后可以发帖、回复、评分、收藏、举报，并维护社区资料。社区资料包含昵称、头像 URL、头像上传和个人简介。',
      '用户主页会展示对方资料和内容摘要；“我的收藏”展示已收藏帖子。',
      '管理员能力只对远端资料标记为管理员的用户显示，包括举报处理、用户管理、备份和徽章相关操作。',
    ],
    states: [
      '未登录时可以浏览部分内容，但发帖、回复、评分、收藏和举报会提示请先登录后再使用社区功能。',
      '帖子列表、帖子详情、用户主页、头像上传都有独立加载失败提示；空列表会展示空状态。',
      '论坛存在本地缓存兜底，但不是离线发帖队列；网络失败时只能辅助展示旧内容，不能保证离线互动提交。',
    ],
  },
  {
    id: 'notification-center',
    title: '通知中心',
    entry: '底部主 Tab -> 通知。',
    source:
      'apps/client/src/components/NotificationView.vue、apps/client/src/utils/notify_center.ts、apps/client/src/platform/notification_actions.ts、apps/client/src-tauri/src/modules/notification.rs',
    usage: [
      '通知中心管理系统通知权限、成绩更新、考试安排、寝室电费、上课提醒和后台自动检查。',
      '通知类型设置可以控制成绩出分提醒、考前提醒、电费提醒和课程提醒；课程提醒支持设置课前提前分钟数。',
      '页面会展示今日课程摘要、电费监控摘要、最近通知和后台检查状态。',
      '发送测试通知用于验证系统通知能力，必要时会尝试移动端重试通道和 Rust 兜底通道。',
    ],
    states: [
      '通知权限包含已授权、已拒绝、未授权、当前环境不支持等状态；权限不足时测试通知不会发送。',
      '未登录状态下无法执行检查；没有在电费模块选择宿舍房间时，电费提醒会提示先在电费模块选择房间。',
      'Android 建议加入后台白名单，iOS 后台任务由系统调度，前台服务保活也依赖平台能力；文档不能承诺后台通知一定准时。',
    ],
  },
];

const platformNotes: ReadonlyArray<{ title: string; desc: string }> = [
  {
    title: '通知点击目标',
    desc: 'apps/client/src/platform/notification_actions.ts 会把通知点击目标限制在允许的视图中，默认回到 notifications，电费通知可跳到 electricity。',
  },
  {
    title: '后台检查边界',
    desc: 'apps/client/src/utils/notify_center.ts 会检查课表、成绩、考试、电费和上课提醒，并写入 hbu_notify_snapshot:{studentId}，但系统可能回收后台任务。',
  },
  {
    title: '论坛权限边界',
    desc: 'ForumView 根据登录态和远端 profile 判断普通用户与管理员。文档只说明用户能看到的能力，不把管理员功能包装成普通入口。',
  },
];

const sourceEvidence: string[] = [
  '入口注册：apps/client/src/App.vue 的 MAIN_TABS 包含 forum 和 notifications，底部 Tab 直接进入论坛与通知中心。',
  '论坛客户端：apps/client/src/utils/forum_api.js 封装帖子、回复、评分、收藏、举报、用户资料和管理员接口。',
  '论坛缓存：apps/client/src/utils/forum_cache.js 使用 hbu_forum_cache 做请求失败时的旧数据兜底。',
  '通知调度：apps/client/src/utils/notify_center.ts 保存 hbu_notify_* 设置，执行成绩、考试、电费、课程提醒检查，并同步 Widget 数据。',
  '原生通知：apps/client/src-tauri/src/modules/notification.rs 和 apps/client/src/platform/notification_actions.ts 共同处理系统通知与点击后的视图跳转。',
];

export default function CommunityNotifications() {
  return (
    <>
      <DocHeader
        section="用户文档"
        title="社区与通知全量指南"
        lead="本页说明论坛和通知中心。论坛用于校园交流、反馈、收藏和社区资料；通知中心用于系统通知权限、课程提醒、电费提醒、考试提醒和后台自动检查。两者都依赖登录态、远端服务或系统权限，实际可用性会随网络、平台后台策略和远端配置变化。"
      />

      <DocSection id="modules" title="功能入口、使用方法与异常处理">
        {communityModules.map((module) => (
          <div key={module.id}>
            <h3 id={module.id}>{module.title}</h3>
            <p>
              <strong>入口：</strong>
              {module.entry}
            </p>
            <p className="text-[14px] leading-7 text-ink-subtle">
              <strong>源码证据：</strong>
              {module.source.split('、').map((path, i) => (
                <span key={path}>
                  {i > 0 ? '、' : null}
                  <code>{path}</code>
                </span>
              ))}
            </p>
            <h4>使用方法</h4>
            <ul>
              {module.usage.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <h4>状态说明与异常处理</h4>
            <ul>
              {module.states.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ))}
      </DocSection>

      <DocSection id="platform-permissions" title="平台与权限说明">
        <DefinitionList items={platformNotes.map((n) => ({ term: n.title, desc: n.desc }))} />
      </DocSection>

      <DocSection id="source-evidence" title="源码证据索引">
        <ul>
          {sourceEvidence.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </DocSection>

      <DocCardGrid>
        <DocCard title="返回校园生活" href="/docs/campus-life">
          查看校园码、电费、交易记录、图书、地图、资料分享和校园助手。
        </DocCard>
        <DocCard title="继续设置与数据" href="/docs/settings-data">
          了解通知相关设置、调试日志、导出中心和反馈入口。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
