/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';
import type { SqlExecutor, SqlParam } from '@/db/sqlExecutor';

export function createNodeSqliteExecutor(): SqlExecutor {
  const db = new DatabaseSync(':memory:');

  return {
    async exec(sql: string) {
      db.exec(sql);
    },
    async run(sql: string, params: SqlParam[] = []) {
      const stmt = db.prepare(sql);
      stmt.run(...params);
    },
    async getAll<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []) {
      const stmt = db.prepare(sql);
      return stmt.all(...params) as T[];
    },
    async getFirst<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []) {
      const stmt = db.prepare(sql);
      const row = stmt.get(...params) as T | undefined;
      return row ?? null;
    },
  };
}
