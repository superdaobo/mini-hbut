/**
 * migration CLI（#619）。
 *
 * 用法：
 *   pnpm migrate:up        # 应用全部未执行的 migrations（显式、非 cold start）
 *   pnpm migrate:rollback  # 执行 rollback 脚本（Preview/开发环境人工确认后使用）
 *
 * 连接串来自环境变量 IDENTITY_DATABASE_URL（不写进任何文件）。
 * 生产环境 destructive 操作必须按 AgentDock 风险确认流程单独确认。
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { rollbackMigrations, runMigrations } from '../db/migrate.js'
import { createPgExecutor } from '../db/types.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MIGRATIONS_DIR = path.resolve(__dirname, '../../migrations')

async function main(): Promise<void> {
  const databaseUrl = process.env.IDENTITY_DATABASE_URL
  const action = process.argv[2] ?? 'up'
  if (!databaseUrl) {
    console.error('[migrate] IDENTITY_DATABASE_URL 未配置，退出（fail closed）')
    process.exit(1)
  }
  if (action !== 'up' && action !== 'rollback') {
    console.error(`[migrate] 未知动作：${action}（支持 up / rollback）`)
    process.exit(2)
  }

  const pool = new pg.Pool({ connectionString: databaseUrl, max: 5 })
  try {
    if (action === 'rollback') {
      console.warn('[migrate] ⚠️ 危险操作：完整回滚将删除身份业务表及数据')
    }
    const names = await createPgExecutor(pool).withTransaction(async (tx) => {
      // 事务锁与 SQL 共用连接，防止 up 与 rollback 交错。
      await tx.query("SELECT pg_advisory_xact_lock(hashtext('mini-hbut-identity-migrations'))")
      return action === 'up' ? runMigrations(tx, MIGRATIONS_DIR) : rollbackMigrations(tx, MIGRATIONS_DIR)
    })
    if (action === 'up') {
      console.log(names.length ? `[migrate] 已应用：${names.join(', ')}` : '[migrate] 无待应用 migration，数据库已是最新')
    } else {
      console.log(names.length ? `[migrate] 已回滚：${names.join(', ')}` : '[migrate] 无可回滚 migration')
    }
  } finally {
    await pool.end()
  }
}

main().catch((err) => {
  console.error('[migrate] 失败：', err instanceof Error ? err.message : err)
  process.exit(1)
})
