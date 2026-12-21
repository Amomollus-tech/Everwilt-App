import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import type { SqlDatabase } from '../src/db.ts';
import { migrate } from '../src/schema.ts';
import { serialAdapter } from '../src/sqlAdapter.ts';
import { addSource, commitScan, disconnectSource, playable, reconnectSource, removeItem, SeedValidationError } from '../src/seed/store.ts';
import { archiveEntry, chooseFromOffer, collectionState, completeSetup, drawOffer, exportCollection, listArchived, listCollection, restoreEntry, setupCandidates, validateCollectionExport } from '../src/seed/collection.ts';
import { addToPlaylist, createPlaylist, playableQueue, playlistTracks } from '../src/seed/playlists.ts';

const NOW = '2027-01-01T12:00:00.000Z';
const LATER = '2027-01-02T12:00:00.000Z';
const fixed = (xs: number[]) => { let i = 0; return () => xs[i++ % xs.length]!; };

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

/** Five synthetic entries, item1..item5, in one connected folder. */
async function library(db: SqlDatabase) {
  const sid = await addSource(db, 'content://x/tree/primary%3AMusic', 'Music', { id: 'srcA', now: NOW });
  let n = 0;
  await commitScan(db, sid, ['a', 'b', 'c', 'd', 'e'].map((x, i) => ({ id: `d${i}`, name: `${x}.mp3`, mime: 'audio/mpeg', size: i + 1 })), true, { newId: () => `item${++n}`, now: NOW });
  return sid;
}

test('before setup nothing is playable; setup unlocks exactly the chosen entries, once', async () => {
  const db = await fresh();
  await library(db);
  assert.equal((await setupCandidates(db)).length, 5);
  assert.equal(await playable(db, 'item1'), null);
  await assert.rejects(drawOffer(db, 'o1', NOW), SeedValidationError);
  await completeSetup(db, ['item1', 'item2'], NOW);
  assert.deepEqual((await listCollection(db)).map(e => e.id), ['item1', 'item2']);
  assert.ok(await playable(db, 'item1'));
  assert.equal(await playable(db, 'item3'), null, 'locked entries never play');
  await assert.rejects(completeSetup(db, ['item3'], NOW), SeedValidationError);
  const st = await collectionState(db);
  assert.deepEqual([st.setupDone, st.unlocked, st.locked, st.eligible], [true, 2, 3, 3]);
});

test('discovery: up to three distinct eligible, owner picks one, the offer closes; no reroll', async () => {
  const db = await fresh();
  await library(db);
  await completeSetup(db, ['item1', 'item2'], NOW);
  const hand = await drawOffer(db, 'o1', NOW, fixed([0, 0, 0]));
  assert.equal(hand.length, 3);
  assert.equal(new Set(hand).size, 3);
  assert.ok(hand.every(h => ['item3', 'item4', 'item5'].includes(h)));
  // An open offer unlocks nothing and cannot be redrawn.
  assert.equal(await playable(db, hand[0]!), null);
  await assert.rejects(drawOffer(db, 'o2', NOW), /already have a discovery/);
  assert.equal((await collectionState(db)).offer?.items.length, 3);
  assert.equal(await chooseFromOffer(db, 'o1', hand[1]!, LATER), true);
  assert.equal(await chooseFromOffer(db, 'o1', hand[1]!, LATER), false, 'a double tap is harmless');
  await assert.rejects(chooseFromOffer(db, 'o1', hand[0]!, LATER), SeedValidationError, 'the other cards are gone');
  assert.equal((await collectionState(db)).offer, null);
  assert.ok(await playable(db, hand[1]!));
  // Two left, then one, then none.
  assert.equal((await drawOffer(db, 'o2', LATER)).length, 2);
});

test('hand shrinks to what is eligible; zero eligible means no discovery; unavailable files are not offered', async () => {
  const db = await fresh();
  const sid = await library(db);
  await completeSetup(db, ['item1', 'item2', 'item3', 'item4'], NOW);
  assert.deepEqual(await drawOffer(db, 'o1', NOW), ['item5']);
  await chooseFromOffer(db, 'o1', 'item5', NOW);
  await assert.rejects(drawOffer(db, 'o2', NOW), /Nothing is left/);
  const db2 = await fresh();
  const sid2 = await library(db2);
  await completeSetup(db2, [], NOW);
  await disconnectSource(db2, sid2);
  assert.equal((await collectionState(db2)).eligible, 0, 'only files on this phone can be offered');
  void sid;
});

