import { assertWithinBudget } from './budget.ts';
import type { SqlDatabase } from './db.ts';
import { sha256 } from '@noble/hashes/sha2';
import { BackupError, decryptBackup, encryptBackup, MAX_FILE, MAX_HEADER, type DeriveKey, type KdfPolicy } from './backupFormat.ts';
import { exportCalendar, fromRow, MAX_EVENTS, type CalendarExceptionRow, type CalendarRow } from './calendar/store.ts';
import { exportLibrary, LibraryDataError, replaceLibrary, validateLibraryExport, type LibraryExport } from './library/store.ts';
import { decodePreferences } from './preferences.ts';
import { schemaVersion } from './schema.ts';
import { exportSeed, ITEM_COLS as SEED_ITEM_COLS, replaceSeed, SeedDataError, SOURCE_COLS as SEED_SOURCE_COLS, validateSeedExport, type SeedExport } from './seed/store.ts';
import { EVENT_COLS, exportCollection, OFFER_COLS, replaceCollection, UNLOCK_COLS, validateCollectionExport, type CollectionExport } from './seed/collection.ts';
import { exportPlaylists, PLAYLIST_COLS, PLAYLIST_ENTRY_COLS, replacePlaylists, validatePlaylistExport, type PlaylistExport } from './seed/playlists.ts';
import { exportWiltglass, replaceWiltglass, validateWiltglassExport, WiltglassDataError, type WiltglassExport } from './wiltglass/presets.ts';
import { legacyAccent } from './wiltglass/model.ts';

/** Version of the logical record layout inside a backup (independent of SQLite schema). */
/** 1: preferences only. 2: + calendar. 3: + library (entries, tags, links). 4: + wiltglass (settings, presets). 5: + blightedSeed (sources, items; never media or folder access). 6: + seedPlaylists. 7: + seedCollection (setup, unlocks, archive, offer, history). 8: Wiltglass settings gain accentTone and accentLevel (C16-H). */
export const RECORD_SCHEMA_VERSION = 8;
const EMPTY_COLLECTION: CollectionExport = { setupCompletedAt: null, unlocks: [], offer: [], events: [] };

export type Snapshot = {
  kind: 'everwilt-logical-backup';
  recordSchemaVersion: number;
  dbSchemaVersion: number;
  appVersion: string;
  exportId: string;
  exportedAt: string;
  data: { preferences: string | null; calendar: { events: CalendarRow[]; exceptions: CalendarExceptionRow[] }; library: LibraryExport; wiltglass: WiltglassExport; blightedSeed: SeedExport; seedPlaylists: PlaylistExport; seedCollection: CollectionExport };
  counts: { preferences: number; calendarEvents: number; calendarExceptions: number; libraryEntries: number; libraryTags: number; libraryLinks: number; wiltglassSettings: number; wiltglassPresets: number; seedSources: number; seedItems: number; seedPlaylists: number; seedPlaylistEntries: number; seedUnlocks: number; seedOffer: number; seedCollectionEvents: number };
};

export type BackupMeta = { appVersion: string; exportId: string; exportedAt: string };

/** Reads everything inside one transaction so the snapshot is consistent (B22). */
export async function buildSnapshot(db: SqlDatabase, meta: BackupMeta): Promise<Snapshot> {
  let snap: Snapshot | undefined;
  await db.transaction(async tx => {
    const dbSchemaVersion = await schemaVersion(tx);
    const row = await tx.getFirst<{ value: string }>('SELECT value FROM preferences WHERE id = 1');
    const calendar = await exportCalendar(tx);
    const library = await exportLibrary(tx);
    const wiltglass = await exportWiltglass(tx);
    const blightedSeed = await exportSeed(tx);
    const seedPlaylists = await exportPlaylists(tx);
    const seedCollection = await exportCollection(tx);
    snap = {
      kind: 'everwilt-logical-backup',
      recordSchemaVersion: RECORD_SCHEMA_VERSION,
      dbSchemaVersion,
      ...meta,
      data: { preferences: row?.value ?? null, calendar, library, wiltglass, blightedSeed, seedPlaylists, seedCollection },
      counts: {
        preferences: row ? 1 : 0, calendarEvents: calendar.events.length, calendarExceptions: calendar.exceptions.length,
        libraryEntries: library.entries.length, libraryTags: library.tags.length, libraryLinks: library.links.length,
        wiltglassSettings: wiltglass.settings ? 1 : 0, wiltglassPresets: wiltglass.presets.length,
        seedSources: blightedSeed.sources.length, seedItems: blightedSeed.items.length,
        seedPlaylists: seedPlaylists.playlists.length, seedPlaylistEntries: seedPlaylists.entries.length,
        seedUnlocks: seedCollection.unlocks.length, seedOffer: seedCollection.offer.length, seedCollectionEvents: seedCollection.events.length,
      },
    };
  });
  if (!snap) throw new Error('Snapshot was not produced');
  return snap;
}

