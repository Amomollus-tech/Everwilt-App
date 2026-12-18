import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { assertWithinBudget, recordsBytes, RECORDS_BUDGET_BYTES, RecordsBudgetError } from '../src/budget.ts';
import type { SqlDatabase } from '../src/db.ts';
import { migrate } from '../src/schema.ts';
import { cancelOccurrence, createEvent, exportCalendar, MAX_EVENTS } from '../src/calendar/store.ts';
import { createEntry, exportLibrary, LIMITS } from '../src/library/store.ts';
import { serialAdapter } from '../src/sqlAdapter.ts';

const NOW = '2026-12-18T12:00:00.000Z';
const NY = 'America/New_York';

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

test('the measure is an upper bound on the exported JSON, including escaped and multibyte text', async () => {
  const db = await fresh();
  const nasty = '"\\\n\t'.repeat(500) + '𝄞é中'.repeat(500);
  const line = '"\\𝄞é中'.repeat(60); // single-line fields reject newlines
  for (let i = 0; i < 20; i++) {
    await createEntry(db, { title: `T${i}${line.slice(0, 150)}`, summary: line, notes: nasty, sourceLabel: null, sourceUrl: null, tagIds: [] }, { id: `e${i}`, now: NOW });
    await createEvent(db, { kind: 'allday', title: `E${i}"\\`, notes: nasty, startDate: '2027-01-01', spanDays: 1, rule: { freq: 'DAILY', interval: 1, count: 50 } }, { id: `c${i}`, now: NOW });
  }
  const exported = JSON.stringify({ calendar: await exportCalendar(db), library: await exportLibrary(db) });
  const actual = new TextEncoder().encode(exported).length;
  const measured = await recordsBytes(db);
  assert.ok(measured >= actual, `measure ${measured} must cover actual ${actual}`);
  assert.ok(measured < actual * 3, 'and not be wildly pessimistic');
});

test('writes that would exceed the budget are rejected and roll back', async () => {
  const db = await fresh();
  const big = 'x'.repeat(LIMITS.notes);
  let i = 0;
  let err: unknown;
  try {
    for (; i < LIMITS.entries; i++) await createEntry(db, { title: `Entry ${i}`, summary: null, notes: big, sourceLabel: null, sourceUrl: null, tagIds: [] }, { id: `e${i}`, now: NOW });
  } catch (e) { err = e; }
  assert.ok(err instanceof RecordsBudgetError, `expected budget error, got ${String(err)}`);
  assert.ok(i < LIMITS.entries, 'budget binds before the entry cap');
  const n = (await db.getFirst<{ n: number }>('SELECT count(*) AS n FROM library_entries'))!.n;
  assert.equal(n, i, 'the rejected entry was not kept');
  assert.ok((await recordsBytes(db)) <= RECORDS_BUDGET_BYTES);
  await assertWithinBudget(db);
});

test('cancellations are capped like events', async () => {
  const db = await fresh();
  await createEvent(db, { kind: 'allday', title: 'Daily', startDate: '2027-01-01', spanDays: 1, rule: { freq: 'DAILY', interval: 1, count: 10_000 } }, { id: 's', now: NOW });
  // Fill the exceptions table directly up to the cap (fast), then one more cancel must fail.
  await db.transaction(async tx => {
    for (let k = 0; k < MAX_EVENTS; k++) await tx.run("INSERT INTO calendar_exceptions (series_id, original_key, kind) VALUES ('s', ?, 'cancelled')", `k${k}`);
  });
  await assert.rejects(cancelOccurrence(db, 's', '2027-01-02'), /at most/);
});

test('lone surrogates are refused at input (G11), paired ones are fine', async () => {
  const db = await fresh();
  await assert.rejects(createEntry(db, { title: 'Bad \uD800 half', summary: null, notes: null, sourceLabel: null, sourceUrl: null, tagIds: [] }, { id: 'x', now: NOW }), /not allowed/);
  await assert.rejects(createEvent(db, { kind: 'allday', title: '\uDC00 bad', startDate: '2027-01-01', spanDays: 1 }, { id: 'y', now: NOW }), /not allowed/);
  await createEntry(db, { title: 'Clef 𝄞 ok', summary: null, notes: null, sourceLabel: null, sourceUrl: null, tagIds: [] }, { id: 'z', now: NOW });
});
