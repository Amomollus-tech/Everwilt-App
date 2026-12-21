import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import type { SqlDatabase } from '../src/db.ts';
import { migrate } from '../src/schema.ts';
import { serialAdapter } from '../src/sqlAdapter.ts';
import {
  addSource, commitScan, disconnectSource, exportSeed, listItems, listSources, playable, removeItem, removeSource, replaceSeed,
  SeedDataError, validateSeedExport,
} from '../src/seed/store.ts';

const NOW = '2026-12-18T12:00:00.000Z';
const LATER = '2026-12-18T13:00:00.000Z';
let n = 0;
const newId = () => `item-${++n}`;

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

const TREE = 'content://com.android.externalstorage.documents/tree/primary%3AMusic';
const docs = [
  { id: 'primary:Music/a.mp3', name: 'Goddess.mp3', mime: 'audio/mpeg', size: 100 },
  { id: 'primary:Music/b.mp4', name: 'clip.mp4', mime: 'video/mp4', size: 200 },
];

test('add a folder once; scanning records entries; rescans keep identity', async () => {
  const db = await fresh();
  const s1 = await addSource(db, TREE, 'Music', { id: 'src1', now: NOW });
  assert.equal(await addSource(db, TREE, 'Music again', { id: 'src2', now: NOW }), s1, 'same folder reuses its source');
  const r1 = await commitScan(db, s1, docs, true, { newId, now: NOW });
  assert.deepEqual([r1.added, r1.updated, r1.missing, r1.rejected], [2, 0, 0, 0]);
  const before = (await listItems(db)).map(i => i.id);
  const r2 = await commitScan(db, s1, [{ ...docs[0]!, name: 'Goddess (renamed).mp3' }, docs[1]!], true, { newId, now: LATER });
  assert.deepEqual([r2.added, r2.updated], [0, 2]);
  const after = await listItems(db);
  assert.deepEqual(after.map(i => i.id).sort(), before.sort(), 'same documents keep their entries');
  assert.ok(after.some(i => i.filename === 'Goddess (renamed).mp3' && i.revision === 2));
  assert.deepEqual((await listSources(db)).map(s => [s.label, s.connected, s.items]), [['Music', true, 2]]);
});

test('only a complete scan marks missing files; nothing is deleted', async () => {
  const db = await fresh();
  const s = await addSource(db, TREE, 'Music', { id: 'src', now: NOW });
  await commitScan(db, s, docs, true, { newId, now: NOW });
  const partial = await commitScan(db, s, [docs[0]!], false, { newId, now: NOW });
  assert.equal(partial.missing, 0);
  assert.ok((await listItems(db)).every(i => i.available));
  const full = await commitScan(db, s, [docs[0]!], true, { newId, now: NOW });
  assert.equal(full.missing, 1);
  const items = await listItems(db);
  assert.equal(items.length, 2, 'missing entry kept');
  assert.equal(items.filter(i => !i.available).length, 1);
  const gone = items.find(i => !i.available)!;
  const { completeSetup } = await import('../src/seed/collection.ts');
  await completeSetup(db, items.map(i => i.id), NOW); // C16: only collection entries can play
  assert.equal(await playable(db, gone.id), null);
  const ok = items.find(i => i.available)!;
  assert.deepEqual(await playable(db, ok.id), { treeUri: TREE, documentId: docs[0]!.id });
});

test('bad names are rejected, not stored', async () => {
  const db = await fresh();
  const s = await addSource(db, TREE, 'Music', { id: 'src', now: NOW });
  const r = await commitScan(db, s, [{ id: 'x', name: 'bad\u0000name.mp3', mime: 'audio/mpeg', size: 1 }, { id: 'y', name: '', mime: 'audio/mpeg', size: 1 }, docs[0]!], true, { newId, now: NOW });
  assert.deepEqual([r.added, r.rejected], [1, 2]);
});

test('disconnect keeps entries unlinked; remove source removes its entries; remove entry', async () => {
  const db = await fresh();
  const s = await addSource(db, TREE, 'Music', { id: 'src', now: NOW });
  await commitScan(db, s, docs, true, { newId, now: NOW });
  assert.equal(await disconnectSource(db, s), TREE);
  const items = await listItems(db);
  assert.equal(items.length, 2);
  assert.ok(items.every(i => !i.linked && !i.available));
  await removeItem(db, items[0]!.id);
  assert.equal((await listItems(db)).length, 1);
  await removeSource(db, s);
  assert.equal((await listItems(db)).length, 0);
  assert.equal((await listSources(db)).length, 0);
});

test('backup module: exports records only, restores unlinked, strict validation', async () => {
  const db = await fresh();
  const s = await addSource(db, TREE, 'Music', { id: 'src', now: NOW });
  await commitScan(db, s, docs, true, { newId, now: NOW });
  const e = await exportSeed(db);
  assert.equal(JSON.stringify(e).includes('content://'), false, 'no folder access in backups');
  assert.equal(JSON.stringify(e).includes('primary:Music'), false, 'no provider document ids in backups');
  const parsed = validateSeedExport(JSON.parse(JSON.stringify(e)));
  const dst = await fresh();
  await dst.transaction(async tx => { await replaceSeed(tx, parsed); });
  assert.deepEqual(await exportSeed(dst), e);
  assert.ok((await listItems(dst)).every(i => !i.linked), 'restored entries need their folder picked again');
  const it = e.items[0]!;
  for (const bad of [
    { ...e, extra: [] },
    { ...e, items: [{ ...it, source_id: 'ghost' }] },
    { ...e, items: [{ ...it, kind: 'image' }] },
    { ...e, items: [{ ...it, filename: ' padded ' }] },
    { ...e, items: [{ ...it, size_bytes: -1 }] },
    { ...e, items: [it, it] },
    { ...e, items: [{ ...it, created_at: LATER, updated_at: NOW }] },
    { ...e, sources: [{ ...e.sources[0], kind: 'file' }] },
  ]) assert.throws(() => validateSeedExport(bad), SeedDataError);
});

test('relink after restore: unique name+size matches get their files back; ambiguous ones are left alone', async () => {
  const { reconnectSource } = await import('../src/seed/store.ts');
  const db = await fresh();
  const s = await addSource(db, TREE, 'Music', { id: 'src', now: NOW });
  await commitScan(db, s, [...docs, { id: 'd1', name: 'dup.mp3', mime: 'audio/mpeg', size: 5 }, { id: 'd2', name: 'dup.mp3', mime: 'audio/mpeg', size: 5 }], true, { newId, now: NOW });
  const ids = (await listItems(db)).map(i => i.id).sort();
  const dst = await fresh();
  await dst.transaction(async tx => { await replaceSeed(tx, await exportSeed(db)); });
  const NEW_TREE = 'content://com.android.externalstorage.documents/tree/primary%3AMusic2';
  await reconnectSource(dst, s, NEW_TREE);
  const r = await commitScan(dst, s, [{ ...docs[0]!, id: 'new-a' }, { ...docs[1]!, id: 'new-b' }, { id: 'n1', name: 'dup.mp3', mime: 'audio/mpeg', size: 5 }], true, { newId, now: LATER });
  assert.deepEqual([r.relinked, r.ambiguous, r.added], [2, 1, 0]);
  const after = await listItems(dst);
  assert.deepEqual(after.map(i => i.id).sort(), ids, 'no duplicates, identities kept');
  assert.equal(after.filter(i => i.linked).length, 2);
  await assert.rejects(reconnectSource(dst, 'ghost', NEW_TREE), /no longer in your library/);
});
