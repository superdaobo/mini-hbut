# Game Platform 游戏 Registry（game-registry）

> - 文档编号：#901 交付物 D
> - 配套：`docs/game-platform/protocol-v1.md`（§2 字段表、§4 result envelope、§3.2 T5 风控上限）、`docs/game-platform/trust-model.md`（三档信任）、`docs/game-platform/compatibility.md`（§4 Rollout 阶段判定）
> - **本文件是 game_id 与 per-game 语义的唯一权威清单**；客户端 / SDK / 后端三方不得各自解释
> - 经典 1..11 顺序不变，街机新作只追加 12、13。游乐场展示白名单见 §3.1。
> - 街机化冻结据主仓 4dfa0014d / OCR-services 3050231；以下旧实现的行号属于历史证据。
> - 原有引用格式 `相对路径:行号`，基于 `origin/main` = `1b8b755d`

---

## 1. ID 规则（不可违反）

| # | 规则 | 说明 |
|---|---|---|
| R1 | **game_id 一经发布不可复用** | 即使游戏下架、改名、重写，`game_id` 也不得转给另一个游戏。id 是历史数据（`game_rank_runs.game_id`、V2 `runs.game_id`、结算、赛季）的关联键；复用会让两段历史混为一谈且无法对账 |
| R2 | **slug 与 display name 分离** | `game_id` = slug（`^[a-z0-9_]{3,64}$`）；展示名在 `module.json.name` 与客户端 `module_center.js` 的 `name`（`apps/client/src/utils/module_center.js:8`），由 i18n 负责多语言。禁止中文/大写/空格进 `game_id` |
| R3 | **目录名必须等于 game_id** | 契约测试强制 `mod.dirName === mod.id`（`apps/client/src/utils/website_game_modules_contract.spec.ts:112`） |
| R4 | **禁用 = `module.json.disabled: true`** | 构建脚本读取并跳过整个模块（`scripts/build_website_modules.mjs:240-247`）；产物与 catalog 不含该 id；客户端内置 `DEFAULT_MODULE_CENTER` 也不得包含它 |
| R5 | **禁用不等于删除** | 源码目录、历史数据、`game_rank_runs` 记录全部保留；V2 registry 登记 `status=disabled`，调用 V2 返回 `404 GAME_DISABLED` |
| R6 | **恢复 = 删除 `disabled` 字段 + 保留原 id/order** | 恢复必须沿用原 `game_id`（R1）；`order` 冲突时只允许改 `order`（需三方同步），不允许改 id；恢复需重跑构建 + 三方契约测试 + 真机验收 |
| R7 | **order 冲突处理** | 当前 `hugongda_escape/module.json` 的 `order: 5` 与 `hbut_monopoly` 冲突；因 disabled 被 `enabledModules()` 过滤（`website_game_modules_contract.spec.ts:38`），现网无影响。恢复该游戏前必须先解决冲突（插入 1..N 整数序列且不打乱既有相对顺序） |
| R8 | **新增只能追加** | 新 id 的 order = 当前最大 + 1；禁止插入既有 id 之间（会破坏 `website_game_modules_contract.spec.ts:95-108` 的顺序断言） |
| R9 | **三方同源** | 任何 id/order/ranked/metric 变更必须三方同 PR 更新（§6），缺一处即 CI 红 |

---

## 2. registry 字段清单（服务端权威 schema）

`modules/game_platform/registry.py`（#903 新建）必须为每个 game 提供以下字段；`GET /api/game-platform/v1/meta` 暴露可公开子集（不含内部阈值）：