test('archive hides from the collection and playlists, restore brings it back with no new unlock; archived never re-enters discovery', async () => {
  const db = await fresh();
  await library(db);
  await completeSetup(db, ['item1', 'item2'], NOW);
  await createPlaylist(db, 'p1', 'Warm-up', NOW);
  await addToPlaylist(db, 'p1', 'item1', NOW);
  await addToPlaylist(db, 'p1', 'item2', NOW);
  await assert.rejects(addToPlaylist(db, 'p1', 'item3', NOW), /Only entries in your collection/);
  await archiveEntry(db, 'item1', LATER);
  assert.deepEqual((await listCollection(db)).map(e => e.id), ['item2']);
  assert.deepEqual((await listArchived(db)).map(e => e.id), ['item1']);
  assert.equal(await playable(db, 'item1'), null);
  assert.deepEqual((await playlistTracks(db, 'p1')).map(t => t.item_id), ['item2'], 'hidden, place kept');
  assert.deepEqual((await playableQueue(db, 'p1')).entries.map(e => e.id), ['item2'], 'skipped in playback');
  const st = await collectionState(db);
  assert.deepEqual([st.unlocked, st.archived, st.locked, st.eligible], [1, 1, 3, 3], 'archived is not eligible');
  await restoreEntry(db, 'item1', LATER);
  assert.deepEqual((await playlistTracks(db, 'p1')).map(t => t.item_id), ['item1', 'item2'], 'order preserved');
  const ex = await exportCollection(db);
  assert.deepEqual(ex.events.map(e => e.kind), ['setup', 'setup', 'archive', 'restore']);
});

test('new files found later start locked; disconnect and reconnect keep unlocks by logical id', async () => {
  const db = await fresh();
  const sid = await library(db);
  await completeSetup(db, ['item1'], NOW);
  await commitScan(db, sid, [...['a', 'b', 'c', 'd', 'e'].map((x, i) => ({ id: `d${i}`, name: `${x}.mp3`, mime: 'audio/mpeg', size: i + 1 })), { id: 'd9', name: 'new.mp3', mime: 'audio/mpeg', size: 9 }], true, { newId: () => 'item9', now: LATER });
  assert.deepEqual((await listCollection(db)).map(e => e.id), ['item1']);
  await disconnectSource(db, sid);
  assert.deepEqual((await listCollection(db)).map(e => [e.id, e.available]), [['item1', false]], 'unlock survives losing access');
  await reconnectSource(db, sid, 'content://x/tree/primary%3AMusic');
  await commitScan(db, sid, [{ id: 'd0', name: 'a.mp3', mime: 'audio/mpeg', size: 1 }], false, { newId: () => 'never', now: LATER });
  assert.ok(await playable(db, 'item1'));
});

test('removing an entry drops its unlock and offer card but keeps history; backups validate strictly', async () => {
  const db = await fresh();
  await library(db);
  await completeSetup(db, ['item1'], NOW);
  await drawOffer(db, 'o1', NOW, fixed([0]));
  await removeItem(db, 'item1', LATER);
  const ex = await exportCollection(db);
  assert.equal(ex.unlocks.length, 0);
  assert.ok(ex.events.some(e => e.item_id === 'item1'), 'history keeps the logical id');
  const items = new Set(['item2', 'item3', 'item4', 'item5']);
  assert.deepEqual(validateCollectionExport(ex, items), ex);
  assert.throws(() => validateCollectionExport({ ...ex, offer: [{ ...ex.offer[0]!, position: 2 }] }, items), /position/);
  assert.throws(() => validateCollectionExport({ ...ex, unlocks: [{ item_id: 'ghost', unlocked_at: NOW, method: 'setup', archived_at: null }] }, items));
  assert.throws(() => validateCollectionExport({ ...ex, setupCompletedAt: null }, items), /without setup/);
  assert.throws(() => validateCollectionExport({ ...ex, events: [...ex.events].reverse() }, items), /order/);
});
