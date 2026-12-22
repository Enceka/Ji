/**
 * 极简 SQL 执行器抽象，使 SqliteStore 可同时运行在：
 * 1. iOS / Android 原生 expo-sqlite
 * 2. Node.js 单元测试内置 node:sqlite (DatabaseSync)
 */

export type SqlParam = string | number | null;

export interface SqlExecutor {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlParam[]): Promise<void>;
  getAll<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  getFirst<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | null>;
}
