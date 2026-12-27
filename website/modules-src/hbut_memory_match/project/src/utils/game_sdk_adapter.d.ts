// 湖工记忆牌 SDK adapter 类型声明（与 utils/game_sdk_adapter.js 导出对齐，供 .ts 测试直接引用）
// 相对深度必须与同目录的 game_sdk_adapter.js 一致：project/src/utils → modules-src 共 4 层
import type { GameAdapter } from '../../../../_sdk/src/index.js'

export const HBUT_MEMORY_MATCH_ADAPTER: GameAdapter
export default HBUT_MEMORY_MATCH_ADAPTER

export declare const HBUT_MEMORY_ARCADE_ADAPTER: typeof HBUT_MEMORY_MATCH_ADAPTER
