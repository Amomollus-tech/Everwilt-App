import { DatabaseSync } from 'node:sqlite';
import type { SqlDatabase, SqlValue } from '../../src/db.ts';

/** Test-only adapter: real SQLite engine (Node built-in), in memory by default. */
export function openTestDatabase(path = ':memory:'): SqlDatabase & { raw: DatabaseSync } {
  const raw = new DatabaseSync(path);
  let inTransaction = false;
  const api: SqlDatabase & { raw: DatabaseSync } = {
    raw,
    getFirst: async <T>(sql: string, ...params: SqlValue[]) => {
      const row = raw.prepare(sql).get(...params);
      return row === undefined ? null : ({ ...row } as T);
    },
    run: async (sql, ...params) => { raw.prepare(sql).run(...params); },
    exec: async sql => { raw.exec(sql); },
    transaction: async fn => {
      if (inTransaction) throw new Error('Nested transactions are not supported');
      inTransaction = true;
      raw.exec('BEGIN EXCLUSIVE');
      try {
        await fn(api);
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      } finally {
        inTransaction = false;
      }
    },
    close: async () => { raw.close(); },
  };
  return api;
}
