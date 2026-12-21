/**
 * Blighted Seed playlists (owner, 2026-12-21). Portable records: a playlist and its
 * ordered entries, each pointing at a library entry. Removing a library entry
 * removes it from every playlist; nothing here ever touches the media files.
 * Positions are order keys, unique within a playlist; moves renumber 0..n-1.
 */
import { assertWithinBudget } from '../budget.ts';
import type { SqlDatabase } from '../db.ts';
import { cleanName, isIsoUtc, SeedDataError, SeedLimitError, SeedValidationError } from './store.ts';
import { IN_COLLECTION } from './collection.ts';

export const MAX_PLAYLISTS = 200;
export const MAX_PER_PLAYLIST = 1_000;
export const MAX_PLAYLIST_ENTRIES = 20_000;
/** G22 #4: positions stay far below 2^53 so appends never overflow. */
export const MAX_POSITION = 1_000_000_000;

export type PlaylistRow = { id: string; name: string; created_at: string; updated_at: string; revision: number };
export type PlaylistEntryRow = { playlist_id: string; position: number; item_id: string };
export type PlaylistExport = { playlists: PlaylistRow[]; entries: PlaylistEntryRow[] };
export type PlaylistSummary = PlaylistRow & { count: number };
export type PlaylistTrack = { position: number; item_id: string; title: string; available: boolean };

export const PLAYLIST_COLS = ['id', 'name', 'created_at', 'updated_at', 'revision'] as const;
export const PLAYLIST_ENTRY_COLS = ['playlist_id', 'position', 'item_id'] as const;
const ID = /^[A-Za-z0-9_-]{1,100}$/;

function nameOrThrow(raw: string): string {
  const n = cleanName(raw);
  if (!n) throw new SeedValidationError('Give the playlist a name (up to 255 characters).');
  return n;
}

export async function createPlaylist(db: SqlDatabase, id: string, rawName: string, nowIso: string): Promise<string> {
  const name = nameOrThrow(rawName);
  if (!ID.test(id) || !isIsoUtc(nowIso)) throw new SeedValidationError('That playlist could not be created.');
  await db.transaction(async tx => {
    const n = (await tx.getFirst<{ n: number }>('SELECT count(*) AS n FROM seed_playlists'))?.n ?? 0;
    if (n >= MAX_PLAYLISTS) throw new SeedLimitError(`You can have up to ${MAX_PLAYLISTS} playlists.`);
    await tx.run('INSERT INTO seed_playlists (id, name, created_at, updated_at, revision) VALUES (?, ?, ?, ?, 1)', id, name, nowIso, nowIso);
    await assertWithinBudget(tx);
  });
  return id;
}

export async function renamePlaylist(db: SqlDatabase, id: string, rawName: string, nowIso: string): Promise<void> {
  const name = nameOrThrow(rawName);
  await db.transaction(async tx => {
    if (!(await tx.getFirst('SELECT 1 AS x FROM seed_playlists WHERE id = ?', id))) throw new SeedValidationError('That playlist no longer exists.');
    await tx.run('UPDATE seed_playlists SET name = ?, updated_at = ?, revision = revision + 1 WHERE id = ?', name, nowIso, id);
    await assertWithinBudget(tx);
  });
}

/** Deletes the playlist only; its library entries and files stay. */
export async function deletePlaylist(db: SqlDatabase, id: string): Promise<void> {
  await db.transaction(async tx => {
    await tx.run('DELETE FROM seed_playlist_entries WHERE playlist_id = ?', id);
    await tx.run('DELETE FROM seed_playlists WHERE id = ?', id);
  });
}

async function touch(tx: SqlDatabase, id: string, nowIso: string): Promise<void> {
  await tx.run('UPDATE seed_playlists SET updated_at = ?, revision = revision + 1 WHERE id = ?', nowIso, id);
}

/** Appends a library entry (the same entry may appear more than once). */
export async function addToPlaylist(db: SqlDatabase, playlistId: string, itemId: string, nowIso: string): Promise<void> {
  await db.transaction(async tx => {
    if (!(await tx.getFirst('SELECT 1 AS x FROM seed_playlists WHERE id = ?', playlistId))) throw new SeedValidationError('That playlist no longer exists.');
    if (!(await tx.getFirst('SELECT 1 AS x FROM seed_items WHERE id = ?', itemId))) throw new SeedValidationError('That entry is no longer in the library.');
    // C16-F: only entries in the playable collection can be added.
    if (!(await tx.getFirst(`SELECT 1 AS x WHERE ${IN_COLLECTION('?')}`, itemId))) throw new SeedValidationError('Only entries in your collection can be added to a playlist.');
    const r = await tx.getFirst<{ n: number; top: number | null }>('SELECT count(*) AS n, max(position) AS top FROM seed_playlist_entries WHERE playlist_id = ?', playlistId);
    if ((r?.n ?? 0) >= MAX_PER_PLAYLIST) throw new SeedLimitError(`A playlist can hold up to ${MAX_PER_PLAYLIST} tracks.`);
    const total = (await tx.getFirst<{ n: number }>('SELECT count(*) AS n FROM seed_playlist_entries'))?.n ?? 0;
    if (total >= MAX_PLAYLIST_ENTRIES) throw new SeedLimitError('Your playlists are full. Remove some tracks first.');
    let top = r?.top ?? -1;
    if (top >= MAX_POSITION) { await renumber(tx, playlistId); top = (r?.n ?? 0) - 1; }
    await tx.run('INSERT INTO seed_playlist_entries (playlist_id, position, item_id) VALUES (?, ?, ?)', playlistId, top + 1, itemId);
    await touch(tx, playlistId, nowIso);
    await assertWithinBudget(tx);
  });
}

