import type { SqlExecutor, SqlParam } from './sqlExecutor';

/**
 * 移动端原生 SQLite 执行器（封装 expo-sqlite）
 * 仅在 iOS / Android 运行时动态加载，避免污染纯 Node 单元测试与 Web 构建。
 */
export async function createExpoSqliteExecutor(dbName = 'ji.db'): Promise<SqlExecutor> {
  const SQLite = await import('expo-sqlite');
  const db = await SQLite.openDatabaseAsync(dbName);

  return {
    async exec(sql: string) {
      await db.execAsync(sql);
    },
    async run(sql: string, params: SqlParam[] = []) {
      await db.runAsync(sql, ...params);
    },
    async getAll<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []) {
      const rows = await db.getAllAsync<T>(sql, ...params);
      return rows;
    },
    async getFirst<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []) {
      const row = await db.getFirstAsync<T>(sql, ...params);
      return row ?? null;
    },
  };
}
