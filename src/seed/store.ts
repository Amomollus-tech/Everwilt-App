/**
 * Blighted Seed library records (ChatGPT C11 slice 2).
 *
 * Portable (backed up): sources (a picked folder's logical identity and label)
 * and items (one per media document: filename, kind, size, optional title).
 * Device-local (never backed up): which folder URI a source is bound to, and
 * which provider document each item is. Removing a source or item never touches
 * the original files. A complete scan marks unseen items unavailable; a partial
 * or failed scan never does.
 */
import { assertWithinBudget } from '../budget.ts';
import type { SqlDatabase } from '../db.ts';

export const MAX_SOURCES = 50;
export const MAX_ITEMS = 10_000;
export const MAX_NAME_CHARS = 255;

export type SeedKind = 'audio' | 'video' | 'unknown';
export type SourceRow = { id: string; label: string; kind: 'folder'; created_at: string; updated_at: string; revision: number };
export type ItemRow = { id: string; source_id: string | null; filename: string; kind: SeedKind; mime: string | null; size_bytes: number | null; title: string | null; created_at: string; updated_at: string; revision: number };
export type SeedExport = { sources: SourceRow[]; items: ItemRow[] };
export type LibraryItem = ItemRow & { available: boolean; linked: boolean };

export type ScannedDoc = { id: string; name: string; mime: string; size: number };
export type ScanCommit = { added: number; updated: number; relinked: number; ambiguous: number; missing: number; rejected: number; complete: boolean };

export class SeedValidationError extends Error { constructor(m: string) { super(m); this.name = 'SeedValidationError'; } }
export class SeedLimitError extends Error { constructor(m: string) { super(m); this.name = 'SeedLimitError'; } }
export class SeedDataError extends Error { constructor(m: string) { super(m); this.name = 'SeedDataError'; } }

const CONTROL = /[\u0000-\u001F\u007F]/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
const ID = /^[A-Za-z0-9_-]{1,100}$/;

/** G22 #7: digits in the right places is not enough; the date must exist and round-trip. */
export function isIsoUtc(v: unknown): v is string {
  if (typeof v !== 'string' || !ISO_UTC.test(v)) return false;
  const ms = Date.parse(v);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 19) === v.slice(0, 19);
}

export function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.normalize('NFC').trim();
  if (!t || CONTROL.test(t) || LONE_SURROGATE.test(t) || [...t].length > MAX_NAME_CHARS) return null;
  return t;
}

export function kindOf(mime: string): SeedKind {
  return mime.startsWith('audio/') ? 'audio' : mime.startsWith('video/') ? 'video' : 'unknown';
}

/** Folder picked → logical source + device-local binding, in one transaction. Re-picking the same folder reuses its source. */
export async function addSource(db: SqlDatabase, treeUri: string, label: string | null, opts: { id: string; now: string }): Promise<string> {
  const name = cleanName(label) ?? 'Media folder';
  let id = opts.id;
  await db.transaction(async tx => {
    const bound = await tx.getFirst<{ source_id: string }>('SELECT source_id FROM seed_source_bindings WHERE tree_uri = ?', treeUri);
    if (bound) { id = bound.source_id; return; }
    const n = await tx.getFirst<{ n: number }>('SELECT count(*) AS n FROM seed_sources');
    if ((n?.n ?? 0) >= MAX_SOURCES) throw new SeedLimitError(`Blighted Seed holds at most ${MAX_SOURCES} folders.`);
    await tx.run("INSERT INTO seed_sources (id, label, kind, created_at, updated_at, revision) VALUES (?, ?, 'folder', ?, ?, 1)", id, name, opts.now, opts.now);
    await tx.run('INSERT INTO seed_source_bindings (source_id, tree_uri, scan_generation) VALUES (?, ?, 0)', id, treeUri);
    await assertWithinBudget(tx);
  });
  return id;
}

/** The source bound to a folder URI on this phone, if any. */
export async function sourceIdForUri(db: SqlDatabase, treeUri: string): Promise<string | null> {
  return (await db.getFirst<{ source_id: string }>('SELECT source_id FROM seed_source_bindings WHERE tree_uri = ?', treeUri))?.source_id ?? null;
}

