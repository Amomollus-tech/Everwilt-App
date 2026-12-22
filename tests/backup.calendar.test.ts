import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { BackupError, type KdfPolicy } from '../src/backupFormat.ts';
import { applySnapshot, buildSnapshot, createBackupFile, openBackupFile, parseSnapshot, type Snapshot } from '../src/backupData.ts';
import { cancelOccurrence, createEvent, listOccurrences, replaceOccurrence } from '../src/calendar/store.ts';
import { parseDate, startOfDay } from '../src/calendar/time.ts';
import { defaults, toggle } from '../src/preferences.ts';
import { writePreferences } from '../src/preferencesStore.ts';
import { migrate } from '../src/schema.ts';
import { openTestDatabase } from './support/nodeSqlite.ts';

const TEST_POLICY: KdfPolicy = { minM: 64, maxM: 262144, minT: 1, maxT: 10, maxP: 4 };
const deps = { random: (n: number) => new Uint8Array(randomBytes(n)), policy: TEST_POLICY, kdf: { m: 64, t: 1, p: 1 } };
const PASS = 'correct horse battery staple';
const NY = 'America/New_York';
const meta = () => ({ appVersion: '0.1.0', exportId: 'x', exportedAt: '2026-12-18T05:00:00.000Z' });
const NOW = '2026-12-18T05:00:00.000Z';
const window = () => [startOfDay(parseDate('2027-01-01')!, NY), startOfDay(parseDate('2027-03-01')!, NY)] as const;
const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
async function code(f: () => unknown) { try { await f(); } catch (e) { if (e instanceof BackupError) return e.code; throw e; } return 'no-error'; }

async function populated() {
  const db = openTestDatabase();
  await migrate(db);
  await writePreferences(db, toggle(defaults(), 'library'));
  await createEvent(db, { kind: 'timed', title: 'Dentist', startLocal: '2027-02-10T14:30', tz: NY, durationMin: 45 }, { id: 'a', now: NOW });
  await createEvent(db, { kind: 'allday', title: 'Class', startDate: '2027-01-04', spanDays: 1, rule: { freq: 'WEEKLY', interval: 1, byDay: [0], count: 4 } }, { id: 'b', now: NOW });
  await cancelOccurrence(db, 'b', '2027-01-11');
  await replaceOccurrence(db, 'b', '2027-01-18', { kind: 'allday', title: 'Class (moved)', startDate: '2027-01-19', spanDays: 1 }, { id: 'c', now: NOW });
  return db;
}

test('LIB25/CAL26 calendar round-trips exactly: ids, revisions, exceptions, same occurrences', async () => {
  const src = await populated();
  const { bytes } = await createBackupFile(src, PASS, meta(), deps);
  const snap = await openBackupFile(bytes, PASS, deps);
  assert.equal(snap.counts.calendarEvents, 3);
  assert.equal(snap.counts.calendarExceptions, 2);
  const dst = openTestDatabase();
  await migrate(dst);
  await applySnapshot(dst, snap);
  assert.deepEqual(await listOccurrences(dst, ...window(), NY), await listOccurrences(src, ...window(), NY));
  assert.deepEqual(await dst.getAll('SELECT * FROM calendar_events ORDER BY id'), await src.getAll('SELECT * FROM calendar_events ORDER BY id'));
});

test('a v1 (preferences-only) backup still restores, with an empty calendar', async () => {
  const v1 = { kind: 'everwilt-logical-backup', recordSchemaVersion: 1, dbSchemaVersion: 2, ...meta(), data: { preferences: null }, counts: { preferences: 0 } };
  const snap = parseSnapshot(enc(v1));
  assert.equal(snap.counts.calendarEvents, 0);
  const dst = await populated();
  await applySnapshot(dst, snap);
  assert.deepEqual(await listOccurrences(dst, ...window(), NY), []);
});