| 字段 | 类型 | 取值/约束 | 用途 | 公开 |
|---|---|---|---|---|
| `game_id` | string | `^[a-z0-9_]{3,64}$`，与 §3 表逐字一致 | 主键 | 是 |
| `display_name` | string | 中文展示名（与 `module_center.js` 一致） | 展示 | 是 |
| `status` | enum | `active` / `disabled` / `legacy_only` | 决定 `GAME_DISABLED` / `LEGACY_ONLY` | 是 |
| `ranked` | bool | 是否进 V2 排行榜（classic/verified/season 的准入前提） | 榜与结算准入 | 是 |
| `classic_mirror` | bool | 是否允许 dual-write 投影到 Legacy 经典榜（`compatibility.md` §3.1） | 投影准入门 | 是 |
| **`legacy_compatible`** | **bool** | **该游戏是否有可用的 Legacy `/api/game-rank/*` 提交通道；`false` 时客户端在 V2 不可用时只能 `standalone`，不得回落 Legacy** | **降级目标判定（`protocol-v1.md` §1.3/§5、`trust-model.md` §2.1）** | 是 |
| `season_eligible` | bool | 是否允许进 Verified Season | 赛季准入门 | 是 |
| `result_schema_version` | int | 该游戏 `result.extra` 的 schema 版本（envelope 基础版本恒为 1） | 校验 | 是 |
| `metric.name` | string | `^[a-z][a-z0-9_]{1,31}$`；必须等于 §4 声明值 | 校验 + 排序语义 | 是 |
| `metric.max` | int | 该 metric 的合法上限（§4 给出证据），超出 → `QUARANTINED`（`protocol-v1.md` §3.2 T5 ②） | 风控 | 是 |
| `metric.semantics` | enum | `progress_index` / `count` / `value` / `historical_best` / `none` | 防语义误用 | 是 |
| `score.max` | int | 该游戏 `score` 的合法上限（默认 `1000000000`） | 风控 | 是 |
| `extra_schema` | object | per-game `extra` 的 JSON Schema（键名/类型/上限） | `SCHEMA_INVALID` 判定 | 否（体积原因） |
| `min_client_version` | string | 软门禁（可空 = 不设） | `CLIENT_VERSION_TOO_OLD` | 是 |
| `ended_reason_map` | object | Legacy 值 → V2 枚举（§5） | 归一化 | 是 |
| `legacy_max_level_rule` | string | Legacy `max_level` 与 `metric.value` 的换算表达式（§4） | dual-write 反算 | 是 |
| `economy_enabled` | bool | 该游戏是否参与 XP/coin 结算（数值规则由 #909） | 结算准入 | 否（随 flag） |

---

## 3. 全量 game_id registry（13 active + 1 disabled）

> `legacy_compatible` 是本轮新增字段（决定降级目标）；`season_eligible` 用于 §4 赛季准入。

| # | game_id | 显示名 | order | status | ranked | classic_mirror | legacy_compatible | season_eligible | schema_version | metric.name | metric.max | 主要 metric 语义 | 特殊说明 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `hecheng_hugongda` | 合成湖工大 | 1 | active | 是 | 是 | **是** | 是 | 1 | `school_level` | 9 | 合成到的最高学校等级（0 基） | 一局只提交一次（`App.vue:1111`）；`game_rank.js` 用全局共享 storage key（`utils/game_rank.js:4`），#907a 需消除串味 |
| 2 | `jump_out_hbut` | 跳出湖工大 | 2 | active | 是 | 是 | **是** | 是 | 1 | `jump_count` | 100000 | 本局跳跃次数 | **异构旧协议**：snake_case、不 throw、无默认 API base（`utils/game_rank.js:115-136`）；#904 单独适配 |
| 3 | `hbut_2048` | 2048 湖工大版 | 3 | active | 是 | 是 | **是** | 是 | 1 | `max_tile` | 131072 | 本局最大方块数值（2^17 理论上限） | **仅当无步可走**才提交（`game/GameManager.js:177-185`）；`ended_reason ∈ {win, game_over}` |
| 4 | `clumsy_bird_hbut` | 笨鸟先飞 | 4 | active | 是 | 是 | **是** | 是 | 1 | `best_score_legacy` | 100000 | **历史最高分**（非本局），`semantics=historical_best` | 全仓唯一异类（`main.js:142` + `game/FlappyGame.js:355-365`）；V2 主排序用本局 `score`，Legacy 镜像仍写 bestScore（U-R4） |
| 5 | `hbut_monopoly` | 湖工大富翁 | 5 | active | 是 | 是 | **是** | 是 | 1 | `stage_index` | 2 | 阶段索引（0 基；3 阶段：`monopoly.js:10-38`） | Legacy `max_level = value + 1`；`score = credits*100 + influence*100 + max(0,coins)`（`monopoly.js:642-648`） |
| 6 | `hbut_miner` | 湖工矿工 | 6 | active | 是 | 是 | **是** | 是 | 1 | `level_index` | 31 | 关卡索引 0..31（旧版 7 关） | Legacy `max_level = value + 1`；rAF tick 轮询终局（`main.js:467-474`） |
| 7 | `hbut_memory_match` | 湖工记忆牌 | 7 | active | 是 | 是 | **是** | 是 | 1 | `level_index` | 15 | 关卡索引 0..15（旧版 4 关） | 同上；rAF tick 轮询终局（`main.js:383-396`） |
| 8 | `hbut_gomoku` | 湖工五子棋 | 8 | active | **否** | **否** | **否** | **否**（待 #908） | —（待定） | —（待定） | — | 无 game_rank.js；只有 relay（`ocr-service/runtime/entrypoint.py:3636-3750`），胜负当前由客户端判定（`game/online.js:683,738`） | 目标 `server_verified_match`（#908）；在此之前不 rank、不发奖、不进经典榜、V2 不可用时只能 standalone |
| 9 | `hbut_stack` | 湖工叠塔 | 9 | active | 是 | 是 | **是** | 是 | 1 | `layers` | 100000 | 已叠层数（0 基） | SDK 首个参考接入游戏（逻辑最简） |
| 10 | `hbut_parking` | 湖工挪车 | 10 | active | 是 | 是 | **是** | 是 | 1 | `cleared_levels` | 48 | 已通关数（旧版 6 关） | **只有通关（`won`）才提交**（`main.js:225-230`）；`score = cleared*10000 - steps*10 - seconds`（`game/parking.js:7-15`） |
| 11 | `hbut_match3` | 湖工消消乐 | 11 | active | 是 | 是 | **是** | 是 | 1 | `score_only` | 0 | 无等级语义（`metric.value` 恒 0），排序只看 `score` | **Legacy `max_level` 硬编码 1**（`main.js:104`）；dual-write 反算必须写回 1（U-R1/U5） |
| 12 | `hbut_campus_dash` | 湖工跑酷 | 12 | active | 是 | 否 | 否 | 是 | 1 | `distance_m` | 1000000 | value：本局米数 | 纯 V2，无经典榜 |
| 13 | `hbut_fox_trap` | 围住小狐 | 13 | active | 是 | 否 | 否 | 是 | 1 | `cleared_stages` | 256 | count：本局真实围捕成功关数 | 纯 V2，无经典榜 |
| — | `hugongda_escape` | 湖工大逃生 | 5（冲突，见 R7） | **disabled** | 否 | 否 | **否** | 否 | — | — | — | 无 `game_rank.js` | `module.json:10` 的 `disabled: true`；不进构建/catalog/模块中心；调用 V2 → `404 GAME_DISABLED` |

