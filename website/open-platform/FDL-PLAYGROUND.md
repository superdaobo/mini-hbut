# 湖工游乐场 · 从应用插槽到一次登录
本说明对应 PR #1529 的首版。FDL 插槽由管理员审核、按 commit 构建独立容器；不是把 Mini-HBUT 客户端整个搬进 NAS。

![用户与部署流程](FDL-FLOW.svg)

## 1. 两条用户路径

```mermaid
flowchart TD
    A[电脑网页 / 同手机网页 / 主端应用中心推荐] --> B[独立 HTTPS 湖工游乐场]
    B --> C[点击用 Mini-HBUT 登录]
    C --> D[student-auth 生成一次性二维码和深链]
    D --> E{使用场景}
    E -->|电脑网页| F[手机 Mini-HBUT 应用中心 或 设置/登录与安全：扫码登录校园应用]
    E -->|同手机| G[网页 在本机打开 Mini-HBUT]
    F --> H[核对应用名和共享范围：手动批准或拒绝]
    G --> H
    H -->|批准| I[设备签名及 B1 校务核验]
    I --> J[student-auth 检查 Casdoor 原主端身份]
    J --> K[原浏览器回调 · BFF 验签 · 5分钟会话]
    K --> L[原游戏 API 钱包/历史/开局/结算]
    H -->|拒绝| M[原浏览器仍未登录]
    I -->|失效| M
    J -->|失败| M
```

App 内「应用中心」与「设置 → 登录与安全」的正式扫码卡片允许**拍摄二维码（移动 Tauri）、从相册/文件选择、粘贴网页复制的登录链接**。原调试入口已移动。旧 identity 专用扫码入口不混用。相机采用系统拍照选图，**不是**连续视频帧扫描；图片不出本机，未适配的平台不显示此入口。冷/热启动通过既有 `minihbut://school-login` 分发；批准后返回原浏览器（移动可能需要手动切回），服务端轮询完成回调。旧目录记住登录不得静默批准新版 SDK 的 app_open_id 授权。新版已审核目录条目 app_id 固定 `mini-hbut-playground`，总是系统浏览器，无原生 IPC；旧版本请明确点“浏览器打开”，不要将外部网页置于原主 WebView。

## 2. FDL 构建与运行契约
- 提交组织内应用仓的固定完整 commit，再提交 slot PR；管理员审批后按 commit 构建 Linux/amd64、记录镜像 digest；仅验证清单的 CI 不等于部署。
- 独立 HTTPS 域名（申请名建议 `playground.hbut.site`，审批前不可当已存在）；`PUBLIC_URL` 必须为该 origin，不能带路径前缀。回调精确为 `https://<批准的域名>/auth/callback`。
- 根目录构建上下文，使用 `website/open-platform/Dockerfile`；它包含 SDK、两款 Vite 游戏源码和旧游戏 SDK，先构建资源再做运行阶段镜像。组织发行版使用通用文字色块，不假定有权重新分发第三方学校标志。原 App 资产不改。
- FDL 内部分容器 HTTP 8080，`BIND_HOST=0.0.0.0` **只用于隔离容器网络**，不映射宿主机端口；HTTPS 由平台代理。不挂共享盘、不挂 docker.sock。公共 SDK 静态文件由应用本身按进程限频，不信任客户端伪造的转发来源；真实边缘层仍应设置独立请求限频。另有 `GET /health` 仅本地存活检查，不查外部服务。
- Node 24 支持 `NODE_USE_ENV_PROXY=1`；FDL 出口若经代理，注入 HTTPS_PROXY / HTTP_PROXY / NO_PROXY，目标仅核实过的 student-auth 与游戏服务 HTTPS origin。确认两者真实发现文档/JWKS 与资源网络可达性；若 FDL 出口代理不允许访问，找管理员提供合规路由，不关闭 TLS/改私有地址绕过。
- 单实例、无持久化卷、初始建议 256M/0.5 CPU；短期会话在内存，容器重启或滚动更新会要求重新批准；已有正式积分仍在原资源服务，不丢账本。测试后测资源水位。
- FDL 的普通公开无登录、一般 SSO/gateway 和 Mini-HBUT 明确批准语义不同，专用插槽访问类型须由平台管理员明确批准；不直接写生产配置。

## 3. 管理员部署顺序
1. 按 [身份服务 #65](https://github.com/superdaobo/mini-hbut-student-auth/pull/65) 配置部署测试版本。原 Casdoor 主客户端保留，新增 student-auth OIDC `approval_mode: playground` 唯一测试 client、机密值和精确回调；不覆盖原有客户端数组。
2. 按 [游戏服务 #75](https://github.com/superdaobo/OCR-services/pull/75) 部署测试资源服务并四项限制；确认 canonical sub 对应原玩家。原 App 正常才继续。
3. 通过应用仓和 slot PR，构建并部署镜像。管理员注入 `MINI_HBUT_CLIENT_SECRET`（从机密配置获取）和 `MINI_HBUT_CLIENT_ID`、`MINI_HBUT_OIDC_ISSUER`、`GAME_SERVICE_ORIGIN`、`PUBLIC_URL`；后四项为非密钥配置，真实值以测试环境已核实的域名/注册值为准。
4. 查 `/health` 后回到 [实机验收清单](DEPLOYMENT.md)：匿名、电脑配手机扫码、同手机 iOS/Android 唤起、拒绝/过期、切号、账本对照、停容器回滚。全部通过，才在 student-auth 管理端上架目录条目 app_id `mini-hbut-playground`、login_mode `external`、精确 HTTPS 域名，主端应用中心和首页推荐使用动态目录；原入口保留。
5. 发版改源仓固定 commit 和 version，管理员按新 digest 滚动替换单实例；回退恢复上一 digest，仅会话重授，不做原玩家数据回滚。移除插槽和新 client 可停止网页入口，保留旧游戏和账户。

**当前不等于线上已部署**：Windows 本机没有 NAS Docker 验收；真实的组织审批、镜像部署、网络代理、Casdoor 配置和实机系统拍摄/唤起由部署方确认。

本次选定回归：客户端 122、身份服务 47、独立社团源码两款游戏真实构建及 Node/Chromium 验证均通过，Node24 注入出口代理本机冒烟通过。容器镜像尚需 FDL 实际构建与资源复验。
