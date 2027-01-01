# 2.0.0-rc.1 联调实录

范围为公开候选代码与本机合成数据。未使用真实凭据、真实数据库或生产接口。所有记录仅含结果，不附回调、令牌或个人资料。

## 独立接入复验

独立代理仅使用公开候选代码和本指南，在空目录完成 JS、TS 离线安装、严格编译和资料读取。Node 常驻服务重启后保留会话，退出后返回 401。云函数模式逐请求重建处理器，30 次请求通过。无通知撤权两次在 20.011 秒和 20.021 秒被前台心跳识别。Python 工程 10 项测试及登录、资料读取、退出、撤权均通过。此轮使用独立编写的合成签发方和回环 Redis REST，不能代替托管实例、真实设备或正式审核。

无平台账号时优先按 FastAPI 说明运行。要直接复现 Node 的本地合成登录，在完整候选源码的 SDK 目录安装锁定依赖后运行 `node --test --test-timeout=55000 tests/node-sdk.test.js`。该脚本会在回环地址启动并关闭临时签发方和存储服务，不需要配置托管实例。

## 已复现

Windows、Python 3.13.7、uv 0.9.7、Node 24.12.0、npm 11.6.2。每次检查限时 60 秒。按 [Python 说明](../../examples/python/README.md) 安装并进入示例目录。首次缺缓存，安装到工程专属虚拟环境，随后离线核对锁定的 35 个包。

```powershell
uv pip check --python .venv/Scripts/python.exe
.venv/Scripts/python.exe -m openapi_spec_validator ../../docs/2.0/openapi.yaml
.venv/Scripts/python.exe -m unittest discover -s . -v
.venv/Scripts/python.exe -m uvicorn demo:build --factory --host 127.0.0.1 --port 4312 --no-access-log --no-proxy-headers
```

- 依赖检查通过。OpenAPI 3.1 校验 `OK`。10 项 Python 测试全部通过，含换票表单、令牌、签名载荷和 UserInfo 的契约比对，单次回调、拒绝、换号身份不符、时限、资料裁剪、401、503、退出重试与在途复核期间退出。
- 本机回环服务启动成功。在第二个终端用 `.venv/Scripts/python.exe smoke.py` 实测普通登录回调、退出后 401、手动重登、昵称和心跳，合成撤权后首次心跳 401，随后会话未登录。
- `node browser-smoke.mjs /path/to/candidate/src/browser.js` 分别连接浏览器候选源码和离线安装的包。两次均返回 `OK browser SDK / FastAPI`。这里的导航和 Cookie 由 Node 模拟，测试主动触发心跳，没有测真实设备的定时调度。

初轮使用浏览器 `e77971f6b` 与 Node `cdf65c53f`。后续心跳、回跳和头像契约已修正。打包必须使用同时包含 #1612 和 #1615 最新修改的联合源码，不能仅取旧服务端分支的浏览器文件。最终版本与测试证据见 #1622。安装使用本地生成的 tgz 和空消费目录。

```sh
node --test --test-timeout=30000 tests/browser-sdk.test.js tests/node-sdk.test.js
npm pack --offline --ignore-scripts --pack-destination /path/to/consumer
```

在消费目录按 [接入指南](README.md) 安装本地包和指定版本的 Express、TypeScript 与声明，再执行以下核对。

```sh
node /path/to/open-platform/docs/2.0/check-sdk.mjs .
node node_modules/typescript/bin/tsc --strict --noEmit --module NodeNext --target ES2022 node_modules/@mini-hbut/campus-sdk/examples/node/profile.ts node_modules/@mini-hbut/campus-sdk/examples/browser/profile.ts
```

- 15 项 JS 测试全部通过。涵盖浏览器接口、Node 本机 HTTP 服务重启、模拟存储与云函数冷启动、撤回、切号、到期、平台不可用和注销重试。
- Node 候选打包、离线安装、三个导出入口、声明文件、服务与函数入口检查以及两份 TS 示例严格检查通过。包内浏览器与服务端实现分别与对应候选源码一致。未发布到注册表。

## 独立接入者复验单

请未参与平台开发的个人开发者只使用本版本公开源码和配套测试配置。从空目录开始，按 [接入指南](README.md) 执行。每项记录日期、版本、终端类型、步骤、预期和实际结果。受阻时写清停在哪一步、可见错误分类和需要的帮助。禁止粘贴请求详情或完整日志。

| 步骤 | 成功信号 | 当前缺口 |
|---|---|---|
| 获取最终整合版，离线安装并校验 | 版本一致、三入口与 TS 通过 | 浏览器和 Node 最新候选已在联合目录复跑，通过 |
| 在主 App 完成申请和审核 | 测试与正式配置可区分，知道如何单次领取 | 未提交真实申请，待获准的测试流程演练 |
| 按 Python 指南从空环境启动 | OpenAPI、单测、回环脚本全部通过 | 自测与独立代理复现均通过，人工验收待做 |
| JS/TS 页面连 Node 或 Python | 同意、拒绝、刷新、子路径或固定首页恢复均符合模板说明 | 待真实浏览器和 App 回跳 |
| 常驻服务与 HTTP 云函数 | 重启、跨实例、冷启动和共享存储通过 | 已测合成环境，待获准的托管环境 |
| 两个可选范围各自同意、清空和撤回 | 缺字段立即隐藏，不越权显示；退出保留同意，手动重登 | 待测试平台的真实资料选择流程 |
| 禁用通知并撤回，模拟 503 和短令牌到期 | 前台 60 秒内停止使用旧状态，关键操作即时拒绝，恢复后重新核对 | 合成服务已测前台计时，待真机休眠恢复和测试平台联调 |
| 依 [迁移指南](migration.md) 演练轮换、监控和回退 | 识别故障并恢复，旧会话和撤回字段不复活 | 未轮换真实凭据、未切流，待隔离演练 |

以上复验仅覆盖隔离环境。未完成项保持待验，不据此认定已通过上线审核。