---


### 3.1 街机化冻结：12 个展位，11 个分数游戏 + 1 个对战专区

这是 **登记录入**，不是上线通知。大富翁仍为 active，保护旧客户端与历史，不进游乐场；逃生继续 disabled、不构建。既有 App 宿主名单不因 CDN 上架自动扩展。两个新 module.json 在 C09/C10 提供真实 project 与测试前**暂时 disabled**，避免发布空入口；游戏所有者交单时删掉 disabled，D1 验证两者已通过正式构建并出现在静态 catalog。DB 不删除/回填任何历史行。

- 纸飞机：`score` 总是**本局**技巧得分；`best_score_legacy` 仅保留一贯的历史最佳语义，不能表示本局距离或决定新局排名；当局米数可用可选 `extra.distanceM`。无尽消消乐与订单模式统一用实际 `score`，metric.score_only 恒 0；`extra.levelIndex` 是 0 基的关卡，不把 20 关当 metric。
- 矿工（0..31）、记忆（0..15）都是 0 基关号，挪车是**已通关数**（0..48），均包含上界；不会把旧局数据重解释为新分值。跑酷 `distance_m` 为本局完整米数，`score` 可以含技巧奖励；围狐 `cleared_stages` 为本局真正围成的关数（0..256，失败开局为 0），不是关卡下标、历史累计或钱包积分。五子棋禁止传普通 finish，不参与个人分数榜。
- 新两款只接受正式 V2；缺少已批准会话，不自动降级写历史榜。`board=verified` 是协议 §9 的纯 V2 分数榜；现有总 XP 和经典榜不能顶替。若后端未实现该读接口，明确显示暂不可用并由 D1 补齐。纯 V2 registry 标志本身不会拦住既有 `_maybe_project_to_legacy` 入队；集成需在正向入口接 `supports_classic_projection(game_id)`，确认旧游戏仍可投影、新游戏无 outbox 或旧行。不得用关闭全局双写来解决新游戏问题。
- 所有额外字段均可省、禁止未声明字段；类型与上限如下为**三方可机读冻结件**，不包含任何凭证。封闭 JSON 为构建/测试使用；SDK 不内置第二份完整名单。新模块的 `arcade_contract` 直接传给 `createRegistryGameAdapter`；旧模块仍可使用自己适配器与宿主覆盖，C 阶段照下表更新本游戏的 max/字段。类型错误不可静默进榜。阈值以游戏协议和后端为最终准据，超出单游戏 metric.max 的上报会被风控隔离、不会结算。
- 两端同步复核：OCR 根运行 `python -m pytest -q tests/test_game_platform_registry.py`，在专用本机 PG 另跑 `tests/test_game_platform_arcade_pg.py`，真实 HTTP 验证两款各一局、再次 finish 仍各一份结算/账本。主仓 `apps/client` 跑 `npx vitest run src/utils/website_game_modules_contract.spec.ts`；检验本文片段、模块和适配器。下方字段可同 OCR `get_game(id).public_snapshot()` 及 `extra_schema` 对照；updated_at 不作为契约。两仓一次对照：`node website/modules-src/_sdk/tests/arcade-contract-crosscheck.mjs <OCR工作树路径>`；纯离线、无数据库写入。