/** Reconnect a library folder to a newly picked folder on this phone (then rescan to relink entries). */
export async function reconnectSource(db: SqlDatabase, sourceId: string, treeUri: string): Promise<void> {
  await db.transaction(async tx => {
    if (!(await tx.getFirst('SELECT id FROM seed_sources WHERE id = ?', sourceId))) throw new SeedValidationError('That folder is no longer in your library.');
    const other = await tx.getFirst<{ source_id: string }>('SELECT source_id FROM seed_source_bindings WHERE tree_uri = ?', treeUri);
    if (other && other.source_id !== sourceId) throw new SeedValidationError('That folder is already connected to another library folder.');
    await tx.run('DELETE FROM seed_item_bindings WHERE source_id = ?', sourceId);
    await tx.run('INSERT INTO seed_source_bindings (source_id, tree_uri, scan_generation) VALUES (?, ?, 0) ON CONFLICT(source_id) DO UPDATE SET tree_uri = excluded.tree_uri', sourceId, treeUri);
  });
}

/** Device-local folder URI for a source, or null if it isn't connected on this phone. */
export async function sourceUri(db: SqlDatabase, sourceId: string): Promise<string | null> {
  return (await db.getFirst<{ tree_uri: string }>('SELECT tree_uri FROM seed_source_bindings WHERE source_id = ?', sourceId))?.tree_uri ?? null;
}

/**
 * Records what a scan found. Same provider document → same item (updated in
 * place, identity kept). Only a complete scan marks unseen items unavailable.
 */
export async function commitScan(db: SqlDatabase, sourceId: string, docs: ScannedDoc[], complete: boolean, opts: { newId: () => string; now: string }): Promise<ScanCommit> {
  const r: ScanCommit = { added: 0, updated: 0, relinked: 0, ambiguous: 0, missing: 0, rejected: 0, complete };
  await db.transaction(async tx => {
    const b = await tx.getFirst<{ scan_generation: number }>('SELECT scan_generation FROM seed_source_bindings WHERE source_id = ?', sourceId);
    if (!b) throw new SeedValidationError('This folder is not connected.');
    const gen = b.scan_generation + 1;
    await tx.run('UPDATE seed_source_bindings SET scan_generation = ? WHERE source_id = ?', gen, sourceId);
    const seen = new Set<string>();
    for (const d of docs) {
      const name = cleanName(d.name);
      if (!name || typeof d.id !== 'string' || !d.id || d.id.length > 2000 || seen.has(d.id)) { r.rejected++; continue; }
      seen.add(d.id);
      const size = Number.isSafeInteger(d.size) && d.size >= 0 ? d.size : null;
      const mime = typeof d.mime === 'string' && d.mime.length <= 100 && !CONTROL.test(d.mime) ? d.mime : null;
      const existing = await tx.getFirst<{ item_id: string }>('SELECT item_id FROM seed_item_bindings WHERE source_id = ? AND document_id = ?', sourceId, d.id);
      if (existing) {
        await tx.run('UPDATE seed_item_bindings SET observed_size = ?, scan_generation = ?, available = 1 WHERE item_id = ?', size, gen, existing.item_id);
        const cur = await tx.getFirst<{ filename: string; size_bytes: number | null; mime: string | null }>('SELECT filename, size_bytes, mime FROM seed_items WHERE id = ?', existing.item_id);
        if (cur && (cur.filename !== name || cur.size_bytes !== size || cur.mime !== mime)) {
          await tx.run('UPDATE seed_items SET filename = ?, size_bytes = ?, mime = ?, kind = ?, updated_at = ?, revision = revision + 1 WHERE id = ?', name, size, mime, kindOf(mime ?? ''), opts.now, existing.item_id);
        }
        r.updated++;
      } else {
        // Relink (after a restore or disconnect): an unlinked entry of this folder with
        // exactly this name and size, and only one such entry, gets its file back with its
        // identity kept. Ambiguous matches are left alone, never guessed or duplicated.
        const candidates = await tx.getAll<{ id: string }>(
          `SELECT i.id FROM seed_items i LEFT JOIN seed_item_bindings b ON b.item_id = i.id
           WHERE i.source_id = ? AND b.item_id IS NULL AND i.filename = ? AND i.size_bytes IS ? LIMIT 2`, sourceId, name, size);
        if (candidates.length === 1) {
          await tx.run('INSERT INTO seed_item_bindings (item_id, source_id, document_id, observed_size, scan_generation, available) VALUES (?, ?, ?, ?, ?, 1)', candidates[0]!.id, sourceId, d.id, size, gen);
          r.relinked++;
          continue;
        }
        if (candidates.length > 1) { r.ambiguous++; continue; }
        const n = await tx.getFirst<{ n: number }>('SELECT count(*) AS n FROM seed_items');
        if ((n?.n ?? 0) >= MAX_ITEMS) throw new SeedLimitError(`Blighted Seed holds at most ${MAX_ITEMS} media entries.`);
        const id = opts.newId();
        await tx.run('INSERT INTO seed_items (id, source_id, filename, kind, mime, size_bytes, title, created_at, updated_at, revision) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, 1)',
          id, sourceId, name, kindOf(mime ?? ''), mime, size, opts.now, opts.now);
        await tx.run('INSERT INTO seed_item_bindings (item_id, source_id, document_id, observed_size, scan_generation, available) VALUES (?, ?, ?, ?, ?, 1)', id, sourceId, d.id, size, gen);
        r.added++;
      }
    }
    if (complete) {
      const gone = await tx.getFirst<{ n: number }>('SELECT count(*) AS n FROM seed_item_bindings WHERE source_id = ? AND scan_generation <> ? AND available = 1', sourceId, gen);
      r.missing = gone?.n ?? 0;
      await tx.run('UPDATE seed_item_bindings SET available = 0 WHERE source_id = ? AND scan_generation <> ?', sourceId, gen);
    }
    await assertWithinBudget(tx);
  });
  return r;
}

