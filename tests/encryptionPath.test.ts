import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { defaults, encodePreferences, toggle } from '../src/preferences.ts';
import { importLegacyPreferences } from '../src/legacyImport.ts';
import { CorruptPreferencesError, readPreferences, writePreferences } from '../src/preferencesStore.ts';
import { migrate, migrations, UnsupportedSchemaError } from '../src/schema.ts';
import { serialAdapter } from '../src/sqlAdapter.ts';
import { isNotADatabaseError, isValidKeyHex, toHex } from '../src/storageErrors.ts';
import { openTestDatabase, rawNodeDb } from './support/nodeSqlite.ts';

function withDir(fn: (dir: string) => Promise<void>) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'everwilt-'));
    try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
  };
}

function legacyDb(path: string, setup: string) {
  const db = new DatabaseSync(path);
  db.exec(setup);
  db.close();
}

const V1 = 'CREATE TABLE preferences (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL); PRAGMA user_version = 1;';

test('legacy plaintext preferences are imported once and never overwrite', withDir(async dir => {
  const legacy = join(dir, 'everwilt-preview.db');
  const hidden = encodePreferences(toggle(defaults(), 'agenda'));
  legacyDb(legacy, `${V1} INSERT INTO preferences VALUES (1, '${hidden}');`);
  const db = openTestDatabase(join(dir, 'everwilt.db'));
  await migrate(db);
  assert.equal(await importLegacyPreferences(db, legacy, ''), 'imported');
  assert.deepEqual((await readPreferences(db)).hidden, ['agenda']);
  // Interrupted before the legacy file was deleted: re-running is harmless.
  assert.equal(await importLegacyPreferences(db, legacy, ''), 'already-present');
  // Newer encrypted data is never replaced by legacy data.
  await writePreferences(db, defaults());
  assert.equal(await importLegacyPreferences(db, legacy, ''), 'already-present');
  assert.deepEqual(await readPreferences(db), defaults());
  // Legacy file left untouched for the caller to delete.
  const check = new DatabaseSync(legacy);
  assert.deepEqual({ ...(check.prepare('SELECT value FROM preferences').get() as object) }, { value: hidden });
  check.close();
}));

test('empty or table-less legacy file imports nothing', withDir(async dir => {
  const legacy = join(dir, 'legacy.db');
  legacyDb(legacy, 'PRAGMA user_version = 0;');
  const db = openTestDatabase(join(dir, 'everwilt.db'));
  await migrate(db);
  assert.equal(await importLegacyPreferences(db, legacy, ''), 'nothing-to-import');
  legacyDb(legacy, V1);
  assert.equal(await importLegacyPreferences(db, legacy, ''), 'nothing-to-import');
  assert.deepEqual(await readPreferences(db), defaults());
}));

test('unreadable legacy value is preserved, not dropped', withDir(async dir => {
  const legacy = join(dir, 'legacy.db');
  legacyDb(legacy, `${V1} INSERT INTO preferences VALUES (1, '{"order":["unknown"],"hidden":[]}');`);
  const db = openTestDatabase(join(dir, 'everwilt.db'));
  await migrate(db);
  assert.equal(await importLegacyPreferences(db, legacy, ''), 'imported');
  await assert.rejects(readPreferences(db), CorruptPreferencesError);
}));

test('legacy file from a newer schema is refused and detached', withDir(async dir => {
  const legacy = join(dir, 'legacy.db');
  legacyDb(legacy, `${V1} PRAGMA user_version = 7;`);
  const db = openTestDatabase(join(dir, 'everwilt.db'));
  await migrate(db);
  await assert.rejects(importLegacyPreferences(db, legacy, ''), UnsupportedSchemaError);
  // DETACH ran: attaching again under the same alias works.
  await db.run('ATTACH DATABASE ? AS legacy', legacy);
  await db.exec('DETACH DATABASE legacy');
}));

test('attach clause is restricted to the two known forms', async () => {
  const db = openTestDatabase();
  await assert.rejects(importLegacyPreferences(db, 'x', " KEY 'secret'"), /Unexpected attach clause/);
});