export async function removeFromPlaylist(db: SqlDatabase, playlistId: string, position: number, nowIso: string): Promise<void> {
  await db.transaction(async tx => {
    await tx.run('DELETE FROM seed_playlist_entries WHERE playlist_id = ? AND position = ?', playlistId, position);
    await touch(tx, playlistId, nowIso);
    await assertWithinBudget(tx); // the timestamp can grow
  });
}

/** Moves the track at index `from` to index `to` (0-based in play order) and renumbers 0..n-1. */
export async function moveInPlaylist(db: SqlDatabase, playlistId: string, from: number, to: number, nowIso: string): Promise<void> {
  await db.transaction(async tx => {
    // `from`/`to` index the visible tracks (C16-F). Hidden tracks keep their slots; visible ones are reordered among theirs.
    const rows = await tx.getAll<{ item_id: string; visible: number }>(
      `SELECT e.item_id, ${IN_COLLECTION('e.item_id')} AS visible FROM seed_playlist_entries e WHERE e.playlist_id = ? ORDER BY e.position`, playlistId);
    const visible = rows.filter(r => r.visible).map(r => r.item_id);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= visible.length || to >= visible.length) throw new SeedValidationError('That track is no longer there.');
    const [moved] = visible.splice(from, 1);
    visible.splice(to, 0, moved!);
    let k = 0;
    const order = rows.map(r => (r.visible ? visible[k++]! : r.item_id));
    await tx.run('DELETE FROM seed_playlist_entries WHERE playlist_id = ?', playlistId);
    for (let i = 0; i < order.length; i++) await tx.run('INSERT INTO seed_playlist_entries (playlist_id, position, item_id) VALUES (?, ?, ?)', playlistId, i, order[i]);
    await touch(tx, playlistId, nowIso);
    await assertWithinBudget(tx); // G22 #10
  });
}

async function renumber(tx: SqlDatabase, playlistId: string): Promise<void> {
  const rows = await tx.getAll<{ item_id: string }>('SELECT item_id FROM seed_playlist_entries WHERE playlist_id = ? ORDER BY position', playlistId);
  await tx.run('DELETE FROM seed_playlist_entries WHERE playlist_id = ?', playlistId);
  for (let i = 0; i < rows.length; i++) await tx.run('INSERT INTO seed_playlist_entries (playlist_id, position, item_id) VALUES (?, ?, ?)', playlistId, i, rows[i]!.item_id);
}

export async function listPlaylists(db: SqlDatabase): Promise<PlaylistSummary[]> {
  return db.getAll<PlaylistSummary>(
    `SELECT p.id, p.name, p.created_at, p.updated_at, p.revision, (SELECT count(*) FROM seed_playlist_entries e WHERE e.playlist_id = p.id AND ${IN_COLLECTION('e.item_id')}) AS count
     FROM seed_playlists p ORDER BY p.name COLLATE NOCASE, p.id`);
}

/**
 * Tracks in play order, with whether each can play on this phone right now. C16-F: tracks whose entry
 * is locked or archived keep their place but are hidden here and skipped in playback; restoring an
 * archived entry brings it back. `position` is the stored key, so edits still address the right row.
 */
export async function playlistTracks(db: SqlDatabase, playlistId: string): Promise<PlaylistTrack[]> {
  const rows = await db.getAll<{ position: number; item_id: string; title: string; available: number | null }>(
    `SELECT e.position, e.item_id, coalesce(i.title, i.filename) AS title, ib.available
     FROM seed_playlist_entries e JOIN seed_items i ON i.id = e.item_id
     LEFT JOIN seed_item_bindings ib ON ib.item_id = e.item_id
     WHERE e.playlist_id = ? AND ${IN_COLLECTION('e.item_id')} ORDER BY e.position`, playlistId);
  return rows.map(r => ({ position: r.position, item_id: r.item_id, title: r.title, available: r.available === 1 }));
}

// ---- backup (logical records v6) ---------------------------------------------

export async function exportPlaylists(tx: SqlDatabase): Promise<PlaylistExport> {
  const playlists = await tx.getAll<PlaylistRow>(`SELECT ${PLAYLIST_COLS.join(', ')} FROM seed_playlists ORDER BY id LIMIT ?`, MAX_PLAYLISTS + 1);
  const entries = await tx.getAll<PlaylistEntryRow>(`SELECT ${PLAYLIST_ENTRY_COLS.join(', ')} FROM seed_playlist_entries ORDER BY playlist_id, position LIMIT ?`, MAX_PLAYLIST_ENTRIES + 1);
  if (playlists.length > MAX_PLAYLISTS || entries.length > MAX_PLAYLIST_ENTRIES) throw new SeedDataError('Too many playlist records');
  return { playlists, entries };
}

