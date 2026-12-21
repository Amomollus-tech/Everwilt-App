import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import type { SqlDatabase } from '../src/db.ts';
import { decodePractice, DEFAULT_PRACTICE, loadPractice, savePractice, stepVolume } from '../src/practice.ts';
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

test('practice defaults off at full music volume; bad values fall back', () => {
  assert.deepEqual(decodePractice(null), DEFAULT_PRACTICE);
  assert.deepEqual(decodePractice('not json'), DEFAULT_PRACTICE);
  assert.deepEqual(decodePractice('{"on":"yes","musicVolume":7}'), { on: false, musicVolume: 1 });
  assert.deepEqual(decodePractice('{"on":true,"musicVolume":0.43}'), { on: true, musicVolume: 0.4 });
});

test('music volume steps by tenths and clamps', () => {
  assert.equal(stepVolume(1, 1), 1);
  assert.equal(stepVolume(0.1, -1), 0);
  assert.equal(stepVolume(0, -1), 0);
  assert.equal(stepVolume(0.7, -1), 0.6);
});

test('practice round-trips through app_meta', async () => {
  const db = await fresh();
  assert.deepEqual(await loadPractice(db), DEFAULT_PRACTICE);
  await savePractice(db, { on: true, musicVolume: 0.5 });
  assert.deepEqual(await loadPractice(db), { on: true, musicVolume: 0.5 });
});
