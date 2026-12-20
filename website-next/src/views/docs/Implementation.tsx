import {
  Callout,
  CodeBlock,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
} from '@/components/docs/Doc';
import { ENDPOINT_FACTS, PORT_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';

const architectureFlowAscii = `[Vue 3.5 + Pinia + Coordinators]  ──(invokeNative / 127.0.0.1:4399)──►  [Rust Tauri v2 四层内核]
        │                                                                      │
        ├─► 时间画布 (课表 + 个人日程 Event + 考试红卡 + AI 导课)               ├─► OS Keyring / AndroidKeyStore 凭据隔离
        ├─► 应用中心 (Casdoor OIDC + 桌面零 IPC 按学号哈希隔离窗口)             ├─► SQLite WAL 多表离线快照 + 静默预热
        └─► 1:1 编译嵌入官网首屏 (/app-demo + Nous 自动演示手势接管)            └─► 127.0.0.1:4398 Ed25519 跨源模块沙箱`;

export default function Implementation() {
  return (
    <>
      <DocHeader
        section="参考资料"
        title="核心机制工程实现札记"
        lead={`本页提炼 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）演进过程中最具代表性的五项关键工程决策与底层实现原理，帮助贡献者理解“为什么代码要这样设计”。`}
      />

      <CodeBlock code={architectureFlowAscii} lang="text" />

      <DocSection id="dual-billing-electricity" title="1. 双计费宿舍电费同层合并与远程三级静态字典">
        <p>
          湖工大多栋学生公寓在一码通电控系统中将同一间寝室拆分为独立的「照明 N 层」与「空调 N 层」两套房间编码。若直接原样暴露原始树结构，学生每次查电费都需来回切换两次房间。
        </p>
        <ul>
          <li>
            <strong>同楼层双表自动配对（<code>dorm_selection.ts</code> &amp; <code>ElectricityView.vue</code>）</strong>：选择器在解析楼层节点时自动识别并折叠同层照明与空调映射，绑定一次寝室即同时持久化照明与空调双房间参数，并发拉取双卡余额、剩余度数与月度趋势，且桌面小组件直接显示可读楼栋房间名。
          </li>
          <li>
            <strong>免发版三级缓存字典（<code>static_resource_cache.js</code>）</strong>：全校数千间宿舍映射表外置托管于官网静态目录{' '}
            <code>website-next/public/app-resources/dormitory/manifest.json</code>（线上地址 <code>{ENDPOINT_FACTS.dormitoryManifestUrl}</code>），按「内存 → 本地版本化缓存 → 远程清单」三级回退读取，新学年迎新调整楼栋时无需重发客户端安装包即可热生效。
          </li>
        </ul>
      </DocSection>

      <DocSection id="casdoor-isolated-container" title="2. Casdoor 隔离容器、免点深链与无抢焦静默登录">
        <p>
          在桌面端承载第三方校园 Web 应用时，既要防止第三方脚本窃取主窗口教务会话或调用原生命令，又要消除每次打开应用反复扫码点击的繁琐摩擦：
        </p>
        <ul>
          <li>
            <strong>零 IPC + 学号哈希物理隔离（<code>app_center_window.rs</code>）</strong>：子窗口固定命名为 <code>app-center-&lt;app_id&gt;</code>（天然被仅授权{' '}
            <code>&quot;main&quot;</code> 的 <code>capabilities/main.json</code> 拒之门外），并使用{' '}
            <code>SHA-256(&quot;mini-hbut-app-center-profile-v1:&quot; + student_id)</code> 派生专属 WebView 存储目录，实现主从会话物理隔离且磁盘零明文学号。
          </li>
          <li>
            <strong>受控 UA 免手动点深链与跨 Tab 静默批准</strong>：子窗口携带零隐私标识符的 <code>{PRODUCT_FACTS.appCenterWindowUa}</code>，授权网关识别后自动触发一次{' '}
            <code>{PRODUCT_FACTS.schoolLoginDeepLink}</code>；主窗口常驻 <code>NotificationCoordinator</code> 拦截后，对已勾选「记住此应用」的受控请求直接在后台完成 B1 核验复用与 Ed25519{' '}
            <code>login-v1</code> 签名放行，唤醒 <code>minihbut:poll-now</code> 秒回业务页，全程不弹窗、不抢夺用户当前窗口焦点。
          </li>
        </ul>
      </DocSection>

      <DocSection id="time-canvas-and-ai-import" title="3. 时间画布多源同轴渲染与 AI 结构化导课流水线">
        <p>
          <code>ScheduleView.vue</code> 将传统静态二维节次网格重构为统一的「时间画布」：底层为标准教务排课与自定义课程（支持撞课合并折叠与并排平铺双视图），中层按分钟精度挂载 SQLite{' '}
          <code>personal_events</code> 个人日程，顶层自动关联 <code>exams_cache</code> 在对应教学周叠加红色「考」字卡片（时间未定考试降级为虚线占位卡）。
        </p>
        <p>
          针对跨专业辅修或外部选课表导入痛点，客户端不把用户图片上传至私有解析后端，而是<strong>动态生成含 16 色主题色板约束与严格 JSON Schema 的提示词</strong>供用户交给任意多模态大模型识别，端侧解析器自动剥离 Markdown 代码围栏、执行同名同槽去重与冲突高亮，在内存预览网格确认后再批量落库。
        </p>
      </DocSection>

      <DocSection id="offline-fast-fail-and-widgets" title="4. 全链路离线快速失败（Fast-Fail）与静默预热">
        <p>
          针对校园网未登录 Captive Portal 劫持与教务系统每晚例行关机维护两大高频痛点，客户端摒弃了“转圈等待 30 秒超时才报错”的传统做法：
        </p>
        <ul>
          <li>
            <strong>前置探测与快速回退（<code>cert_probe.rs</code> &amp; <code>jwxtMaintenance.ts</code>）</strong>：冷启动首帧直接水合本地 SQLite 快照零等待渲染；后台刷新一旦识别到网关证书拦截或维护特征立即快速截断，在页面顶部展示带精确{' '}
            <code>sync_time</code> 的非阻塞离线提示条。
          </li>
          <li>
            <strong>静默预热与小组件 Schema 门禁（<code>widget_snapshot.ts</code>）</strong>：网络恢复后由 <code>SessionCoordinator</code> 静默预热核心缓存，并通过 32 KB UTF-8 体积与 Schema 双重校验后同步更新 Android / iOS 毛玻璃桌面小组件。
          </li>
        </ul>
      </DocSection>

      <DocSection id="website-live-phone-viewport" title="5. 官网首屏 1:1 真实客户端嵌入与 Nous 风格自动演示">
        <Callout tone="tip" title="拒绝手写假截图或假 React Mock">
          官网首屏 3D 舞台中央运行的不是静态录屏或仿写组件，而是由 <code>apps/client/vite.website-demo.config.ts</code> 编译产出的<strong>100% 真实 Vue 3 客户端（<code>/app-demo/index.html</code>）</strong>！
        </Callout>
        <ul>
          <li>
            <strong>离线自包含演示夹具（<code>test_account_fixtures.js</code>）</strong>：在演示会话（<code>isTestAccountSession()</code>）下，课表、成绩、考试、宿舍树与双计费电费全部走本地确定性夹具，零外部网络请求即可交互，且与真实登录用户代码路径严格隔离。
          </li>
          <li>
            <strong>平滑形变与自动演示接管（<code>LivePhoneViewport.tsx</code>）</strong>：支持手机与平板视口无损形变（完整保留顶部刘海与底部 Home 安全区）；内置虚拟光标/触控手势自动巡航展示核心亮点，用户鼠标点击或手指触碰瞬间即刻零延迟接管真实操作，静止 12 秒后平滑恢复自动演示。
          </li>
        </ul>
      </DocSection>

      <DocSection id="source-evidence" title="6. 核心机制源码锚点汇总">
        <ul>
          <li>
            <strong>双计费电费与静态资源</strong>：<code>apps/client/src/components/ElectricityView.vue</code>、<code>apps/client/src/utils/dorm_selection.ts</code>、<code>apps/client/src/utils/static_resource_cache.js</code>、<code>website-next/public/app-resources/dormitory/manifest.json</code>。
          </li>
          <li>
            <strong>隔离窗口与学校登录核验</strong>：<code>apps/client/src-tauri/src/modules/app_center_window.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/school_verify/login.rs</code>、<code>apps/client/src/app/coordinators/NotificationCoordinator.ts</code>。
          </li>
          <li>
            <strong>时间画布、离线探测与真机演示</strong>：<code>apps/client/src/components/ScheduleView.vue</code>、<code>apps/client/src-tauri/src/modules/cert_probe.rs</code>、<code>apps/client/src/utils/widget_snapshot.ts</code>、<code>apps/client/vite.website-demo.config.ts</code>、<code>apps/client/src/utils/test_account_fixtures.js</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid>
        <DocCard title="架构与数据流全景" href="/docs/architecture">
          系统梳理双端口传输、OS Keyring、backend.groups 与 SQLite WAL 迁移。
        </DocCard>
        <DocCard title="返回参考资料总索引" href="/docs/reference">
          检索全站 30 篇文档映射与 20 个核心受控源码路径字典。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
