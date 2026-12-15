# 学生评教（#439）

## 入口与范围

登录学生账号后，在教务服务或首页搜索“学生评教”。App 显示问卷列表、截止时间、课程和提交进度。填写、暂存、确认提交由[超星学生评教](https://newes.chaoxing.com/pj/frontv2/evaluateList/whatIEvaluated?_CP_=pj)处理。系统浏览器的登录状态与 App 独立，填写前请核对账号。

## 读取协议

原生端只访问 `https://newes.chaoxing.com` 下的两个 GET 地址，使用当前登录会话。所有学期对应 `semesterId=-1`，分页从 1 开始，每页请求 50 条。

| Tauri 命令 | 超星路径 | 成功响应 |
| --- | --- | --- |
| `teaching_eval_list` | `/pj/newesReceptionV2/GetMyEvaluationList` | `items` 含问卷编号、标题、类型、时间、发放状态及个人完成进度 |
| `teaching_eval_form` | 校验问卷归属后读取 `/pj/newesReceptionV2/GetMyEvaluationQuestionnaireById` | 最新 `items` 和 `detail`，其中 `eval_id` 为字符串，`targets` 只含评价对象及提交状态 |

- 两个读取命令接受当前账号 `studentId`，详情另需字符串 `evalId`。问卷编号按十进制字符串跨桥传递，避免前端整数舍入。
- 只有超星明确返回 `status=true` 且 `data.list` 条数与 `data.count` 一致才展示结果。分页总数改变、标识重复、缺页、登录页或异常响应均不能表示空列表。
- `success=true` 和 `protocol_ready=true` 仅表示本次读取成功。失败返回本地 `error_code`，不透传服务端错误原文。切换账号、退出和重新登录会使旧请求失效。
- `questionnaireStatus` 的 0、1、2 分别表示进行中、已结束、未开始。`isStopSend=1` 表示暂停。仅明确进行中、未暂停且 `hasFinished=0` 的问卷排入待评。
- 课程 `submitStatus` 的 0、1、2 分别表示未评、暂存、已提交。提交后 `alreadyObject.isAudit=1` 显示审核中。App 不保存评分、评语或答卷。

## 官方页面与写操作

官网桌面详情页依赖从列表跳转时设置的列信息。为避免直接打开时缺少课程列，两端的待评、已完成详情分别进入官网移动版的 `ungrand` 和 `grand` 页面。其他状态和列表页的官网按钮均打开原始“我评价的”入口。

用户主动打开官网后，App 在重新获得焦点或恢复可见时刷新一次，也可以手动刷新。实际进度以重新查询的结果为准。应用不向浏览器传递学号、登录凭据或答案。

`teaching_eval_submit` 保留给旧客户端，始终返回 `success=false` 和 `error_code=official_required`，不发送写请求。旧版自动满分和跳过确认偏好不再参与流程。#439 的原生填卷与自动提交部分未实现。

## 本地验收

在 `apps/client` 下运行。浏览器验收使用已构建的前端和本地模拟数据，需先安装项目的 Playwright 依赖。

```sh
npx vitest run --config vitest.ci.config.ts src/features/academic/teachingEvaluation.spec.ts src/features/academic/useTeachingEvaluation.spec.ts src/utils/teaching_eval_contract.spec.ts
cargo test --manifest-path src-tauri/Cargo.toml --lib teaching_eval
npm run build
node scripts/ci/teaching_eval_smoke.mjs
```

在线复核仅核对读取是否成功、字段形状和耗时。不要将账号、课程、教师、原始响应、请求头或个人答卷写入日志、截图或测试样本。