/** Library entries by folder then filename; availability is device-local. */
export async function listItems(db: SqlDatabase, sourceId?: string): Promise<LibraryItem[]> {
  const rows = await db.getAll<ItemRow & { available: number | null; bound: number | null }>(
    `SELECT i.*, b.available AS available, (b.item_id IS NOT NULL) AS bound FROM seed_items i LEFT JOIN seed_item_bindings b ON b.item_id = i.id
     ${sourceId ? 'WHERE i.source_id = ?' : ''} ORDER BY i.source_id, i.filename, i.id LIMIT ?`,
    ...(sourceId ? [sourceId, MAX_ITEMS + 1] : [MAX_ITEMS + 1]));
  return rows.map(({ available, bound, ...r }) => ({ ...r, available: available === 1, linked: !!bound }));
}

export async function listSources(db: SqlDatabase): Promise<(SourceRow & { connected: boolean; items: number })[]> {
  const rows = await db.getAll<SourceRow & { connected: number; items: number }>(
    `SELECT s.*, (b.source_id IS NOT NULL) AS connected, (SELECT count(*) FROM seed_items i WHERE i.source_id = s.id) AS items
     FROM seed_sources s LEFT JOIN seed_source_bindings b ON b.source_id = s.id ORDER BY s.label, s.id LIMIT ?`, MAX_SOURCES + 1);
  return rows.map(r => ({ ...r, connected: !!r.connected }));
}

/** Bumps every playlist that holds any of these entries (G22 #13), before their tracks are removed. */
async function touchPlaylistsOf(tx: SqlDatabase, itemWhere: string, arg: string, nowIso: string): Promise<void> {
  await tx.run(`UPDATE seed_playlists SET updated_at = ?, revision = revision + 1
    WHERE id IN (SELECT DISTINCT playlist_id FROM seed_playlist_entries WHERE item_id IN (${itemWhere}))`, nowIso, arg);
}

/** "Remove this entry? The original file will stay where it is." */
export async function removeItem(db: SqlDatabase, id: string, nowIso = new Date().toISOString()): Promise<void> {
  await db.transaction(async tx => {
    await tx.run('DELETE FROM seed_item_bindings WHERE item_id = ?', id);
    await touchPlaylistsOf(tx, 'SELECT ?', id, nowIso);
    await tx.run('DELETE FROM seed_playlist_entries WHERE item_id = ?', id); // gone from every playlist too
    await tx.run('DELETE FROM seed_unlocks WHERE item_id = ?', id);
    await tx.run('DELETE FROM seed_offer WHERE item_id = ?', id);
    await tx.run('DELETE FROM seed_items WHERE id = ?', id);
  });
}