test('invalid calendar contents are refused before anything changes', async () => {
  const base = await buildSnapshot(await populated(), meta());
  const ev = base.data.calendar.events;
  const mutate = (f: (s: Snapshot) => void) => { const s = structuredClone(base); f(s); return s; };
  const bad = [
    mutate(s => { s.data.calendar.events.push({ ...ev[0] }); s.counts.calendarEvents++; }),                     // duplicate id
    mutate(s => { s.data.calendar.events[0].tz = 'Nowhere/Land'; }),                                             // invalid zone
    mutate(s => { s.data.calendar.events[0].rule = '{bad'; }),                                                   // unreadable rule
    mutate(s => { s.data.calendar.exceptions[0].series_id = 'zzz'; }),                                           // orphan exception
    mutate(s => { s.data.calendar.events = s.data.calendar.events.filter(e => e.id !== 'c'); s.counts.calendarEvents--; }), // replacement missing
    mutate(s => { s.counts.calendarEvents = 99; }),                                                              // count mismatch
    mutate(s => { (s.data.calendar.events[0] as unknown as Record<string, unknown>).extra = 1; }),               // unknown field
    mutate(s => { s.data.calendar.events[0].revision = 0; }),
  ];
  const dst = await populated();
  const before = await dst.getAll('SELECT * FROM calendar_events ORDER BY id');
  for (const b of bad) assert.equal(await code(() => parseSnapshot(enc(b))), 'invalid-contents');
  assert.deepEqual(await dst.getAll('SELECT * FROM calendar_events ORDER BY id'), before);
});

test('library round-trips in backups; v2 (pre-library) backups restore an empty library', async () => {
  const { createEntry, createTag, exportLibrary } = await import('../src/library/store.ts');
  const src = await populated();
  const t = await createTag(src, 'Seeds', 't1');
  await createEntry(src, { title: 'Zinnia', notes: 'sow after frost', tagIds: [t.id] }, { id: 'z', now: NOW });
  const { bytes } = await createBackupFile(src, PASS, meta(), deps);
  const snap = await openBackupFile(bytes, PASS, deps);
  assert.deepEqual([snap.counts.libraryEntries, snap.counts.libraryTags, snap.counts.libraryLinks], [1, 1, 1]);
  const dst = openTestDatabase();
  await migrate(dst);
  await applySnapshot(dst, snap);
  assert.deepEqual(await exportLibrary(dst), await exportLibrary(src));
  const v2 = structuredClone(snap) as unknown as Record<string, any>;
  v2.recordSchemaVersion = 2; delete v2.data.library;
  for (const k of ['libraryEntries', 'libraryTags', 'libraryLinks']) delete v2.counts[k];
  const old = parseSnapshot(enc(v2));
  assert.equal(old.counts.libraryEntries, 0);
  await applySnapshot(dst, old);
  assert.deepEqual(await exportLibrary(dst), { entries: [], tags: [], links: [] });
  const bad = structuredClone(snap) as unknown as Record<string, any>;
  bad.data.library.links.push({ entry_id: 'ghost', tag_id: 't1' }); bad.counts.libraryLinks++;
  assert.equal(await code(() => parseSnapshot(enc(bad))), 'invalid-contents');
});

test('restore digest covers every module, not just preferences', async () => {
  const { currentDigest, dataDigest, readCurrentData } = await import('../src/backupData.ts');
  const a = await populated();
  const b = await populated();
  assert.equal(await currentDigest(a), await currentDigest(b)); // same content -> same digest
  await createEvent(b, { kind: 'timed', title: 'Extra', startLocal: '2027-02-11T09:00', tz: NY, durationMin: 30 }, { id: 'zz', now: NOW });
  assert.notEqual(await currentDigest(a), await currentDigest(b)); // identical preferences, different calendar
  // digest of a snapshot equals digest of the database it came from, regardless of row key order
  const snap = await buildSnapshot(b, meta());
  const shuffled = structuredClone(snap);
  shuffled.data.calendar.events.reverse();
  shuffled.data.calendar.events = shuffled.data.calendar.events.map(e => Object.fromEntries(Object.entries(e).reverse()) as typeof e);
  assert.equal(dataDigest(shuffled.data), await currentDigest(b));
  let current: unknown;
  await b.transaction(async tx => { current = await readCurrentData(tx); });
  assert.equal(dataDigest(current as typeof snap.data), dataDigest(snap.data));
});

test('applySnapshot verifies exact records and rolls back on mismatch', async () => {
  const { currentDigest } = await import('../src/backupData.ts');
  const src = await populated();
  const snap = await buildSnapshot(src, meta());
  const dst = await populated();
  await createEvent(dst, { kind: 'allday', title: 'Keep me', startDate: '2027-03-01', spanDays: 1 }, { id: 'keep', now: NOW });
  const before = await currentDigest(dst);
  // A snapshot that can't round-trip exactly must not leave partial state.
  const bad = structuredClone(snap) as unknown as Record<string, any>;
  bad.data.calendar.events[0].notes = 42; // stored as text '42' by SQLite, so it can't round-trip exactly
  await assert.rejects(applySnapshot(dst, bad as unknown as Snapshot));
  assert.equal(await currentDigest(dst), before);
});

