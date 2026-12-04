import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { listAppliedMigrations, rollbackMigrations, runMigrations } from '../../src/db/migrate.js'
import { createTestDatabase } from '../helpers/pg.js'

const migrationsDir = fileURLToPath(new URL('../../migrations', import.meta.url))

describe('身份库迁移回滚', () => {
  it('完整撤销所有已应用版本后可重复回滚并重新部署', async () => {
    const { sql, backend, cleanup } = await createTestDatabase()
    try {
      const applied = (await listAppliedMigrations(sql)).map(({ name }) => name).sort()
      expect(applied).toContain('0010_app_registry_reviews.sql')

      expect(await rollbackMigrations(sql, migrationsDir)).toEqual([...applied].reverse())
      await expect(sql.query('SELECT id FROM oauth_applications')).rejects.toThrow()
      await expect(sql.query('SELECT id FROM app_registry_reviews')).rejects.toThrow()
      expect(await rollbackMigrations(sql, migrationsDir)).toEqual([])
      if (backend === 'postgres') {
        // pg-mem 保留已删除表的主键索引名称；只在 PostgreSQL 上验证同库重装。
        expect(await runMigrations(sql, migrationsDir)).toEqual(applied)
        expect(await runMigrations(sql, migrationsDir)).toEqual([])
      }
    } finally {
      await cleanup()
    }
  })

  it('缺少中间版本的脚本时保留较新版本和账本', async () => {
    const { sql, cleanup } = await createTestDatabase()
    try {
      const missingRollback = '0004_fixture_without_undo.sql'
      await sql.query('INSERT INTO schema_migrations (name) VALUES ($1)', [missingRollback])

      await expect(rollbackMigrations(sql, migrationsDir))
        .rejects.toThrow(`无法读取 ${missingRollback} 的回滚脚本`)
      await expect(sql.query('SELECT id FROM app_registry_reviews')).resolves.toMatchObject({ rows: [] })
      expect((await listAppliedMigrations(sql)).map(({ name }) => name)).toContain(missingRollback)
    } finally {
      await cleanup()
    }
  })
})