/** Disconnect a folder on this phone: its entries stay, unlinked, until relinked or removed. Returns the URI to release. */
export async function disconnectSource(db: SqlDatabase, sourceId: string): Promise<string | null> {
  let uri: string | null = null;
  await db.transaction(async tx => {
    uri = (await tx.getFirst<{ tree_uri: string }>('SELECT tree_uri FROM seed_source_bindings WHERE source_id = ?', sourceId))?.tree_uri ?? null;
    await tx.run('DELETE FROM seed_item_bindings WHERE source_id = ?', sourceId);
    await tx.run('DELETE FROM seed_source_bindings WHERE source_id = ?', sourceId);
  });
  return uri;
}

/** Remove a folder and all its library entries (files untouched), in one transaction (G22 #13). Returns the URI to release, if connected. */
export async function removeSource(db: SqlDatabase, sourceId: string, nowIso = new Date().toISOString()): Promise<string | null> {
  let uri: string | null = null;
  await db.transaction(async tx => {
    uri = (await tx.getFirst<{ tree_uri: string }>('SELECT tree_uri FROM seed_source_bindings WHERE source_id = ?', sourceId))?.tree_uri ?? null;
    await tx.run('DELETE FROM seed_item_bindings WHERE source_id = ?', sourceId);
    await tx.run('DELETE FROM seed_source_bindings WHERE source_id = ?', sourceId);
    await touchPlaylistsOf(tx, 'SELECT id FROM seed_items WHERE source_id = ?', sourceId, nowIso);
    await tx.run('DELETE FROM seed_playlist_entries WHERE item_id IN (SELECT id FROM seed_items WHERE source_id = ?)', sourceId);
    await tx.run('DELETE FROM seed_unlocks WHERE item_id IN (SELECT id FROM seed_items WHERE source_id = ?)', sourceId);
    await tx.run('DELETE FROM seed_offer WHERE item_id IN (SELECT id FROM seed_items WHERE source_id = ?)', sourceId);
    await tx.run('DELETE FROM seed_items WHERE source_id = ?', sourceId);
    await tx.run('DELETE FROM seed_sources WHERE id = ?', sourceId);
  });
  return uri;
}

/** Device-local document id for playback, if the item is linked and available. */
export async function playable(db: SqlDatabase, itemId: string): Promise<{ treeUri: string; documentId: string } | null> {
  // C16: only entries in the playable collection (unlocked, not archived) can ever play.
  const r = await db.getFirst<{ tree_uri: string; document_id: string }>(
    `SELECT sb.tree_uri, ib.document_id FROM seed_item_bindings ib JOIN seed_source_bindings sb ON sb.source_id = ib.source_id
     WHERE ib.item_id = ? AND ib.available = 1
       AND EXISTS (SELECT 1 FROM seed_unlocks u WHERE u.item_id = ib.item_id AND u.archived_at IS NULL)`, itemId);
  return r ? { treeUri: r.tree_uri, documentId: r.document_id } : null;
}

// ---- backup (logical records v5) ---------------------------------------------

const SOURCE_COLS = ['id', 'label', 'kind', 'created_at', 'updated_at', 'revision'] as const;
const ITEM_COLS = ['id', 'source_id', 'filename', 'kind', 'mime', 'size_bytes', 'title', 'created_at', 'updated_at', 'revision'] as const;
export { SOURCE_COLS, ITEM_COLS };

export async function exportSeed(tx: SqlDatabase): Promise<SeedExport> {
  const sources = await tx.getAll<SourceRow>(`SELECT ${SOURCE_COLS.join(', ')} FROM seed_sources ORDER BY id LIMIT ?`, MAX_SOURCES + 1);
  const items = await tx.getAll<ItemRow>(`SELECT ${ITEM_COLS.join(', ')} FROM seed_items ORDER BY id LIMIT ?`, MAX_ITEMS + 1);
  if (sources.length > MAX_SOURCES || items.length > MAX_ITEMS) throw new SeedDataError('Too many Blighted Seed records');
  return { sources, items };
}