test('G10 finding 7: deleting a moved occurrence cancels the slot; backup still validates', async () => {
  const db = await populated();
  // 'c' is the moved occurrence created in populated()
  const moved = await (await import('../src/calendar/store.ts')).getEvent(db, 'c');
  assert.ok(moved?.seriesId);
  await (await import('../src/calendar/store.ts')).deleteEvent(db, 'c', 1);
  const ex = await db.getFirst<{ kind: string; replacement_id: string | null }>(
    'SELECT kind, replacement_id FROM calendar_exceptions WHERE series_id = ? AND original_key = ?',
    moved!.seriesId, moved!.originalKey,
  );
  assert.equal(ex?.kind, 'cancelled');
  assert.equal(ex?.replacement_id, null);
  // Backup of this state must open (no dangling replaced exception)
  const { bytes } = await createBackupFile(db, PASS, meta(), deps);
  const snap = await openBackupFile(bytes, PASS, deps);
  assert.equal(snap.counts.calendarEvents, 2);
});

test('G10 finding 7: updating a moved occurrence cannot add a rule', async () => {
  const { getEvent, updateEvent, CalendarValidationError } = await import('../src/calendar/store.ts');
  const db = await populated();
  const moved = await getEvent(db, 'c');
  await assert.rejects(
    () => updateEvent(db, 'c', 1, { kind: 'allday', title: 'Class (moved)', startDate: '2027-01-19', spanDays: 1, rule: { freq: 'DAILY', interval: 1, count: 2 } }, { now: NOW }),
    CalendarValidationError,
  );
  assert.equal((await getEvent(db, 'c'))?.revision, moved?.revision);
});

test('G10 finding 9: parseCalendar rejects bad fold, id, revision', async () => {
  const src = await populated();
  const { bytes } = await createBackupFile(src, PASS, meta(), deps);
  const good = await openBackupFile(bytes, PASS, deps);
  const badFold = structuredClone(good) as unknown as Record<string, any>;
  badFold.data.calendar.events[0].fold = 2;
  assert.equal(await code(() => parseSnapshot(enc(badFold))), 'invalid-contents');
  const badId = structuredClone(good) as unknown as Record<string, any>;
  badId.data.calendar.events[0].id = 'bad id';
  assert.equal(await code(() => parseSnapshot(enc(badId))), 'invalid-contents');
  const badRev = structuredClone(good) as unknown as Record<string, any>;
  badRev.data.calendar.events[0].revision = 2_000_000;
  assert.equal(await code(() => parseSnapshot(enc(badRev))), 'invalid-contents');
});

test('G10 property: random legal calendar writes round-trip through backup → restore', async () => {
  const { createEvent, updateEvent, cancelOccurrence, replaceOccurrence, deleteEvent, exportCalendar, getEvent } = await import('../src/calendar/store.ts');
  const db = openTestDatabase();
  await migrate(db);
  const titles = ['Alpha', 'Beta', 'Gamma', 'Delta'];
  const days = ['2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22'];
  // Seed a series
  await createEvent(db, { kind: 'allday', title: 'Series', startDate: '2027-01-04', spanDays: 1, rule: { freq: 'WEEKLY', interval: 1, byDay: [0], count: 6 } }, { id: 'series', now: NOW });
  const ops = [
    async () => { await createEvent(db, { kind: 'timed', title: titles[Math.floor(Math.random() * titles.length)], startLocal: `${days[Math.floor(Math.random() * days.length)]}T10:00`, tz: NY, durationMin: 30 }, { id: `e${Math.random().toString(36).slice(2, 8)}`, now: NOW }); },
    async () => { const e = await getEvent(db, 'series'); if (e) await updateEvent(db, 'series', e.revision, { kind: 'allday', title: 'Series renamed', startDate: '2027-01-04', spanDays: 1, rule: e.rule }, { now: NOW }); },
    async () => { await cancelOccurrence(db, 'series', '2027-01-11').catch(() => undefined); },
    async () => { await replaceOccurrence(db, 'series', '2027-01-18', { kind: 'allday', title: 'Moved', startDate: '2027-01-19', spanDays: 1 }, { id: 'moved', now: NOW }).catch(() => undefined); },
    async () => { const m = await getEvent(db, 'moved'); if (m) await deleteEvent(db, 'moved', m.revision); },
  ];
  for (let i = 0; i < 8; i++) await ops[Math.floor(Math.random() * ops.length)]();
  const before = await exportCalendar(db);
  const { bytes } = await createBackupFile(db, PASS, meta(), deps);
  const snap = await openBackupFile(bytes, PASS, deps);
  const dst = openTestDatabase();
  await migrate(dst);
  await applySnapshot(dst, snap);
  const after = await exportCalendar(dst);
  assert.deepEqual(after.events.map(e => e.id).sort(), before.events.map(e => e.id).sort());
  assert.deepEqual(after.exceptions, before.exceptions);
});