<!-- arcade-contracts:v1 -->
```json
[
  {"game_id":"hecheng_hugongda","order":1,"display_name":"合成湖工大","status":"active","ranked":true,"classic_mirror":true,"legacy_compatible":true,"season_eligible":true,"result_schema_version":1,"metric":{"name":"school_level","max":9,"semantics":"progress_index"},"score_max":1000000000,"legacy_max_level_rule":"identity","ended_reason_map":{"cleared":"cleared","failed":"failed"},"extra_schema":{"type":"object","additionalProperties":false,"properties":{"source":{"type":"string"},"is_mobile":{"type":"boolean"},"from":{"type":"string"},"runtime":{"type":"string"}}},"economy_enabled":false},
  {"game_id":"jump_out_hbut","order":2,"display_name":"跳出湖工大","status":"active","ranked":true,"classic_mirror":true,"legacy_compatible":true,"season_eligible":true,"result_schema_version":1,"metric":{"name":"jump_count","max":100000,"semantics":"count"},"score_max":1000000000,"legacy_max_level_rule":"identity","ended_reason_map":{"fall":"lost"},"extra_schema":{"type":"object","additionalProperties":false,"properties":{"comboPeak":{"type":"integer","maximum":100000},"perfectLandings":{"type":"integer","maximum":100000}}},"economy_enabled":false},
  {"game_id":"hbut_2048","order":3,"display_name":"2048 湖工大版","status":"active","ranked":true,"classic_mirror":true,"legacy_compatible":true,"season_eligible":true,"result_schema_version":1,"metric":{"name":"max_tile","max":131072,"semantics":"value"},"score_max":1000000000,"legacy_max_level_rule":"identity","ended_reason_map":{"win":"won","game_over":"game_over"},"extra_schema":{"type":"object","additionalProperties":false,"properties":{"maxTile":{"type":"integer","maximum":131072}}},"economy_enabled":false},
  {"game_id":"clumsy_bird_hbut","order":4,"display_name":"笨鸟先飞","status":"active","ranked":true,"classic_mirror":true,"legacy_compatible":true,"season_eligible":true,"result_schema_version":1,"metric":{"name":"best_score_legacy","max":100000,"semantics":"historical_best"},"score_max":1000000000,"legacy_max_level_rule":"identity","ended_reason_map":{"collision":"collision"},"extra_schema":{"type":"object","additionalProperties":false,"properties":{"distanceM":{"type":"integer","maximum":1000000},"ringsPassed":{"type":"integer","maximum":100000},"dashCount":{"type":"integer","maximum":100000}}},"economy_enabled":false},
  {"game_id":"hbut_miner","order":6,"display_name":"湖工矿工","status":"active","ranked":true,"classic_mirror":true,"legacy_compatible":true,"season_eligible":true,"result_schema_version":1,"metric":{"name":"level_index","max":31,"semantics":"progress_index"},"score_max":1000000000,"legacy_max_level_rule":"plus_one","ended_reason_map":{"won":"won","lost":"lost"},"extra_schema":{"type":"object","additionalProperties":false,"properties":{"levelName":{"type":"string"},"targetScore":{"type":"integer"},"bombsUsed":{"type":"integer","maximum":1000}}},"economy_enabled":false},
  {"game_id":"hbut_memory_match","order":7,"display_name":"湖工记忆牌","status":"active","ranked":true,"classic_mirror":true,"legacy_compatible":true,"season_eligible":true,"result_schema_version":1,"metric":{"name":"level_index","max":15,"semantics":"progress_index"},"score_max":1000000000,"legacy_max_level_rule":"plus_one","ended_reason_map":{"won":"won","lost":"lost"},"extra_schema":{"type":"object","additionalProperties":false,"properties":{"mistakes":{"type":"integer"},"levelIndex":{"type":"integer"},"combo":{"type":"integer"},"swapCount":{"type":"integer","maximum":1000}}},"economy_enabled":false},
  {"game_id":"hbut_gomoku","order":8,"display_name":"湖工五子棋","status":"active","ranked":false,"classic_mirror":false,"legacy_compatible":false,"season_eligible":false,"result_schema_version":1,"metric":null,"score_max":1000000000,"legacy_max_level_rule":"identity","ended_reason_map":{},"extra_schema":{"type":"object","additionalProperties":false,"properties":{}},"economy_enabled":false},
  {"game_id":"hbut_stack","order":9,"display_name":"湖工叠塔","status":"active","ranked":true,"classic_mirror":true,"legacy_compatible":true,"season_eligible":true,"result_schema_version":1,"metric":{"name":"layers","max":100000,"semantics":"count"},"score_max":1000000000,"legacy_max_level_rule":"identity","ended_reason_map":{"lost":"lost"},"extra_schema":{"type":"object","additionalProperties":false,"properties":{"perfectCount":{"type":"integer"},"perfectCombo":{"type":"integer"},"repairsUsed":{"type":"integer","maximum":2}}},"economy_enabled":false},
  {"game_id":"hbut_parking","order":10,"display_name":"湖工挪车","status":"active","ranked":true,"classic_mirror":true,"legacy_compatible":true,"season_eligible":true,"result_schema_version":1,"metric":{"name":"cleared_levels","max":48,"semantics":"count"},"score_max":1000000000,"legacy_max_level_rule":"identity","ended_reason_map":{"won":"cleared"},"extra_schema":{"type":"object","additionalProperties":false,"properties":{"clearedLevels":{"type":"integer"},"totalSteps":{"type":"integer"},"levelIndex":{"type":"integer"},"hintsUsed":{"type":"integer","maximum":1000},"undosUsed":{"type":"integer","maximum":10000},"stars":{"type":"integer","maximum":3}}},"economy_enabled":false},
  {"game_id":"hbut_match3","order":11,"display_name":"湖工消消乐","status":"active","ranked":true,"classic_mirror":true,"legacy_compatible":true,"season_eligible":true,"result_schema_version":1,"metric":{"name":"score_only","max":0,"semantics":"none"},"score_max":1000000000,"legacy_max_level_rule":"constant_1","ended_reason_map":{"lost":"lost"},"extra_schema":{"type":"object","additionalProperties":false,"properties":{"movesLeft":{"type":"integer"},"chainPeak":{"type":"integer"},"moveLimit":{"type":"integer"},"levelIndex":{"type":"integer","maximum":31},"ordersCleared":{"type":"integer","maximum":10000},"endless":{"type":"boolean"}}},"economy_enabled":false},
  {"game_id":"hbut_campus_dash","order":12,"display_name":"湖工跑酷","status":"active","ranked":true,"classic_mirror":false,"legacy_compatible":false,"season_eligible":true,"result_schema_version":1,"metric":{"name":"distance_m","max":1000000,"semantics":"value"},"score_max":1000000000,"legacy_max_level_rule":"identity","ended_reason_map":{"collision":"collision","cleared":"cleared","abandoned":"abandoned"},"extra_schema":{"type":"object","additionalProperties":false,"properties":{"comboPeak":{"type":"integer","maximum":100000},"shieldsUsed":{"type":"integer","maximum":1000},"dodges":{"type":"integer","maximum":100000}}},"economy_enabled":true},
  {"game_id":"hbut_fox_trap","order":13,"display_name":"围住小狐","status":"active","ranked":true,"classic_mirror":false,"legacy_compatible":false,"season_eligible":true,"result_schema_version":1,"metric":{"name":"cleared_stages","max":256,"semantics":"count"},"score_max":1000000000,"legacy_max_level_rule":"identity","ended_reason_map":{"won":"won","lost":"lost","abandoned":"abandoned"},"extra_schema":{"type":"object","additionalProperties":false,"properties":{"mode":{"type":"string"},"trapsPlaced":{"type":"integer","maximum":100000},"stageIndex":{"type":"integer","maximum":255}}},"economy_enabled":true}
]
```
<!-- /arcade-contracts:v1 -->


