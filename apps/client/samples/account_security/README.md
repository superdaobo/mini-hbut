# 样例模块「校园门户查询」

示例保留原目录名与模块标识 `account_security`。进入页面后，先在宿主右上角的「权限」勾选所需项目，再点击对应的「查询」。页面加载不会自动取数。

| 申请的能力 | 模块可见内容 |
|---|---|
| `school.portal_client_ip` | 门户识别的网络 IP |
| `school.portal_page_view` | 门户首页是否已配置卡片布局 |

两个只读接口都不提供登录设备或最近登录记录。宿主验证当前文档与签名、当前账号及用户选项，通过固定的校园接口代取数据。微应用收不到凭据、完整页面配置或原始响应头。每次刷新、离开模块或切换账号都会撤销授权。

## 文件与调试

`host.js` 实现校验宿主来源、请求超时与页面清理。可复制到其他无构建步骤的微应用。用 `parse.js` 组装接口参数、解析受限响应，`main.js` 只负责页面交互。深浅色样式跟随运行环境。

从 `apps/client` 运行下列命令。

```bash
node scripts/build_sample_module.mjs --version 1.1.0 --release-seq 2
node scripts/verify_module_artifact.mjs --dir dist-modules/account_security-1.1.0
npm run test:ci -- useModuleAccess module_artifact_pipeline sample_module_parse
```

示例脚本只用调试密钥签发，输出 `bundle.zip`、`manifest.json` 和 `canonical.txt`。重复构建会覆盖这三个产物。正式发布使用单独的签名流程，对包执行 `verify_module_artifact.mjs --dir <产物目录> --release`。签名覆盖下载地址、嵌入地址及实际包大小。发布前需要换用正式地址与签名。

## 预检自己的静态模块

先在自己的项目中构建，把包含 `index.html` 的静态目录交给打包工具。下面的路径相对于 `apps/client`。自定义模块默认不申请任何能力，需要时可传 `--permissions school.portal_page_view` 等以逗号分隔的条目。预检会对照当前 Rust 宿主的信任根、协议和能力表，校验发布序号、包内路径、摘要与体积限制。

```bash
node scripts/build_sample_module.mjs --source ./my-tool/dist --module-id my_tool --name 我的校园工具 --out ./dist-modules/my_tool
npm run module:preflight -- --dir ./dist-modules/my_tool
```

需要执行页面脚本时只检查自己信任的构建。双主题预检复用 `identity-platform/e2e` 的 Playwright 依赖和 Chromium，也可通过 `CHROME_PATH` 指定本机 Chrome。只运行静态预检无需浏览器。下面的命令使用上文已打包的校园门户示例。

```bash
npm run module:preflight -- --dir dist-modules/account_security-1.1.0 --visual --screenshots dist-modules/preview
node --test scripts/ci/module_visual.spec.mjs
```

浏览器在临时上下文内从已验签的 ZIP 读取页面，使用独立的模拟宿主和模块来源，拒绝联网、弹窗和额外导航。检查 320×568 与 390×844 两种视口的浅色与深色首屏、资源缺失、横向溢出、常用控件的无障碍名称与主区域配色变化。截图目录可省略。纯画布、自定义滚动控件或仅调整局部颜色的页面还需人工复核。此检查不提供真实校园桥、登录状态、生产签名或发布权限，也不能替代对第三方代码的审核。

## 受检范围

仓库内 `src-tauri/src/modules/testdata/sample_module` 是既有签名的兼容性夹具。前端契约测试会用当前源码重新打包，验证签名、入口与大小。宿主测试用合成数据覆盖拒绝、单独同意、撤权和错误来源。真实学校接口的可用性与字段仍需在获得授权的环境确认。