function exactKeys(o: Record<string, unknown>, cols: readonly string[], what: string): void {
  const k = Object.keys(o);
  if (k.length !== cols.length || !cols.every(c => c in o)) throw new SeedDataError(`${what} has unexpected fields`);
}
function stamps(o: Record<string, unknown>, what: string): void {
  for (const c of ['created_at', 'updated_at']) if (!isIsoUtc(o[c])) throw new SeedDataError(`Invalid ${what} timestamp`);
  if (Date.parse(o.updated_at as string) < Date.parse(o.created_at as string)) throw new SeedDataError(`${what} updated before created`);
  if (!Number.isInteger(o.revision) || (o.revision as number) < 1 || (o.revision as number) > 1_000_000) throw new SeedDataError(`Invalid ${what} revision`);
}
const optText = (v: unknown) => v === null || cleanName(v) === v;

/** Strict: exact keys, canonical values, valid references, no coercion. */
export function validateSeedExport(raw: unknown): SeedExport {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SeedDataError('Missing Blighted Seed data');
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).length !== 2 || !Array.isArray(o.sources) || !Array.isArray(o.items)) throw new SeedDataError('Unexpected Blighted Seed fields');
  if (o.sources.length > MAX_SOURCES || o.items.length > MAX_ITEMS) throw new SeedDataError('Too many Blighted Seed records');
  const sourceIds = new Set<string>();
  for (const s of o.sources as Record<string, unknown>[]) {
    if (!s || typeof s !== 'object') throw new SeedDataError('Invalid source');
    exactKeys(s, SOURCE_COLS, 'Source');
    if (typeof s.id !== 'string' || !ID.test(s.id) || sourceIds.has(s.id)) throw new SeedDataError('Duplicate or invalid source id');
    if (cleanName(s.label) !== s.label || s.kind !== 'folder') throw new SeedDataError('Invalid source');
    stamps(s, 'source');
    sourceIds.add(s.id);
  }
  const itemIds = new Set<string>();
  for (const i of o.items as Record<string, unknown>[]) {
    if (!i || typeof i !== 'object') throw new SeedDataError('Invalid entry');
    exactKeys(i, ITEM_COLS, 'Entry');
    if (typeof i.id !== 'string' || !ID.test(i.id) || itemIds.has(i.id)) throw new SeedDataError('Duplicate or invalid entry id');
    if (i.source_id !== null && (typeof i.source_id !== 'string' || !sourceIds.has(i.source_id))) throw new SeedDataError('Entry refers to a missing folder');
    if (cleanName(i.filename) !== i.filename) throw new SeedDataError('Invalid entry filename');
    if (!['audio', 'video', 'unknown'].includes(i.kind as string)) throw new SeedDataError('Invalid entry kind');
    if (i.mime !== null && (typeof i.mime !== 'string' || i.mime.length > 100 || CONTROL.test(i.mime))) throw new SeedDataError('Invalid entry type');
    if (i.size_bytes !== null && !(Number.isSafeInteger(i.size_bytes) && (i.size_bytes as number) >= 0)) throw new SeedDataError('Invalid entry size');
    if (!optText(i.title)) throw new SeedDataError('Invalid entry title');
    stamps(i, 'entry');
    itemIds.add(i.id);
  }
  return { sources: o.sources as SourceRow[], items: o.items as ItemRow[] };
}

/** Replace inside the restore transaction. Bindings are dropped: entries come back unlinked until folders are picked again. */
export async function replaceSeed(tx: SqlDatabase, s: SeedExport): Promise<void> {
  await tx.run('DELETE FROM seed_item_bindings');
  await tx.run('DELETE FROM seed_source_bindings');
  await tx.run('DELETE FROM seed_playlist_entries'); // G22 #9: never leave tracks pointing at removed entries
  await tx.run('DELETE FROM seed_unlocks');
  await tx.run('DELETE FROM seed_offer');
  await tx.run('DELETE FROM seed_items');
  await tx.run('DELETE FROM seed_sources');
  for (const r of s.sources) await tx.run(`INSERT INTO seed_sources (${SOURCE_COLS.join(', ')}) VALUES (${SOURCE_COLS.map(() => '?').join(', ')})`, ...SOURCE_COLS.map(c => r[c]));
  for (const r of s.items) await tx.run(`INSERT INTO seed_items (${ITEM_COLS.join(', ')}) VALUES (${ITEM_COLS.map(() => '?').join(', ')})`, ...ITEM_COLS.map(c => r[c]));
}