test('v4: Wiltglass settings and presets round-trip; older backups reset them; digest covers them', async () => {
  const { createPreset, SETTINGS_KEY } = await import('../src/wiltglass/presets.ts');
  const { setMeta } = await import('../src/appMeta.ts');
  const { DEFAULT_SETTINGS } = await import('../src/wiltglass/model.ts');
  const { currentDigest } = await import('../src/backupData.ts');
  const src = await populated();
  const slow = { ...DEFAULT_SETTINGS, bpm: 72, beatsPerBar: 2, rhythm: 'R7' as const };
  await createPreset(src, 'Two-beat triplets', slow, { id: 'wp1', now: NOW });
  await setMeta(src, SETTINGS_KEY, JSON.stringify(slow));
  const { bytes } = await createBackupFile(src, PASS, meta(), deps);
  const snap = await openBackupFile(bytes, PASS, deps);
  assert.equal(snap.recordSchemaVersion, 8);
  assert.deepEqual([snap.counts.wiltglassSettings, snap.counts.wiltglassPresets], [1, 1]);
  const dst = await populated();
  await createPreset(dst, 'Will be replaced', DEFAULT_SETTINGS, { id: 'gone', now: NOW });
  const before = await currentDigest(dst);
  await applySnapshot(dst, snap);
  assert.notEqual(await currentDigest(dst), before, 'digest sees Wiltglass changes');
  assert.equal(await currentDigest(dst), await currentDigest(src));
  // A v3 backup restores with no presets and default settings.
  const v3 = structuredClone(snap) as unknown as Record<string, any>;
  v3.recordSchemaVersion = 3; delete v3.data.wiltglass; delete v3.counts.wiltglassSettings; delete v3.counts.wiltglassPresets;
  const old = parseSnapshot(enc(v3));
  assert.deepEqual(old.data.wiltglass, { settings: null, presets: [] });
  await applySnapshot(dst, old);
  const { exportWiltglass } = await import('../src/wiltglass/presets.ts');
  assert.deepEqual(await exportWiltglass(dst), { settings: null, presets: [] });
  // Count mismatch and malformed module are refused before anything changes.
  const bad = structuredClone(snap) as unknown as Record<string, any>;
  bad.counts.wiltglassPresets = 5;
  assert.equal(await code(() => parseSnapshot(enc(bad))), 'invalid-contents');
  const bad2 = structuredClone(snap) as unknown as Record<string, any>;
  bad2.data.wiltglass.presets[0].settings.beatsPerBar = 3; // R7 needs even beats
  assert.equal(await code(() => parseSnapshot(enc(bad2))), 'invalid-contents');
});

