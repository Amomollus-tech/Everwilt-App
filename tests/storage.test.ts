import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaults, move, toggle } from '../src/preferences.ts';
import { CorruptPreferencesError, readPreferences, writePreferences } from '../src/preferencesStore.ts';
import { migrate, migrations, schemaVersion, UnsupportedSchemaError, type Migration } from '../src/schema.ts';
import { openTestDatabase } from './support/nodeSqlite.ts';

const latest = migrations[migrations.length - 1].version;

test('fresh database migrates to latest schema and is idempotent', async () => {
  const db = openTestDatabase();
  assert.equal(await schemaVersion(db), 0);
  assert.equal(await migrate(db), latest);
  assert.equal(await migrate(db), latest);
  assert.equal(await schemaVersion(db), latest);
});

test('database from a newer app version is refused and left unchanged', async () => {
  const db = openTestDatabase();
  db.raw.exec(`PRAGMA user_version = ${latest + 1}; CREATE TABLE future (x TEXT); INSERT INTO future VALUES ('kept');`);
  await assert.rejects(migrate(db), UnsupportedSchemaError);
  assert.equal(await schemaVersion(db), latest + 1);
  assert.deepEqual(await db.getFirst('SELECT x FROM future'), { x: 'kept' });
});

test('failed migration rolls back its changes and version bump', async () => {
  const db = openTestDatabase();
  await migrate(db);
  await writePreferences(db, toggle(defaults(), 'library'));
  const failing: Migration[] = [
    ...migrations,
    { version: latest + 1, up: async tx => { await tx.exec('CREATE TABLE partial (x TEXT)'); throw new Error('simulated failure'); } },
  ];
  await assert.rejects(migrate(db, failing), /simulated failure/);
  assert.equal(await schemaVersion(db), latest);
  assert.equal(await db.getFirst("SELECT name FROM sqlite_master WHERE name = 'partial'"), null);
  assert.deepEqual((await readPreferences(db)).hidden, ['library']);
});

test('migration list must be consecutive', async () => {
  const db = openTestDatabase();
  await assert.rejects(migrate(db, [{ version: 2, up: async () => {} }]), /consecutively/);
  assert.equal(await schemaVersion(db), 0);
});

test('preferences default when unset, then round-trip', async () => {
  const db = openTestDatabase();
  await migrate(db);
  assert.deepEqual(await readPreferences(db), defaults());
  const changed = move(toggle(defaults(), 'agenda'), 'overview', -1);
  await writePreferences(db, changed);
  assert.deepEqual(await readPreferences(db), changed);
  await writePreferences(db, defaults());
  assert.deepEqual(await readPreferences(db), defaults());
});

test('corrupt stored layout is reported and not overwritten by reading', async () => {
  const db = openTestDatabase();
  await migrate(db);
  await db.run('INSERT INTO preferences (id, value) VALUES (?, ?)', 1, '{"order":["unknown"],"hidden":[]}');
  await assert.rejects(readPreferences(db), CorruptPreferencesError);
  assert.deepEqual(await db.getFirst('SELECT value FROM preferences WHERE id = 1'), { value: '{"order":["unknown"],"hidden":[]}' });
  await writePreferences(db, defaults());
  assert.deepEqual(await readPreferences(db), defaults());
});

test('file-backed database persists across reopen', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'everwilt-'));
  try {
    const path = join(dir, 'prefs.db');
    const first = openTestDatabase(path);
    await migrate(first);
    await writePreferences(first, toggle(defaults(), 'overview'));
    await first.close();
    const second = openTestDatabase(path);
    assert.equal(await migrate(second), latest);
    assert.deepEqual((await readPreferences(second)).hidden, ['overview']);
    await second.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('v1 database upgrades to v2 keeping preferences; app_meta works', async () => {
  const { getMeta, setMeta, META_LAST_BACKUP } = await import('../src/appMeta.ts');
  const db = openTestDatabase();
  await migrate(db, migrations.slice(0, 1));
  await writePreferences(db, toggle(defaults(), 'agenda'));
  assert.equal(await migrate(db), migrations.length);
  assert.deepEqual((await readPreferences(db)).hidden, ['agenda']);
  assert.equal(await getMeta(db, META_LAST_BACKUP), null);
  await setMeta(db, META_LAST_BACKUP, '2026-12-17T23:00:00.000Z');
  await setMeta(db, META_LAST_BACKUP, '2026-12-18T01:00:00.000Z');
  assert.equal(await getMeta(db, META_LAST_BACKUP), '2026-12-18T01:00:00.000Z');
});
