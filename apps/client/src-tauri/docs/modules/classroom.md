# 空教室查询

桌面端和移动端通过 `AcademicReadService` 共用查询、校历和缓存。学生数据由 `src/http_client/academic/classroom_student.rs` 读取，`src/modules/classroom.rs` 为旧 Rust 调用方保留原来的方法签名。教师走独立的只读资源域。

## 学生查询流程

1. 从学生教务菜单进入空教室查询页。读取 `GET /admin/xsd/pkgl/kjscx/kjscx` 的 `jxldm` 选项，保留学校的楼名与编码。页面解析失败时不再用内置楼名冒充在线目录。
2. 在一次请求内确定学期、周次、星期和节次。向同站的 `POST /admin/xsd/pkgl/kjscx/getKxjscx?gridtype=jqgrid` 提交表单，时间字段为 `xnxq`、`zcStr`、`xqStr` 和 `jcStr`。从当前账号当天的目录能唯一确定楼栋代码时，一并发送 `jxldm`。只有旧楼名、缺少目录或对应多个代码时，在完整结果中按楼名筛选。「三教」可以匹配「3号教学楼」，不能匹配「13教」。
3. 核对业务返回码、页码、总条数、总页数、行结构、教室唯一性和查询范围。先验第一页，再每次最多取两页，按页码合并。上限为 12 页、5,000 条。缺页、重复或页间总数变化均丢弃本次不完整结果。
4. 学生查询返回多个节次共同空闲的教室。校历能够确认日期、且完整查询成功时显示空闲。缺少可靠日期或恢复离线快照时显示状态未知。空结果、无权限、登录过期和格式异常分别处理。

## 为什么不能沿用旧标记

在同一栋楼分别查询第 1–2 节、第 5–6 节和两组节次的组合。前两次结果集合不同，第三次正好等于两者交集。同一间教室的 `jyzt` 未随时段变化。旧的逐行标记会漏掉学生查询返回的空教室。该验证只适用于学生菜单，不能据此推断教师资源目录的语义，也不代表教室可被预约。

## 回归验证

- 在客户端目录执行 `cargo test --manifest-path src-tauri/Cargo.toml --lib --features bridge classroom`，用本地模拟服务检查请求字段、分页、异常分类、缓存隔离和旧版调用。
- 在客户端目录执行 `npx vitest run --config vitest.ci.config.ts classroom api_reliability teacher_academic_query_contract`，核对过期、筛选变更与失败时的展示。
- 联调时只对正常登录的学生开放其原有查询功能。学校返回的个人信息、请求头、账号、原始响应和会话数据不应留在测试记录中。
