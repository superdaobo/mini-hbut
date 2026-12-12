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

## 受检范围

仓库内 `src-tauri/src/modules/testdata/sample_module` 是既有签名的兼容性夹具。前端契约测试会用当前源码重新打包，验证签名、入口与大小。宿主测试用合成数据覆盖拒绝、单独同意、撤权和错误来源。真实学校接口的可用性与字段仍需在获得授权的环境确认。
