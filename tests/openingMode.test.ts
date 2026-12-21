import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import type { SqlDatabase } from '../src/db.ts';
import { decodeOpeningMode, loadOpeningMode, saveOpeningMode } from '../src/openingMode.ts';
import { migrate } from '../src/schema.ts';
import { serialAdapter } from '../src/sqlAdapter.ts';

async function fresh(): Promise<SqlDatabase> {
  const raw = new DatabaseSync(':memory:');
  const db = serialAdapter({
    execAsync: async (sql: string) => { raw.exec(sql); },
    runAsync: async (sql: string, ...p: unknown[]) => { raw.prepare(sql).run(...(p as never[])); return {} as never; },
    getFirstAsync: async (sql: string, ...p: unknown[]) => (raw.prepare(sql).get(...(p as never[])) ?? null) as never,
    getAllAsync: async (sql: string, ...p: unknown[]) => raw.prepare(sql).all(...(p as never[])) as never,
    closeAsync: async () => { raw.close(); },
  } as never);
  await migrate(db);
  return db;
}

test('opening mode defaults to follow; unknown values fall back to follow', () => {
  assert.equal(decodeOpeningMode(null), 'follow');
  assert.equal(decodeOpeningMode('sideways'), 'follow');
  assert.equal(decodeOpeningMode('always'), 'always');
  assert.equal(decodeOpeningMode('off'), 'off');
});

test('opening mode round-trips through app_meta', async () => {
  const db = await fresh();
  assert.equal(await loadOpeningMode(db), 'follow');
  await saveOpeningMode(db, 'off');
  assert.equal(await loadOpeningMode(db), 'off');
  await saveOpeningMode(db, 'always');
  assert.equal(await loadOpeningMode(db), 'always');
});
