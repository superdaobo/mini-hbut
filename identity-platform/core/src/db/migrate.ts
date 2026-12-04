/**
 * 显式 migration 执行器（#619）。
 *
 * 铁律（docs/issues/619.json）：
 * - migration 只能在【显式命令 / CI 门禁】执行；
 * - 禁止在 Function cold start 自动执行（Vercel 无状态环境不得自改 schema）；
 * - 每个 migration 与其 schema_migrations 账本记录在同一事务中提交；
 * - 已应用过的 migration 自动跳过（可重复环境部署）。
 *
 * 执行：
 *   pnpm migrate:up            # 应用全部未执行的 migrations
 *   pnpm migrate:rollback      # 按已应用的版本逆序回滚（人工确认后使用）
 */
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { SqlExecutor } from './types.js'

export interface MigrationRecord {
  name: string
  appliedAt: Date
}

const CREATE_MIGRATION_LEDGER = `CREATE TABLE IF NOT EXISTS schema_migrations (
  name       TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`

const BASE_MIGRATION = '0001_initial.sql'

// 这两版只改变 0001 创建的表；完整回滚时由 rollback_0001.sql 删除。
const BASE_ROLLBACK_COVERS = new Set([
  '0004_developer_contact.sql',
  '0006_data_scopes_check.sql',
])

async function migrationLedgerExists(sql: SqlExecutor): Promise<boolean> {
  const { rows } = await sql.query<{ present: boolean }>(
    `SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
       WHERE table_schema = CURRENT_SCHEMA() AND table_name = 'schema_migrations'
    ) AS present`,
  )
  return rows[0]?.present ?? false
}

/**
 * 应用指定目录下所有未执行的 migration（文件名排序）。
 * 返回本次新应用的文件名列表。
 */
export async function runMigrations(
  sql: SqlExecutor,
  migrationsDir: string,
): Promise<string[]> {
  // 迁移执行器自建记账表（不属于 0001 的业务表）
  if (!(await migrationLedgerExists(sql))) {
    await sql.query(CREATE_MIGRATION_LEDGER)
  }

  const files = (await readdir(migrationsDir))
    .filter((f) => f.endsWith('.sql') && !f.startsWith('rollback_'))
    .sort()

  const applied = await sql.query<{ name: string }>(
    'SELECT name FROM schema_migrations',
  )
  const appliedSet = new Set(applied.rows.map((r) => r.name))

  const newlyApplied: string[] = []
  for (const file of files) {
    if (appliedSet.has(file)) {
      continue
    }
    const body = await readFile(path.join(migrationsDir, file), 'utf8')
    await sql.withTransaction(async (tx) => {
      // 无参数多语句执行（migration 禁止带参数占位符）
      await tx.query(body)
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file])
    })
    newlyApplied.push(file)
  }
  return newlyApplied
}

/** 完整回滚：同一事务内逆序执行已应用版本的降级 SQL，最后回滚 0001。 */
export async function rollbackMigrations(
  sql: SqlExecutor,
  migrationsDir: string,
): Promise<string[]> {
  return sql.withTransaction(async (tx) => {
    if (!(await migrationLedgerExists(tx))) {
      return []
    }
    const { rows } = await tx.query<{ name: string }>('SELECT name FROM schema_migrations')
    const applied = rows.map(({ name }) => name).sort().reverse()
    if (applied.length === 0) {
      return applied
    }
    if (applied.at(-1) !== BASE_MIGRATION) {
      throw new Error('迁移账本缺少基础版本，已停止回滚')
    }

    const scripts: string[] = []
    for (const name of applied) {
      if (BASE_ROLLBACK_COVERS.has(name)) {
        continue
      }
      const version = /^(\d{4})_[a-z0-9_]+\.sql$/.exec(name)?.[1]
      if (!version) {
        throw new Error(`无法识别迁移版本：${name}`)
      }
      try {
        scripts.push(await readFile(path.join(migrationsDir, `rollback_${version}.sql`), 'utf8'))
      } catch (err) {
        throw new Error(`无法读取 ${name} 的回滚脚本`, { cause: err })
      }
    }
    for (const body of scripts) {
      await tx.query(body)
    }
    // rollback_0001.sql 同时清理迁移账本。
    return applied
  })
}

/** 读取全部已应用的 migration（供状态查询） */
export async function listAppliedMigrations(
  sql: SqlExecutor,
): Promise<MigrationRecord[]> {
  const result = await sql.query<{ name: string; applied_at: Date }>(
    'SELECT name, applied_at FROM schema_migrations ORDER BY applied_at',
  )
  return result.rows.map((r) => ({ name: r.name, appliedAt: r.applied_at }))
}
