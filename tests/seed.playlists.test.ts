import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import type { SqlDatabase } from '../src/db.ts';
import { migrate } from '../src/schema.ts';
import { serialAdapter } from '../src/sqlAdapter.ts';
import { addSource, commitScan, removeSource, SeedValidationError } from '../src/seed/store.ts';
import { addToPlaylist, createPlaylist, deletePlaylist, listPlaylists, moveInPlaylist, playlistTracks, removeFromPlaylist, renamePlaylist, validatePlaylistExport } from '../src/seed/playlists.ts';

const NOW = '2027-01-01T12:00:00.000Z';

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

async function library(db: SqlDatabase) {
  const sid = await addSource(db, 'content://x/tree/primary%3AMusic', 'Music', { id: 'srcA', now: NOW });
  let n = 0;
  await commitScan(db, sid, ['a', 'b', 'c'].map((x, i) => ({ id: `d${i}`, name: `${x}.mp3`, mime: 'audio/mpeg', size: i + 1 })), true, { newId: () => `item${++n}`, now: NOW });
  const { completeSetup } = await import('../src/seed/collection.ts');
  await completeSetup(db, ['item1', 'item2', 'item3'], NOW); // all three in the starting collection
  return sid;
}

test('create, add, reorder, remove, rename, delete', async () => {
  const db = await fresh();
  await library(db);
  await createPlaylist(db, 'p1', '  Scales  ', NOW);
  for (const id of ['item1', 'item2', 'item3']) await addToPlaylist(db, 'p1', id, NOW);
  await moveInPlaylist(db, 'p1', 0, 2, NOW);
  assert.deepEqual((await playlistTracks(db, 'p1')).map(t => t.title), ['b.mp3', 'c.mp3', 'a.mp3']);
  const second = (await playlistTracks(db, 'p1'))[1]!;
  await removeFromPlaylist(db, 'p1', second.position, NOW);
  assert.deepEqual((await playlistTracks(db, 'p1')).map(t => t.title), ['b.mp3', 'a.mp3']);
  await renamePlaylist(db, 'p1', 'Warm-up', NOW);
  const [p] = await listPlaylists(db);
  assert.deepEqual([p!.name, p!.count], ['Warm-up', 2]);
  assert.ok(p!.revision > 1);
  await deletePlaylist(db, 'p1');
  assert.deepEqual(await listPlaylists(db), []);
});

test('names are cleaned and required; missing playlist or entry is refused', async () => {
  const db = await fresh();
  await library(db);
  await assert.rejects(createPlaylist(db, 'p1', '   ', NOW), SeedValidationError);
  await createPlaylist(db, 'p1', 'Etudes', NOW);
  await assert.rejects(addToPlaylist(db, 'p1', 'ghost', NOW), SeedValidationError);
  await assert.rejects(addToPlaylist(db, 'nope', 'item1', NOW), SeedValidationError);
  await assert.rejects(moveInPlaylist(db, 'p1', 0, 1, NOW), SeedValidationError);
});

test('removing a folder removes its entries from playlists; availability follows bindings', async () => {
  const db = await fresh();
  const sid = await library(db);
  await createPlaylist(db, 'p1', 'All', NOW);
  await addToPlaylist(db, 'p1', 'item1', NOW);
  assert.equal((await playlistTracks(db, 'p1'))[0]!.available, true);
  await removeSource(db, sid);
  assert.deepEqual(await playlistTracks(db, 'p1'), []);
  assert.equal((await listPlaylists(db))[0]!.count, 0);
});

test('export validation is strict', () => {
  const ok = { playlists: [{ id: 'p1', name: 'A', created_at: NOW, updated_at: NOW, revision: 1 }], entries: [{ playlist_id: 'p1', position: 0, item_id: 'i1' }] };
  assert.deepEqual(validatePlaylistExport(ok, new Set(['i1'])), ok);
  assert.throws(() => validatePlaylistExport({ ...ok, extra: 1 }, new Set(['i1'])));
  assert.throws(() => validatePlaylistExport(ok, new Set()));
  assert.throws(() => validatePlaylistExport({ ...ok, entries: [{ ...ok.entries[0], position: -1 }] }, new Set(['i1'])));
  assert.throws(() => validatePlaylistExport({ ...ok, playlists: [{ ...ok.playlists[0], name: ' A' }] }, new Set(['i1'])));
});

test('G22: huge positions, impossible dates and missing playlists are refused', async () => {
  const ok = { playlists: [{ id: 'p1', name: 'A', created_at: NOW, updated_at: NOW, revision: 1 }], entries: [{ playlist_id: 'p1', position: 0, item_id: 'i1' }] };
  assert.throws(() => validatePlaylistExport({ ...ok, entries: [{ ...ok.entries[0], position: Number.MAX_SAFE_INTEGER }] }, new Set(['i1'])));
  for (const bad of ['2026-99-99T99:99:99Z', '2026-02-30T00:00:00Z', '2026-02-31T00:00:00Z']) {
    assert.throws(() => validatePlaylistExport({ ...ok, playlists: [{ ...ok.playlists[0], updated_at: bad }] }, new Set(['i1'])), bad);
  }
  const db = await fresh();
  await assert.rejects(renamePlaylist(db, 'ghost', 'X', NOW), SeedValidationError);
  await assert.rejects(createPlaylist(db, 'bad id!', 'X', NOW), SeedValidationError);
});

test('G22: removing an entry bumps the playlists that held it; replaceSeed clears playlist tracks', async () => {
  const db = await fresh();
  await library(db);
  await createPlaylist(db, 'p1', 'A', NOW);
  await addToPlaylist(db, 'p1', 'item1', NOW);
  const before = (await listPlaylists(db))[0]!.revision;
  const { removeItem, replaceSeed } = await import('../src/seed/store.ts');
  await removeItem(db, 'item1', '2027-01-02T00:00:00.000Z');
  const after = (await listPlaylists(db))[0]!;
  assert.equal(after.revision, before + 1);
  assert.equal(after.updated_at, '2027-01-02T00:00:00.000Z');
  await addToPlaylist(db, 'p1', 'item2', NOW);
  await db.transaction(tx => replaceSeed(tx, { sources: [], items: [] }));
  assert.equal((await db.getFirst<{ n: number }>('SELECT count(*) AS n FROM seed_playlist_entries'))?.n, 0);
});
