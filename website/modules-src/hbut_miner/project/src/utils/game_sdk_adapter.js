/**
 * 湖工矿工 —— Game Platform SDK adapter（#907b 迁移）。
 *
 * 取值来源：`docs/game-platform/game-registry.md` §3（registry 行）+ §4.6（metric 证据）+ §5（ended_reason 映射）。
 * 本文件只声明语义，不含任何玩法数值；新版玩法与计分由 `src/game/dive.js` 决定。
 */
import { createGameAdapter } from '../../../../_sdk/src/adapters/adapter.js'

export const HBUT_MINER_ADAPTER = createGameAdapter({
  gameId: 'hbut_miner',
  displayName: '湖工矿工',
  resultSchemaVersion: 1,
  capabilities: {
    ranked: true,
    multiplayer: false,
    // 参与 XP/湖工币结算（数值规则由 #909 定义，SDK 不参与计算）
    economyEligible: true,
    classicMirror: true,
    seasonEligible: true,
    legacyCompatible: true
  },
  // metric 语义：关卡索引（0 基）；24 舱；协议为扩展留 32 个索引 → metric.max = 31（registry §4.6）
  metric: { name: 'level_index', semantics: 'progress_index', max: 31, label: '关卡索引' },
  leaderboard: { board: 'classic', order: 'score_desc' },
  legacy: {
    // Legacy max_level = levelIndex + 1（dive.resultOf 上报 1 基舱号）→ metric.value = max_level - 1
    maxLevelRule: 'metric.value = max_level - 1',
    fromLegacyMaxLevel: (maxLevel) => maxLevel - 1,
    toLegacyMaxLevel: (metricValue) => metricValue + 1,
    // 目标达成 won / 时间耗尽 lost（game-registry.md §5）
    endedReasonMap: { won: 'won', lost: 'lost' }
  },
  result: {
    // 已冻结旧字段保留；另加本局实际使用的清障次数。
    extraKeys: ['levelName', 'targetScore', 'bombsUsed']
  }
})

export default HBUT_MINER_ADAPTER
