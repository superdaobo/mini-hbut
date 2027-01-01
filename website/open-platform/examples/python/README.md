# FastAPI 普通应用接入工程

与 [SDK 2.0.0-rc.1 浏览器、Node 和云函数](../../docs/2.0/README.md) 共用 [OpenAPI](../../docs/2.0/openapi.yaml)。演示默认只连本机。无 npm 包、主 App 账号或平台配置也能运行。测试使用临时签名密钥、合成账号和内存状态。

## 本机跑通

在公开源码的 `website/open-platform/examples/python` 下使用 Python 3.13 和 uv。以下为 PowerShell 命令，其他系统将 `.venv/Scripts/python.exe` 换为 `.venv/bin/python`。首次缺缓存时从获准的依赖源安装相同的 `requirements.txt`，去掉安装命令中的 `--offline`。`requirements.in` 是直接依赖清单。

```powershell
uv venv --python 3.13 .venv
uv pip install --offline --python .venv/Scripts/python.exe -r requirements.txt
.venv/Scripts/python.exe -m openapi_spec_validator ../../docs/2.0/openapi.yaml
.venv/Scripts/python.exe -m unittest -v test_app
.venv/Scripts/python.exe -m uvicorn demo:build --factory --host 127.0.0.1 --port 4312 --no-access-log --no-proxy-headers
```

保留服务，在同目录另一终端运行以下命令。每项验证限时 60 秒，完成后在服务终端按 Ctrl+C。端口占用时先确认本机已有进程，避免把测试请求发给其他程序。

```powershell
.venv/Scripts/python.exe smoke.py
```

看到 `OK login / callback / logout / manual login / profile / heartbeat / revoke` 即表示完整演示通过。若还要验证浏览器包，在已安装候选包的消费工程中运行 `node /path/to/examples/python/browser-smoke.mjs ./node_modules/@mini-hbut/campus-sdk/src/browser.js`。应出现 `OK browser SDK / FastAPI`。这里用 Node 模拟导航和 Cookie，真实浏览器仍需独立验证。

| 操作 | 本地输入 | 预期输出 |
|---|---|---|
| 普通登录 | 同源 POST `/auth/login`，JSON `{}` | 保存 HttpOnly Cookie，按 `authorization_url` 导航 |
| 回调 | 演示授权页自动模拟同意，携同一 Cookie 访问 `/auth/callback` | 303 到 `/`，GET `/api/me` 只有最小身份，没有 `profile` |
| 退出 | POST `/auth/logout` | `authenticated:false`，再次读资料返回 401 |
| 手动申请资料 | 再次 POST 登录，正文 `{"scopes":["display_profile"]}` | 回跳后 `profile.nickname` 为合成用户。简介另需 `profile_bio` |
| 实时复核 | POST `/auth/heartbeat` 或 GET `/auth/session` | 200 和当前范围。资料与业务接口每次都单独复核 |
| 合成撤权 | POST `/demo/revoke`，再 POST 心跳 | 首次心跳 401，读会话为未登录。此演示路由仅存在于 `demo:build` |

示例返回 JSON，`smoke.py` 模拟页面操作。浏览器应在同源向 `/auth/login` 发送 JSON，所有 POST 必须带匹配的 Origin。只接受 `return_to: "/"`，不支持自动登录。接入自有页面时由 HTTPS 入口在 `/` 提供页面，把 `/auth/*`、`/api/me` 交给 FastAPI。使用 [浏览器代码](../../docs/2.0/README.md) 时改成 `appPath: '/'`，登录参数显式加 `returnTo: '/'`。处理 `auth=denied` 和 `auth=failed` 后清理查询参数。

## 已获准的隔离测试环境

1. 按 [申请步骤](../../docs/2.0/README.md) 取得测试配置，只用合成数据。固定登记同源 HTTPS 回调 `/auth/callback`。在服务端安全注入 `PUBLIC_URL`、`MINI_HBUT_OIDC_ISSUER`、`MINI_HBUT_CLIENT_ID`、`MINI_HBUT_CLIENT_SECRET`。两个源不带末尾斜杠、路径和查询串。
2. 启动 `.venv/Scripts/python.exe -m uvicorn app:configured --factory --host 127.0.0.1 --port 4312 --workers 1 --no-access-log --no-proxy-headers`，由 HTTPS 入口保留 Host、Origin 和 Cookie。该入口不会注册演示授权和撤权路由。严禁把 `demo:build` 对外暴露。
3. 让本人通过 App 批准或拒绝，在主 App 撤回。用同一浏览器验证退出、手动重登和撤回后的首次请求。平台 401 会清会话。503 拒绝访问，回调中的 `RESTART_LOGIN` 需重新发起，退出中的 `RETRY_LOGOUT` 需重试退出。
4. 新业务读写要复用 `app.py` 的实时身份检查，在执行业务前再次确认本地权限。`provider.py` 校验发现元数据、RS256、时间、一次性 nonce、身份和授权交集。前台复核建议 30 秒一次，后台恢复立即复核。访问令牌至多 300 秒，心跳不续期。

## 上线前必须替换或补齐

- 此工程为单进程演示，重启后所有会话丢失。最多同时保留 1024 条事务和会话，请求到来时清过期记录。新的手动登录会替换本地旧会话，拒绝后需重新登录。正式接入应使用按环境和客户端隔离的共享原子存储、TTL、加密和容量控制，测试并发回调、切号、退出竞争和重启恢复。
- 入口设置速率和请求体限制，关闭敏感日志与缓存。每次关键操作实时复核，503 不回退到缓存。针对资料清除、用户撤权和退出分别处理。检查 [部署、密钥轮换、监控、回退](../../docs/2.0/migration.md) 和 [未验项](../../docs/2.0/verification.md)。