function exactKeys(o: Record<string, unknown>, cols: readonly string[], what: string): void {
  const k = Object.keys(o);
  if (k.length !== cols.length || !cols.every(c => c in o)) throw new SeedDataError(`${what} has unexpected fields`);
}

/** Strict: exact keys, canonical names, unique positions, references to entries in the same backup. */
export function validatePlaylistExport(raw: unknown, itemIds: ReadonlySet<string>): PlaylistExport {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SeedDataError('Missing playlist data');
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).length !== 2 || !Array.isArray(o.playlists) || !Array.isArray(o.entries)) throw new SeedDataError('Unexpected playlist fields');
  if (o.playlists.length > MAX_PLAYLISTS || o.entries.length > MAX_PLAYLIST_ENTRIES) throw new SeedDataError('Too many playlist records');
  const ids = new Set<string>();
  for (const p of o.playlists as Record<string, unknown>[]) {
    if (!p || typeof p !== 'object') throw new SeedDataError('Invalid playlist');
    exactKeys(p, PLAYLIST_COLS, 'Playlist');
    if (typeof p.id !== 'string' || !ID.test(p.id) || ids.has(p.id)) throw new SeedDataError('Duplicate or invalid playlist id');
    if (cleanName(p.name) !== p.name) throw new SeedDataError('Invalid playlist name');
    for (const c of ['created_at', 'updated_at']) if (!isIsoUtc(p[c])) throw new SeedDataError('Invalid playlist timestamp');
    if (Date.parse(p.updated_at as string) < Date.parse(p.created_at as string)) throw new SeedDataError('Playlist updated before created');
    if (!Number.isInteger(p.revision) || (p.revision as number) < 1 || (p.revision as number) > 1_000_000) throw new SeedDataError('Invalid playlist revision');
    ids.add(p.id);
  }
  const seen = new Set<string>();
  const per = new Map<string, number>();
  for (const e of o.entries as Record<string, unknown>[]) {
    if (!e || typeof e !== 'object') throw new SeedDataError('Invalid playlist track');
    exactKeys(e, PLAYLIST_ENTRY_COLS, 'Playlist track');
    if (typeof e.playlist_id !== 'string' || !ids.has(e.playlist_id)) throw new SeedDataError('Playlist track refers to a missing playlist');
    if (typeof e.item_id !== 'string' || !itemIds.has(e.item_id)) throw new SeedDataError('Playlist track refers to a missing entry');
    if (!Number.isSafeInteger(e.position) || (e.position as number) < 0 || (e.position as number) > MAX_POSITION) throw new SeedDataError('Invalid playlist position');
    const key = `${e.playlist_id}\u0000${e.position}`;
    if (seen.has(key)) throw new SeedDataError('Duplicate playlist position');
    seen.add(key);
    const n = (per.get(e.playlist_id) ?? 0) + 1;
    if (n > MAX_PER_PLAYLIST) throw new SeedDataError('Playlist too long');
    per.set(e.playlist_id, n);
  }
  return { playlists: o.playlists as PlaylistRow[], entries: o.entries as PlaylistEntryRow[] };
}

/** Replace inside the restore transaction, after the library entries. */
export async function replacePlaylists(tx: SqlDatabase, p: PlaylistExport): Promise<void> {
  await tx.run('DELETE FROM seed_playlist_entries');
  await tx.run('DELETE FROM seed_playlists');
  for (const r of p.playlists) await tx.run(`INSERT INTO seed_playlists (${PLAYLIST_COLS.join(', ')}) VALUES (?, ?, ?, ?, ?)`, ...PLAYLIST_COLS.map(c => r[c]));
  for (const r of p.entries) await tx.run(`INSERT INTO seed_playlist_entries (${PLAYLIST_ENTRY_COLS.join(', ')}) VALUES (?, ?, ?)`, ...PLAYLIST_ENTRY_COLS.map(c => r[c]));
}

/** The playlist's tracks that can play on this phone now, in order, for the native queue. */
export async function playableQueue(db: SqlDatabase, playlistId: string): Promise<{ entries: { tree: string; doc: string; id: string }[]; skipped: number }> {
  const rows = await db.getAll<{ item_id: string; tree_uri: string | null; document_id: string | null; available: number | null }>(
    `SELECT e.item_id, sb.tree_uri, ib.document_id, ib.available
     FROM seed_playlist_entries e
     LEFT JOIN seed_item_bindings ib ON ib.item_id = e.item_id
     LEFT JOIN seed_source_bindings sb ON sb.source_id = ib.source_id
     WHERE e.playlist_id = ? AND ${IN_COLLECTION('e.item_id')} ORDER BY e.position`, playlistId);
  const entries = rows.filter(r => r.available === 1 && r.tree_uri && r.document_id).map(r => ({ tree: r.tree_uri!, doc: r.document_id!, id: r.item_id }));
  return { entries, skipped: rows.length - entries.length };
}