test('serial adapter runs concurrent callers strictly in order', async () => {
  const db = openTestDatabase();
  await db.exec('CREATE TABLE log (n INTEGER)');
  await Promise.all(Array.from({ length: 20 }, (_, i) => db.run('INSERT INTO log VALUES (?)', i)));
  const rows = db.raw.prepare('SELECT n FROM log ORDER BY rowid').all().map(r => (r as { n: number }).n);
  assert.deepEqual(rows, Array.from({ length: 20 }, (_, i) => i));
});

test('queries issued during a transaction wait for it and see committed state', async () => {
  const db = openTestDatabase();
  await db.exec('CREATE TABLE t (x INTEGER)');
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const tx = db.transaction(async inner => { await inner.run('INSERT INTO t VALUES (1)'); await gate; await inner.run('INSERT INTO t VALUES (2)'); });
  const read = db.getFirst<{ n: number }>('SELECT count(*) AS n FROM t');
  release();
  await tx;
  assert.deepEqual(await read, { n: 2 });
});

test('a failed transaction rolls back and does not jam the queue', async () => {
  const db = openTestDatabase();
  await db.exec('CREATE TABLE t (x INTEGER)');
  await assert.rejects(db.transaction(async inner => { await inner.run('INSERT INTO t VALUES (1)'); throw new Error('boom'); }), /boom/);
  assert.deepEqual(await db.getFirst('SELECT count(*) AS n FROM t'), { n: 0 });
  await assert.rejects(db.transaction(async inner => { await inner.transaction(async () => {}); }), /Nested/);
  await db.run('INSERT INTO t VALUES (3)');
  assert.deepEqual(await db.getFirst('SELECT count(*) AS n FROM t'), { n: 1 });
});

test('serialAdapter accepts a raw async db directly', async () => {
  const db = serialAdapter(rawNodeDb());
  assert.equal(await migrate(db), migrations.length);
});

test('key helpers', () => {
  assert.equal(toHex(new Uint8Array([0, 15, 255])), '000fff');
  assert.ok(isValidKeyHex('a'.repeat(64)));
  for (const bad of [null, '', 'A'.repeat(64), 'a'.repeat(63), `${'a'.repeat(63)}'`]) assert.equal(isValidKeyHex(bad), false);
});

test('only "not a database" counts as proof of encryption', () => {
  for (const yes of [new Error('file is not a database'), new Error('Call to function NativeStatement.finalizeAsync has been rejected. Caused by: Error code 26: file is not a database'), 'SQLITE_NOTADB']) assert.ok(isNotADatabaseError(yes));
  for (const no of ['readable', new Error('database is locked'), new Error('unable to open database file'), new Error('disk I/O error'), null, undefined, 42]) assert.equal(isNotADatabaseError(no), false);
});

test('a real plaintext file is readable, so it would fail the probe', withDir(async dir => {
  const path = join(dir, 'plain.db');
  legacyDb(path, V1);
  const db = rawNodeDb(path);
  let outcome: unknown = 'readable';
  try { await db.getFirstAsync('SELECT count(*) AS n FROM sqlite_master'); } catch (e) { outcome = e; }
  assert.equal(isNotADatabaseError(outcome), false);
}));

test('garbage bytes (stand-in for ciphertext) give SQLite "not a database"', withDir(async dir => {
  const { writeFileSync } = await import('node:fs');
  const path = join(dir, 'cipher.db');
  writeFileSync(path, Buffer.alloc(4096, 0xa5));
  let outcome: unknown = 'readable';
  try { const db = rawNodeDb(path); await db.getFirstAsync('SELECT count(*) AS n FROM sqlite_master'); } catch (e) { outcome = e; }
  assert.ok(isNotADatabaseError(outcome), String(outcome));
}));

test('a failed rollback surfaces as TransactionRollbackError (state unknown)', async () => {
  const { serialAdapter, TransactionRollbackError } = await import('../src/sqlAdapter.ts');
  const raw = rawNodeDb();
  const failingRollback = { ...raw, execAsync: async (sql: string) => { if (sql === 'ROLLBACK') throw new Error('disk gone'); return raw.execAsync(sql); } };
  const db = serialAdapter(failingRollback);
  await assert.rejects(db.transaction(async () => { throw new Error('boom'); }), TransactionRollbackError);
});
