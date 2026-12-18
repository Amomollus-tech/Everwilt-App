import { DatabaseSync } from 'node:sqlite';
import type { SqlDatabase, SqlValue } from '../../src/db.ts';
import { serialAdapter, type RawAsyncDb } from '../../src/sqlAdapter.ts';

/** Async facade over Node's built-in SQLite, shaped like expo-sqlite's SQLiteDatabase. */
export function rawNodeDb(path = ':memory:'): RawAsyncDb & { raw: DatabaseSync } {
  const raw = new DatabaseSync(path);
  const tick = () => new Promise<void>(r => setImmediate(r)); // real async boundary, like the native bridge
  return {
    raw,
    getFirstAsync: async <T>(sql: string, ...params: SqlValue[]) => {
      await tick();
      const row = raw.prepare(sql).get(...params);
      return row === undefined ? null : ({ ...row } as T);
    },
    getAllAsync: async <T>(sql: string, ...params: SqlValue[]) => { await tick(); return raw.prepare(sql).all(...params).map(r => ({ ...(r as object) }) as T); },
    runAsync: async (sql: string, ...params: SqlValue[]) => { await tick(); return raw.prepare(sql).run(...params); },
    execAsync: async (sql: string) => { await tick(); raw.exec(sql); },
    closeAsync: async () => { await tick(); raw.close(); },
  };
}

/** Test database using the production serialAdapter over a real SQLite engine. */
export function openTestDatabase(path = ':memory:'): SqlDatabase & { raw: DatabaseSync } {
  const r = rawNodeDb(path);
  return Object.assign(serialAdapter(r), { raw: r.raw });
}