function invalid(msg: string): never {
  throw new BackupError('invalid-contents', msg);
}

/** Strict validation; never mutates anything. */
export function parseSnapshot(bytes: Uint8Array): Snapshot {
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { invalid('Backup contents are unreadable'); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid('Backup contents are unreadable');
  const s = raw as Record<string, unknown>;
  if (s.kind !== 'everwilt-logical-backup') invalid('Not an Everwilt backup');
  if (typeof s.recordSchemaVersion !== 'number' || !Number.isInteger(s.recordSchemaVersion) || s.recordSchemaVersion < 1) invalid('Missing record version');
  if (s.recordSchemaVersion > RECORD_SCHEMA_VERSION) throw new BackupError('newer-records', 'This backup was made by a newer version of Everwilt');
  for (const k of ['appVersion', 'exportId', 'exportedAt'] as const) if (typeof s[k] !== 'string' || (s[k] as string).length > 200) invalid(`Missing ${k}`);
  if (Number.isNaN(Date.parse(s.exportedAt as string))) invalid('Invalid export time');
  if (typeof s.dbSchemaVersion !== 'number' || !Number.isInteger(s.dbSchemaVersion) || s.dbSchemaVersion < 0) invalid('Invalid schema version');
  const data = s.data as Record<string, unknown> | undefined;
  const counts = s.counts as Record<string, unknown> | undefined;
  if (!data || typeof data !== 'object' || !counts || typeof counts !== 'object') invalid('Missing data');
  const prefs = data.preferences;
  if (prefs !== null && typeof prefs !== 'string') invalid('Invalid preferences');
  if (counts.preferences !== (prefs === null ? 0 : 1)) invalid('Record count does not match');
  if (typeof prefs === 'string') {
    try { decodePreferences(prefs); } catch { invalid('Saved layout in the backup is invalid'); }
  }
  const calendar = s.recordSchemaVersion >= 2 ? parseCalendar(data.calendar, counts) : { events: [], exceptions: [] };
  let library: LibraryExport = { entries: [], tags: [], links: [] };
  if (s.recordSchemaVersion >= 3) {
    try { library = validateLibraryExport(data.library); } catch (e) { if (e instanceof LibraryDataError) invalid('Library records in the backup are invalid'); throw e; }
    if (counts.libraryEntries !== library.entries.length || counts.libraryTags !== library.tags.length || counts.libraryLinks !== library.links.length) invalid('Library record count does not match');
  }
  // Before v4 there was no Wiltglass module: restoring resets settings and clears presets (C9 §7).
  let wiltglass: WiltglassExport = { settings: null, presets: [] };
  if (s.recordSchemaVersion >= 4) {
    try { wiltglass = validateWiltglassExport(data.wiltglass, s.recordSchemaVersion); } catch (e) { if (e instanceof WiltglassDataError) invalid('Wiltglass settings or presets in the backup are invalid'); throw e; }
    if (counts.wiltglassSettings !== (wiltglass.settings ? 1 : 0) || counts.wiltglassPresets !== wiltglass.presets.length) invalid('Wiltglass record count does not match');
  }
  // Before v5 there was no Blighted Seed module: restoring clears its records (C11 §6).
  let blightedSeed: SeedExport = { sources: [], items: [] };
  if (s.recordSchemaVersion >= 5) {
    try { blightedSeed = validateSeedExport(data.blightedSeed); } catch (e) { if (e instanceof SeedDataError) invalid('Blighted Seed records in the backup are invalid'); throw e; }
    if (counts.seedSources !== blightedSeed.sources.length || counts.seedItems !== blightedSeed.items.length) invalid('Blighted Seed record count does not match');
  }
  let seedPlaylists: PlaylistExport = { playlists: [], entries: [] };
  if (s.recordSchemaVersion >= 6) {
    try { seedPlaylists = validatePlaylistExport(data.seedPlaylists, new Set(blightedSeed.items.map(i => i.id))); } catch (e) { if (e instanceof SeedDataError) invalid('Playlists in the backup are invalid'); throw e; }
    if (counts.seedPlaylists !== seedPlaylists.playlists.length || counts.seedPlaylistEntries !== seedPlaylists.entries.length) invalid('Playlist record count does not match');
  }
  let seedCollection: CollectionExport = EMPTY_COLLECTION;
  if (s.recordSchemaVersion >= 7) {
    try { seedCollection = validateCollectionExport(data.seedCollection, new Set(blightedSeed.items.map(i => i.id))); } catch (e) { if (e instanceof SeedDataError) invalid('Blighted Seed collection records in the backup are invalid'); throw e; }
    if (counts.seedUnlocks !== seedCollection.unlocks.length || counts.seedOffer !== seedCollection.offer.length || counts.seedCollectionEvents !== seedCollection.events.length) invalid('Collection record count does not match');
  }
  return {
    kind: 'everwilt-logical-backup',
    recordSchemaVersion: s.recordSchemaVersion,
    dbSchemaVersion: s.dbSchemaVersion,
    appVersion: s.appVersion as string,
    exportId: s.exportId as string,
    exportedAt: s.exportedAt as string,
    data: { preferences: prefs, calendar, library, wiltglass, blightedSeed, seedPlaylists, seedCollection },
    counts: {
      preferences: prefs === null ? 0 : 1, calendarEvents: calendar.events.length, calendarExceptions: calendar.exceptions.length,
      libraryEntries: library.entries.length, libraryTags: library.tags.length, libraryLinks: library.links.length,
      wiltglassSettings: wiltglass.settings ? 1 : 0, wiltglassPresets: wiltglass.presets.length,
      seedSources: blightedSeed.sources.length, seedItems: blightedSeed.items.length,
      seedPlaylists: seedPlaylists.playlists.length, seedPlaylistEntries: seedPlaylists.entries.length,
      seedUnlocks: seedCollection.unlocks.length, seedOffer: seedCollection.offer.length, seedCollectionEvents: seedCollection.events.length,
    },
  };
}

const EVENT_COLUMNS = ['id', 'title', 'notes', 'location', 'kind', 'start_local', 'tz', 'fold', 'duration_min', 'start_date', 'span_days', 'rule', 'series_id', 'original_key', 'created_at', 'updated_at', 'revision'] as const;

/** Validates every calendar row and every reference; no silent repair. */
function parseCalendar(raw: unknown, counts: Record<string, unknown>): { events: CalendarRow[]; exceptions: CalendarExceptionRow[] } {
  if (!raw || typeof raw !== 'object') invalid('Missing calendar');
  const c = raw as Record<string, unknown>;
  if (!Array.isArray(c.events) || !Array.isArray(c.exceptions)) invalid('Missing calendar');
  if (c.events.length > MAX_EVENTS || c.exceptions.length > MAX_EVENTS) invalid('Too many calendar records');
  if (counts.calendarEvents !== c.events.length || counts.calendarExceptions !== c.exceptions.length) invalid('Calendar record count does not match');
  const events: CalendarRow[] = [];
  const ids = new Set<string>();
  for (const e of c.events as unknown[]) {
    if (!e || typeof e !== 'object') invalid('Invalid calendar event');
    const o = e as Record<string, unknown>;
    const keys = Object.keys(o);
    if (keys.length !== EVENT_COLUMNS.length || !EVENT_COLUMNS.every(k => k in o)) invalid('Calendar event has unexpected fields');
    // Finding 9: canonical id / timestamp / revision shape, matching the write contract.
    if (typeof o.id !== 'string' || !o.id || o.id.length > 100 || /[\u0000-\u001F\s]/.test(o.id) || ids.has(o.id)) invalid('Duplicate or invalid event id');
    if (typeof o.created_at !== 'string' || typeof o.updated_at !== 'string' || !o.created_at || !o.updated_at
        || Number.isNaN(Date.parse(o.created_at)) || Number.isNaN(Date.parse(o.updated_at))) invalid('Invalid event timestamps');
    if (!Number.isInteger(o.revision) || (o.revision as number) < 1 || (o.revision as number) > 1_000_000) invalid('Invalid event revision');
    // Fold is only meaningful for timed events; all-day must not carry one.
    if (o.kind === 'timed') {
      if (o.fold !== 0 && o.fold !== 1) invalid('Invalid fold for timed event');
    } else if (o.kind === 'allday') {
      if (o.fold !== null) invalid('All-day event must not have a fold');
    }
    try { fromRow(o as unknown as CalendarRow); } catch { invalid('A calendar event in the backup is invalid'); }
    ids.add(o.id);
    events.push(o as unknown as CalendarRow);
  }
  for (const e of events) {
    if ((e.series_id === null) !== (e.original_key === null)) invalid('Inconsistent moved occurrence');
    if (e.series_id !== null && (!ids.has(e.series_id) || e.rule !== null)) invalid('Moved occurrence refers to a missing series');
  }
  const exceptions: CalendarExceptionRow[] = [];
  const exKeys = new Set<string>();
  for (const x of c.exceptions as unknown[]) {
    if (!x || typeof x !== 'object') invalid('Invalid calendar exception');
    const o = x as Record<string, unknown>;
    if (Object.keys(o).length !== 4 || typeof o.series_id !== 'string' || typeof o.original_key !== 'string') invalid('Invalid calendar exception');
    if (!ids.has(o.series_id)) invalid('Calendar exception refers to a missing series');
    if (o.kind === 'cancelled') { if (o.replacement_id !== null) invalid('Invalid cancellation'); }
    else if (o.kind === 'replaced') {
      const rep = events.find(e => e.id === o.replacement_id);
      if (!rep || rep.series_id !== o.series_id || rep.original_key !== o.original_key) invalid('Moved occurrence does not match its exception');
    } else invalid('Unknown calendar exception');
    const k = `${o.series_id}\u0000${o.original_key}`;
    if (exKeys.has(k)) invalid('Duplicate calendar exception');
    exKeys.add(k);
    exceptions.push({ series_id: o.series_id, original_key: o.original_key, kind: o.kind as string, replacement_id: (o.replacement_id ?? null) as string | null });
  }
  return { events, exceptions };
}

/** Replaces current data with the snapshot in one transaction; all or nothing (B10). */
export async function applySnapshot(db: SqlDatabase, snap: Snapshot): Promise<void> {
  await db.transaction(async tx => {
    await tx.run('DELETE FROM preferences');
    if (snap.data.preferences !== null) await tx.run('INSERT INTO preferences (id, value) VALUES (1, ?)', snap.data.preferences);
    await tx.run('DELETE FROM calendar_exceptions');
    await tx.run('DELETE FROM calendar_events');
    for (const e of snap.data.calendar.events) {
      await tx.run(`INSERT INTO calendar_events (${EVENT_COLUMNS.join(', ')}) VALUES (${EVENT_COLUMNS.map(() => '?').join(', ')})`, ...EVENT_COLUMNS.map(k => e[k]));
    }
    for (const x of snap.data.calendar.exceptions) {
      await tx.run('INSERT INTO calendar_exceptions (series_id, original_key, kind, replacement_id) VALUES (?, ?, ?, ?)', x.series_id, x.original_key, x.kind, x.replacement_id);
    }
    await replaceLibrary(tx, snap.data.library);
    await replaceWiltglass(tx, snap.data.wiltglass);
    await replaceSeed(tx, snap.data.blightedSeed ?? { sources: [], items: [] });
    await replacePlaylists(tx, snap.data.seedPlaylists ?? { playlists: [], entries: [] });
    await replaceCollection(tx, snap.data.seedCollection ?? EMPTY_COLLECTION);
    await assertWithinBudget(tx); // same ceiling as live writes, so restored data can be backed up again
    const check = await tx.getFirst<{ p: number; e: number; x: number; le: number; lt: number; ll: number; wp: number; ss: number; si: number; sp: number; spe: number; su: number; so: number; sce: number }>(
      'SELECT (SELECT count(*) FROM preferences) AS p, (SELECT count(*) FROM calendar_events) AS e, (SELECT count(*) FROM calendar_exceptions) AS x, (SELECT count(*) FROM library_entries) AS le, (SELECT count(*) FROM library_tags) AS lt, (SELECT count(*) FROM library_entry_tags) AS ll, (SELECT count(*) FROM wiltglass_presets) AS wp, (SELECT count(*) FROM seed_sources) AS ss, (SELECT count(*) FROM seed_items) AS si, (SELECT count(*) FROM seed_playlists) AS sp, (SELECT count(*) FROM seed_playlist_entries) AS spe, (SELECT count(*) FROM seed_unlocks) AS su, (SELECT count(*) FROM seed_offer) AS so, (SELECT count(*) FROM seed_collection_events) AS sce');
    const c = snap.counts;
    if (check?.p !== c.preferences || check.e !== c.calendarEvents || check.x !== c.calendarExceptions || check.le !== c.libraryEntries || check.lt !== c.libraryTags || check.ll !== c.libraryLinks || check.wp !== c.wiltglassPresets || check.ss !== (c.seedSources ?? 0) || check.si !== (c.seedItems ?? 0) || check.sp !== (c.seedPlaylists ?? 0) || check.spe !== (c.seedPlaylistEntries ?? 0) || check.su !== (c.seedUnlocks ?? 0) || check.so !== (c.seedOffer ?? 0) || check.sce !== (c.seedCollectionEvents ?? 0)) throw new Error('Restore verification failed');
    // Exact equality of every authoritative record, not just counts.
    if (canonicalData(await readCurrentData(tx)) !== canonicalData(snap.data)) throw new Error('Restore verification failed: records differ');
  });
}

const EXCEPTION_COLUMNS = ['series_id', 'original_key', 'kind', 'replacement_id'] as const;
const ENTRY_COLUMNS = ['id', 'title', 'summary', 'notes', 'source_label', 'source_url', 'created_at', 'updated_at', 'revision'] as const;

function pick<T extends readonly string[]>(row: Record<string, unknown>, cols: T): unknown[] {
  return cols.map(c => row[c] ?? null);
}
function sortBy<T>(rows: T[], key: (r: T) => string): T[] {
  return [...rows].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

/** Deterministic serialization of all authoritative data (no metadata, no derived keys). */
export function canonicalData(d: Snapshot['data']): string {
  const r = (x: unknown) => x as Record<string, unknown>;
  return JSON.stringify({
    preferences: d.preferences,
    calendarEvents: sortBy(d.calendar.events, e => e.id).map(e => pick(r(e), EVENT_COLUMNS)),
    calendarExceptions: sortBy(d.calendar.exceptions, x => `${x.series_id}\u0000${x.original_key}`).map(x => pick(r(x), EXCEPTION_COLUMNS)),
    libraryEntries: sortBy(d.library.entries, e => e.id).map(e => pick(r(e), ENTRY_COLUMNS)),
    libraryTags: sortBy(d.library.tags, t => t.id).map(t => [t.id, t.label]),
    libraryLinks: sortBy(d.library.links, l => `${l.entry_id}\u0000${l.tag_id}`).map(l => [l.entry_id, l.tag_id]),
    // Missing (pre-v4) and empty Wiltglass data compare equal: both mean defaults and no presets.
    wiltglassSettings: d.wiltglass?.settings ? canonicalSettingsTuple(d.wiltglass.settings) : null,
    wiltglassPresets: sortBy(d.wiltglass?.presets ?? [], p => p.id).map(p => [p.id, p.name, canonicalSettingsTuple(p.settings), p.created_at, p.updated_at, p.revision]),
    // Missing (pre-v5) and empty Blighted Seed data compare equal. Device-local bindings are not records.
    seedSources: sortBy(d.blightedSeed?.sources ?? [], x => x.id).map(x => pick(r(x), SEED_SOURCE_COLS)),
    seedItems: sortBy(d.blightedSeed?.items ?? [], x => x.id).map(x => pick(r(x), SEED_ITEM_COLS)),
    // Missing (pre-v6) and empty playlists compare equal.
    seedPlaylists: sortBy(d.seedPlaylists?.playlists ?? [], x => x.id).map(x => pick(r(x), PLAYLIST_COLS)),
    // Missing (pre-v7) and empty collection compare equal.
    seedCollectionSetup: d.seedCollection?.setupCompletedAt ?? null,
    seedUnlocks: sortBy(d.seedCollection?.unlocks ?? [], x => x.item_id).map(x => pick(r(x), UNLOCK_COLS)),
    seedOffer: sortBy(d.seedCollection?.offer ?? [], x => String(x.position)).map(x => pick(r(x), OFFER_COLS)),
    seedCollectionEvents: sortBy(d.seedCollection?.events ?? [], x => String(x.seq).padStart(12, '0')).map(x => pick(r(x), EVENT_COLS)),
    seedPlaylistEntries: sortBy(d.seedPlaylists?.entries ?? [], x => `${x.playlist_id}\u0000${String(x.position).padStart(16, '0')}`).map(x => pick(r(x), PLAYLIST_ENTRY_COLS)),
  });
}

/**
 * Settings whose accent is what pre-C16-H settings implied (accent sound = beat sound, full
 * intensity) keep the earlier six-value tuple, so a v7 backup's digest still verifies after its
 * settings gain the accent fields. Any other accent appends both values.
 */
function canonicalSettingsTuple(s: WiltglassExport['presets'][number]['settings']): unknown[] {
  const base: unknown[] = [s.bpm, s.beatsPerBar, s.rhythm, s.tone, s.volume, s.traceOrientation];
  return legacyAccent(s) ? base : [...base, s.accentTone, s.accentLevel];
}

export function dataDigest(d: Snapshot['data']): string {
  return Array.from(sha256(new TextEncoder().encode(canonicalData(d))), b => b.toString(16).padStart(2, '0')).join('');
}

/** Everything currently stored, read inside the caller's transaction. */
export async function readCurrentData(tx: SqlDatabase): Promise<Snapshot['data']> {
  const row = await tx.getFirst<{ value: string }>('SELECT value FROM preferences WHERE id = 1');
  return { preferences: row?.value ?? null, calendar: await exportCalendar(tx), library: await exportLibrary(tx), wiltglass: await exportWiltglass(tx), blightedSeed: await exportSeed(tx), seedPlaylists: await exportPlaylists(tx), seedCollection: await exportCollection(tx) };
}

/** Consistent digest of current data (one read transaction). */
export async function currentDigest(db: SqlDatabase): Promise<string> {
  let d: Snapshot['data'] | undefined;
  await db.transaction(async tx => { d = await readCurrentData(tx); });
  return dataDigest(d!);
}

/** Largest plaintext snapshot that still fits the encrypted container (64 MiB) with header and tag. */
export const MAX_SNAPSHOT_BYTES = MAX_FILE - MAX_HEADER - 12 - 16;

export type CryptoDeps = { random: (n: number) => Uint8Array; derive?: DeriveKey; policy?: KdfPolicy; kdf?: { m: number; t: number; p: number } };

export async function createBackupFile(db: SqlDatabase, passphrase: string, meta: BackupMeta, deps: CryptoDeps): Promise<{ bytes: Uint8Array; snapshot: Snapshot }> {
  const snapshot = await buildSnapshot(db, meta);
  const plaintext = new TextEncoder().encode(JSON.stringify(snapshot));
  if (plaintext.length > MAX_SNAPSHOT_BYTES) throw new BackupError('too-large', 'Your data is larger than one backup file can hold');
  const bytes = await encryptBackup(plaintext, passphrase, deps);
  // Prove the file we are about to hand over actually opens (export validation).
  const roundTrip = parseSnapshot(await decryptBackup(bytes, passphrase, deps));
  if (roundTrip.exportId !== snapshot.exportId) throw new Error('Backup verification failed');
  return { bytes, snapshot };
}

/** Decrypts and validates without changing anything; the caller confirms, then applySnapshot. */
export async function openBackupFile(file: Uint8Array, passphrase: string, deps: Pick<CryptoDeps, 'derive' | 'policy'> = {}): Promise<Snapshot> {
  return parseSnapshot(await decryptBackup(file, passphrase, deps));
}