test('v5: Blighted Seed records round-trip without folder access; older backups clear them', async () => {
  const { addSource, commitScan, exportSeed, listItems } = await import('../src/seed/store.ts');
  const { currentDigest } = await import('../src/backupData.ts');
  const src = await populated();
  const sid = await addSource(src, 'content://x/tree/primary%3AMusic', 'Music', { id: 'srcA', now: NOW });
  await commitScan(src, sid, [{ id: 'doc1', name: 'song.mp3', mime: 'audio/mpeg', size: 10 }], true, { newId: () => 'itemA', now: NOW });
  const { bytes } = await createBackupFile(src, PASS, meta(), deps);
  const snap = await openBackupFile(bytes, PASS, deps);
  assert.equal(snap.recordSchemaVersion, 8);
  assert.deepEqual([snap.counts.seedSources, snap.counts.seedItems], [1, 1]);
  assert.equal(JSON.stringify(snap).includes('content://'), false);
  const dst = await populated();
  await applySnapshot(dst, snap);
  assert.equal(await currentDigest(dst), await currentDigest(src), 'records match; bindings are not records');
  assert.ok((await listItems(dst)).every(i => !i.linked));
  const v4 = structuredClone(snap) as unknown as Record<string, any>;
  v4.recordSchemaVersion = 4; delete v4.data.blightedSeed; delete v4.counts.seedSources; delete v4.counts.seedItems;
  await applySnapshot(dst, parseSnapshot(enc(v4)));
  assert.deepEqual(await exportSeed(dst), { sources: [], items: [] });
  const bad = structuredClone(snap) as unknown as Record<string, any>;
  bad.data.blightedSeed.items[0].source_id = 'ghost';
  assert.equal(await code(() => parseSnapshot(enc(bad))), 'invalid-contents');
});

test('v6: playlists round-trip; removing an entry drops it from playlists; v5 backups clear playlists', async () => {
  const { addSource, commitScan, removeItem } = await import('../src/seed/store.ts');
  const { addToPlaylist, createPlaylist, exportPlaylists, moveInPlaylist, playlistTracks } = await import('../src/seed/playlists.ts');
  const { currentDigest } = await import('../src/backupData.ts');
  const src = await populated();
  const sid = await addSource(src, 'content://x/tree/primary%3AMusic', 'Music', { id: 'srcA', now: NOW });
  let n = 0;
  await commitScan(src, sid, [{ id: 'd1', name: 'a.mp3', mime: 'audio/mpeg', size: 1 }, { id: 'd2', name: 'b.mp3', mime: 'audio/mpeg', size: 2 }], true, { newId: () => `item${++n}`, now: NOW });
  const { completeSetup } = await import('../src/seed/collection.ts');
  await completeSetup(src, ['item1', 'item2'], NOW);
  await createPlaylist(src, 'plA', 'Warm-up', NOW);
  await addToPlaylist(src, 'plA', 'item1', NOW);
  await addToPlaylist(src, 'plA', 'item2', NOW);
  await addToPlaylist(src, 'plA', 'item1', NOW);
  await moveInPlaylist(src, 'plA', 2, 0, NOW);
  assert.deepEqual((await playlistTracks(src, 'plA')).map(t => t.item_id), ['item1', 'item1', 'item2']);
  const { bytes } = await createBackupFile(src, PASS, meta(), deps);
  const snap = await openBackupFile(bytes, PASS, deps);
  assert.equal(snap.recordSchemaVersion, 8);
  assert.deepEqual([snap.counts.seedPlaylists, snap.counts.seedPlaylistEntries], [1, 3]);
  const dst = await populated();
  await applySnapshot(dst, snap);
  assert.equal(await currentDigest(dst), await currentDigest(src));
  assert.deepEqual((await playlistTracks(dst, 'plA')).map(t => t.title), ['a.mp3', 'a.mp3', 'b.mp3']);
  // A playlist track pointing at an entry not in the backup is refused before anything changes.
  const bad = structuredClone(snap) as unknown as Record<string, any>;
  bad.data.seedPlaylists.entries[0].item_id = 'ghost';
  assert.equal(await code(() => parseSnapshot(enc(bad))), 'invalid-contents');
  const dup = structuredClone(snap) as unknown as Record<string, any>;
  dup.data.seedPlaylists.entries[1].position = dup.data.seedPlaylists.entries[0].position;
  assert.equal(await code(() => parseSnapshot(enc(dup))), 'invalid-contents');
  // Removing a library entry removes it from the playlist; the playlist stays.
  await removeItem(src, 'item1');
  assert.deepEqual((await playlistTracks(src, 'plA')).map(t => t.item_id), ['item2']);
  // A v5 backup (before playlists) restores with no playlists.
  const v5 = structuredClone(snap) as unknown as Record<string, any>;
  v5.recordSchemaVersion = 5; delete v5.data.seedPlaylists; delete v5.counts.seedPlaylists; delete v5.counts.seedPlaylistEntries;
  await applySnapshot(dst, parseSnapshot(enc(v5)));
  assert.deepEqual(await exportPlaylists(dst), { playlists: [], entries: [] });
});