## 4. metric 语义逐游戏证据（Legacy `max_level` 的 10 种语义）

> `metric.value` 是"0 基/结果本位"的规范值，Legacy `max_level` 是历史语义；换算由 registry 声明一次（`legacy_max_level_rule`）、由兼容层执行一次。

### 4.1 `hecheng_hugongda` → `school_level`

- 证据：`App.vue:917-929`（通关返回 `schools.length - 1 = 9`，否则取 `bestLevelReached` 与场上球体 `schoolLevel` 最大值）、`App.vue:935,1097`（写入 payload）。
- 换算：`max_level = metric.value`（1:1）。`metric.max = 9`（`schools` 10 项）。
- `extra`：`source/is_mobile/from/runtime`（`App.vue:1101-1106`）。

### 4.2 `jump_out_hbut` → `jump_count`

- 证据：`App.vue:168-175,191-198`（`max_level: jumpCount`）、`App.vue:126-128`（`gameOver` 提供 `jumpCount`）。
- 换算：1:1。`metric.max = 100000`（工程上限，非游戏常量）。

### 4.3 `hbut_2048` → `max_tile`

- 证据：`main.js:134-142`（`maxLevel: result.maxTile`）、`game/GameManager.js:177-185`（无步可走才回调 `onGameEnd`）。
- 换算：1:1。`metric.max = 131072`（2^17 理论可达上限）。
- `extra.maxTile` 与 metric 冗余（保留兼容）。

