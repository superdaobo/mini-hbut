import Link from 'next/link';
import {
  Callout,
  CodeBlock,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
} from '@/components/docs/Doc';
import { PORT_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';

const dualChannelComparison: Array<{ term: string; desc: string }> = [
  {
    term: `推荐方案：只读 LocalAgent 接口（${PORT_FACTS.httpBridgeOrigin}/local/*）`,
    desc: '专为运行在同一台宿主机上的 NoneBot2、Koishi、AstrBot 或 MCP 插件设计。读取 %APPDATA%/mini-hbut/local-agent-token 中的 64 位持久 LocalToken 即可纯只读获取基本档案、按学期成绩单与周课表，零外部网络请求、绝不触发学校教务验证码或登录冷却风控。',
  },
  {
    term: `内部方案：受保护 Bridge 路由（${PORT_FACTS.httpBridgeOrigin}/sync_*）`,
    desc: '面向确需由受信本机守护进程主动触发一次回源同步的高级场景。必须在拉起 Mini-HBUT 进程前显式注入环境变量 HBUT_BRIDGE_TOKEN，并在请求头携带 Authorization: Bearer $HBUT_BRIDGE_TOKEN，且调用间隔须遵守 60s/180s 登录冷却上限。',
  },
];

const nonebotLocalAgentExample = `import os
from pathlib import Path
import httpx
from nonebot import on_command

grades_cmd = on_command("查成绩", aliases={"成绩汇总"})

def read_local_token() -> str:
    base = os.environ.get("APPDATA") or os.environ.get("LOCALAPPDATA") or os.environ["HOME"]
    token_file = Path(os.environ.get("HBUT_LOCAL_AGENT_TOKEN_PATH") or (Path(base) / "mini-hbut" / "local-agent-token"))
    return token_file.read_text(encoding="utf-8").strip()

@grades_cmd.handle()
async def handle_grades():
    port = os.environ.get("${PORT_FACTS.httpBridgePortEnvVar}", "${PORT_FACTS.httpBridgePort}")
    headers = {"Authorization": f"LocalToken {read_local_token()}"}

    async with httpx.AsyncClient(timeout=5.0) as client:
        resp = await client.get(f"http://127.0.0.1:{port}/local/grades", headers=headers)

    if resp.status_code != 200:
        err_code = resp.json().get("error", "UNKNOWN")
        await grades_cmd.finish(f"读取本地成绩快照失败：{err_code}（请确认桌面端已登录并同步过成绩）")

    payload = resp.json()["data"]
    terms = payload.get("terms", [])
    latest_term = terms[-1]["term"] if terms else "暂无"
    await grades_cmd.finish(
        f"学号 {payload['student_id']} 共缓存 {payload['total_courses']} 门课程，"
        f"最新学期 {latest_term}（同步时间：{payload['sync_time']}）"
    )`;

const activeSyncCurl = `# 若需在受控自动化环境中主动触发回源刷新（须预先为客户端进程配置 HBUT_BRIDGE_TOKEN）：
curl -sS -X POST "${PORT_FACTS.httpBridgeOrigin}/sync_grades" \\
  -H "Authorization: Bearer $HBUT_BRIDGE_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{}'`;

export default function Nonebot() {
  return (
    <>
      <DocHeader
        section="参考资料"
        title="NoneBot 机器人与外部自动化集成"
        lead={`本页说明如何将 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）桌面端作为稳定的本地教务会话宿主，安全对接 NoneBot2 等聊天机器人框架，并介绍仓库内置的 GitHub Actions QQ 群发版通知流水线。`}
      />

      <DocSection id="channel-selection" title="1. 选择正确的本地集成通道：LocalToken vs Bearer">
        <DefinitionList items={dualChannelComparison} />
        <Callout tone="warn" title="群聊机器人隐私安全铁律">
          切勿将绑定了你个人学号的本地机器人指令无鉴权暴露在公开大群中！机器人插件应在代码层严格校验触发者 QQ / 平台 User ID 仅限本人，防止群友随意触发指令窥探你的成绩单与上课教室。
        </Callout>
      </DocSection>

      <DocSection id="nonebot-plugin-example" title="2. NoneBot2 接入 /local/* 只读端点实战示例">
        <p>
          以下插件直接消费 <Link href="/docs/local-agent">本地 Agent 只读接口</Link>，即使学校教务夜间关机维护也能毫秒级秒回本地缓存数据：
        </p>
        <CodeBlock code={nonebotLocalAgentExample} lang="python" />
      </DocSection>

      <DocSection id="active-sync-and-ci-bot" title="3. 进阶主动同步与仓库内置 QQ 群发包机器人">
        <p>
          当本机自动化任务确需驱动客户端向教务系统发起一次新同步时，可使用内部受保护 Bridge 接口（完整路由见{' '}
          <Link href="/docs/reference/tauri-api">Tauri API 手册</Link>）：
        </p>
        <CodeBlock code={activeSyncCurl} lang="bash" />
        <p>
          <strong>仓库官方 CI QQ 群通知链路</strong>：在研发运维侧，仓库内置了 <code>.github/workflows/qq-dev-installer.yml</code>、<code>.github/workflows/qq-release-smoke-test.yml</code> 与{' '}
          <code>.github/workflows/qq-get-group-openid.yml</code> 工作流，用于在开发预览包或正式版五端构建完成时，通过官方 QQ 开放平台机器人 API 自动向测试群推送构建状态与下载指引。
        </p>
      </DocSection>

      <DocSection id="source-evidence" title="4. 受控源码与工作流索引">
        <ul>
          <li>
            <strong>本机只读 Agent 路由与令牌实现</strong>：<code>apps/client/src-tauri/src/http_server/routes/local_data.rs</code>、<code>apps/client/src-tauri/src/http_server/local_token.rs</code>。
          </li>
          <li>
            <strong>Bridge 鉴权策略分流</strong>：<code>apps/client/src-tauri/src/http_server/auth.rs</code>（<code>BridgeRoutePolicy</code>）。
          </li>
          <li>
            <strong>内置 QQ 机器人 CI 工作流</strong>：<code>.github/workflows/qq-dev-installer.yml</code>、<code>.github/workflows/qq-release-smoke-test.yml</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid>
        <DocCard title="本地 Agent 接入指南" href="/docs/local-agent">
          查阅 /local/profile、/local/grades、/local/timetable 完整字段与错误码表。
        </DocCard>
        <DocCard title="Tauri API 与 HTTP Bridge 手册" href="/docs/reference/tauri-api">
          查阅 127.0.0.1:4399 全部 12 大路由模块全表。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