### 4.4 `clumsy_bird_hbut` → `best_score_legacy`（**异类**）

- 证据：`main.js:136-146`（`maxLevel: data.bestScore`）、`game/FlappyGame.js:355-365`（先更新历史 `bestScore` 再回调）。
- 语义：**historical_best**（历史最高分，非本局）；同一玩家多次游玩单调不减。
- 换算：1:1 保留，但 `metric.semantics=historical_best`，禁止被当作"本局等级"使用。
- 迁移要求（#907b）：V2 主排序用本局 `score`；Legacy 镜像保持 bestScore（U-R4）。

### 4.5 `hbut_monopoly` → `stage_index`

- 证据：`main.js:256-272`（`maxLevel: (state.stageIndex || 0) + 1`）、`game/monopoly.js:10-38`（3 阶段）、`:323-338`（`stageIndex` 0 基归一）、`:642-648`（分数公式）。
- 换算：`max_level = metric.value + 1`；`metric.max = 2`。
- `extra`：`credits/influence/coins/energy/stress/stage/stageIndex`（`main.js:263-271`）。

### 4.6 `hbut_miner` → `level_index`

- 证据：`main.js:207-218`（`maxLevel: state.levelNumber || 1`）、`game/miner.js:420-428`（`levelNumber = levelIndex + 1`）。
- 换算：`max_level = metric.value + 1`；`metric.max = 31`（旧 7 关兼容）。
- `extra`：`levelName/targetScore`（`main.js:214-217`）。

### 4.7 `hbut_memory_match` → `level_index`

- 证据：`main.js:163-175`（`maxLevel: state.levelNumber || 1`）、`game/memory.js:139-140`（`levelNumber = levelIndex + 1`）。
- 换算：`max_level = metric.value + 1`；`metric.max = 15`（旧 4 关兼容）。
- `extra`：`mistakes/levelIndex/combo`（`main.js:170-174`）。

### 4.8 `hbut_stack` → `layers`

- 证据：`main.js:104-117`（`maxLevel: state.layers || 0`、`moveCount: state.layers || 0`）。
- 换算：1:1；`metric.max = 100000`（工程上限）。
- `extra`：`perfectCount/perfectCombo`。

### 4.9 `hbut_parking` → `cleared_levels`

- 证据：`main.js:126-144`（`maxLevel: state.clearedLevels || state.levelNumber || 1`）、`game/parking.js:7-15`（分数公式）、`main.js:225-230`（**仅 `won` 提交**）。
- 换算：1:1；旧版 6 关，本轮 `metric.max = 48`，输入是已通关数，合法范围 0..48。
- `extra`：`clearedLevels/totalSteps/levelIndex`。

### 4.10 `hbut_match3` → `score_only`（**Legacy 硬编码 1**）

- 证据：`main.js:99-113`（`maxLevel: 1` 硬编码；`extra: {movesLeft, chainPeak, moveLimit}`）、`main.js:194-199`（步数耗尽提交 `lost`）。
- 换算：`metric.value` 恒 0（`metric.max = 0`），排序只看 `score`；dual-write 反算 `max_level = 1`（保持历史行为，不得改写）。
- 待定：`metric.name` 最终命名见 `protocol-v1.md` U5 / 本文 U-R1。

### 4.11 `hbut_gomoku`（无 metric）

- 证据：无 `website/modules-src/hbut_gomoku/project/src/utils/game_rank.js`；只有 `game/online.js`（relay 客户端）与 `ocr-service/runtime/entrypoint.py:3636-3750`（join/send/poll/leave）。
- 目标（#908）：`matches` 服务端状态机（move 序列 + 五连复算），`trust_level=server_verified_match`，赛果由服务端给出。

### 4.12 `hugongda_escape`（disabled）

- 证据：`website/modules-src/hugongda_escape/module.json:10`；无 `utils/game_rank.js`。

---

## 5. `ended_reason` 归一化映射（Legacy → V2 枚举）

V2 合法枚举（`protocol-v1.md` §4.1）：`won|lost|cleared|failed|timeout|abandoned|draw|collision|game_over|restart|unknown`。

| game_id | Legacy 实际取值（证据） | V2 映射 |
|---|---|---|
| `hecheng_hugongda` | `cleared` / `failed`（`App.vue:1151,1153,1285,1363`） | `cleared` / `failed` |
| `jump_out_hbut` | `fall`（`App.vue:174,197` 硬编码） | `lost` |
| `hbut_2048` | `win` / `game_over`（`main.js:140`） | `won` / `game_over` |
| `clumsy_bird_hbut` | `collision`（`main.js:145` 硬编码） | `collision` |
| `hbut_monopoly` | `won` / `lost`（`main.js:254-262`） | `won` / `lost` |
| `hbut_miner` | `won` / `lost`（`main.js:471-473`） | `won` / `lost` |
| `hbut_memory_match` | `won` / `lost`（`main.js:286-288`） | `won` / `lost` |
| `hbut_gomoku` | 无 | 待定（`won`/`lost`/`draw`/`abandoned`） |
| `hbut_stack` | `lost`（`main.js:198-202`） | `lost` |
| `hbut_parking` | `won`（`main.js:225-229`，仅此一种） | `cleared` |
| `hbut_match3` | `lost`（`main.js:194-198`） | `lost` |

规则：归一化在服务端做（Legacy 表继续存原值，V2 表存枚举）；遇到未声明取值 → `unknown` + 告警，**不拒绝**。

---

## 6. 三方 registry 同步点（原协议迁移清单；本轮最新冻结项见 §3.1）

| 方 | 文件 | 定义内容 | 现状 |
|---|---|---|---|
| 客户端（宿主 UI） | `apps/client/src/utils/module_center.js:3-106` | 11 个内置模块：`id/name/icon/description/key_required/kind/order` | 硬编码；内置项永不消失（`module_center.js:202-255` 三方合并） |
| 客户端（上下文注入白名单） | `apps/client/src/components/MoreView.vue:70-82` | `CONTEXT_AWARE_GAME_MODULE_IDS`（11 个 id） | 与 `module_center.js` 双重门闩：漏改则新游戏拿不到 URL 上下文 |
| 网站（源 manifest） | `website/modules-src/<id>/module.json` | `id/name/icon/order/key_required/entry_path/source_dir/disabled` | 12 个目录（含 disabled 的 `hugongda_escape`） |
| 构建产物（catalog） | `scripts/build_website_modules.mjs:226-305` → `website/public/modules/<channel>/catalog.json` | 由 manifest 生成的 `catalogItem` | 每次构建三 channel（main/dev/latest）同写 |
| 契约门禁（源码断言） | `apps/client/src/utils/website_game_modules_contract.spec.ts:39-51,90-108` | `gameModuleIds` 顺序 = order 1..11 = `DEFAULT_MODULE_CENTER`；`dirName === id` | **三方的执行者**；改 UI 必撞 |
| 后端（V2） | 现为 OCR `modules/game_platform/registry.py`；原 Legacy 只做正则校验（`ocr-service/runtime/entrypoint.py:4616-4617` 的 `_GAME_RANK_GAME_ID_RE`） | §2 全字段 | #903 新建 `modules/game_platform/registry.py`；#911 加"服务端 registry ↔ 本文件 ↔ `module_center.js`"三方 diff 测试 |
| SDK（#904） | `website/modules-src/_sdk/`（新增） | 不得自带第二份 id 表：只消费 URL 注入的 `game_id`/ticket 与 `/meta` 的 registry 快照 | 设计约束，写入 #904 验收 |

**冻结结论**：本文件 §2/§3 是冻结后的权威源；服务端 `registry.py` 与前端 `module_center.js` 都是派生物，#911 必须提供自动 diff 测试（缺一即红），禁止"以代码为准、文档过期"。

---

## 7. 新增游戏登记 checklist（按顺序，缺一不合入）

| # | 步骤 | 产物/文件 | 验收 |
|---|---|---|---|
| 1 | 选定 `game_id`（slug，全仓无重名、未使用过） | 决策记录 | `grep -r "<id>" website/modules-src apps/client/src/utils` 无冲突 |
| 2 | 创建 `website/modules-src/<id>/module.json` | manifest | `dirName === id`；`order = 当前最大 + 1`；不写 `disabled` |
| 3 | 接入 SDK 并声明 metric（`metric.name` / `metric.semantics` / `metric.max` / score 公式 / `ended_reason` 映射 / `extra` schema） | 游戏源码 + registry | SDK 三模式单测；finish 幂等（重复调用不发第二次请求） |
| 4 | 更新 `apps/client/src/utils/module_center.js` | 客户端内置列表 | 顺序连续 1..N |
| 5 | 更新 `MoreView.vue:70-82` 的 `CONTEXT_AWARE_GAME_MODULE_IDS` | 白名单 | 与第 4 步同时改 |
| 6 | 更新契约测试 `website_game_modules_contract.spec.ts:39-51` 的 `gameModuleIds` | 门禁 | `npm run test:ci` 全绿 |
| 7 | 服务端 registry 登记（§2 全字段，含 `legacy_compatible` / `season_eligible` / `metric.max` / `min_client_version`） | `modules/game_platform/registry.py` | `/meta` 的 `registry.games` 含新 id |
| 8 | 新增该游戏的 rank/SDK 契约测试 | `apps/client/src/utils/<id>_rank_contract.spec.ts`（或 SDK 测试） | Legacy 与 V2 各 ≥1 正例 + ≥1 降级例 |
| 9 | 构建冒烟 + catalog 校验 | `node scripts/build_website_modules.mjs --modules <id>` | 三 channel 产物齐全；catalog order 正确 |
| 10 | 奖励规则登记（#909）：`ranked` / `season_eligible` / XP-coin 规则与日限 | economy 规则表 | `rule_version` 可追踪；Legacy 零奖励 |
| 11 | 真机验收（iOS/Android 抽样） | #911 证据 | 可玩 / 可提交 / 榜可见 / 网络失败不崩 / 重复 finish 不重复结算 |
| 12 | 更新本文件 §2/§3/§4/§5 | 本文档 | #911 三方 diff 测试通过 |

**禁止**：复用历史 id；中文/大写/空格做 id；插入既有顺序中间；只改 `module_center.js` 而漏 `MoreView.vue` 白名单或契约测试；只改客户端而漏服务端 registry（会导致该游戏 `RUN_INVALID`/`GAME_DISABLED`）。

---

## 8. 待用户确认项

| # | 事项 | 默认假设 |
|---|---|---|
| U-R1 | `hbut_match3` 的 `metric.name` 命名 | `score_only`（`metric.value=0`，仅按 `score` 排序） |
| U-R2 | `hbut_gomoku` 是否纳入 V2 排行榜与竞技榜 metric（胜负/胜率/连胜） | 仅 #908 服务端复算落地后进竞技榜 |
| U-R3 | `hugongda_escape` 是否显示"敬请期待"占位 | 不显示 |
| U-R4 | `clumsy_bird_hbut` 的 V2 主排序是否改为本局 `score`（Legacy 镜像仍 bestScore） | 是 |
| U-R5 | `season_eligible` 是否所有 `ranked=true` 游戏都为 `true` | 是（若要求赛季榜必须 `server_verified_match`，需同时改 `trust-model.md` T1） |
| U-R6 | `metric.max` 的工程上限值（如 `layers`/`jump_count` 的 100000）是否够用 | 是；超限即 `QUARANTINED`，宁可误挂起不误发奖 |
