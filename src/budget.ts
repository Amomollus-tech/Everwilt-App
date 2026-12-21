/**
 * Cross-module records budget (review R5 #8, C5 16 MiB logical aggregate).
 *
 * Every write that can grow the records checks, inside its own transaction,
 * that everything a backup would carry still fits. The measure is a
 * conservative upper bound on the backup's JSON size, computed in SQLite
 * without loading rows: twice the UTF-8 bytes of every exported text value
 * (JSON escaping at most doubles text, since stores reject control characters
 * other than tab/newline/CR) plus a fixed allowance per row for keys, numbers
 * and punctuation. Restore applies the same check, so a backup that restores
 * can always be backed up again.
 */
import type { SqlDatabase } from './db.ts';

export const RECORDS_BUDGET_BYTES = 16 * 1024 * 1024;
/** Hard cap on calendar rows of each kind (events incl. moved occurrences; exceptions). */
export const MAX_CALENDAR_ROWS = 20_000;

/** Per-row allowance for JSON keys, numbers, quotes and separators (measured max is well under these). */
const ROW = { event: 512, exception: 256, entry: 512, tag: 192, link: 128, preferences: 256, preset: 256, seedSource: 192, seedItem: 256, playlist: 192, playlistEntry: 128, unlock: 160, offer: 160, collectionEvent: 160 } as const;

const b = (col: string) => `coalesce(length(CAST(${col} AS BLOB)), 0)`;

// Static SQL only: table and column names are fixed here, values never interpolated.
const PARTS: Record<string, string> = {
  calendar_events: `(SELECT coalesce(sum(${['id', 'title', 'notes', 'location', 'kind', 'start_local', 'tz', 'start_date', 'rule', 'series_id', 'original_key', 'created_at', 'updated_at'].map(b).join(' + ')}), 0) * 2 + count(*) * ${ROW.event} FROM calendar_events)`,
  calendar_exceptions: `(SELECT coalesce(sum(${['series_id', 'original_key', 'kind', 'replacement_id'].map(b).join(' + ')}), 0) * 2 + count(*) * ${ROW.exception} FROM calendar_exceptions)`,
  library_entries: `(SELECT coalesce(sum(${['id', 'title', 'summary', 'notes', 'source_label', 'source_url', 'created_at', 'updated_at'].map(b).join(' + ')}), 0) * 2 + count(*) * ${ROW.entry} FROM library_entries)`,
  library_tags: `(SELECT coalesce(sum(${['id', 'label'].map(b).join(' + ')}), 0) * 2 + count(*) * ${ROW.tag} FROM library_tags)`,
  library_entry_tags: `(SELECT coalesce(sum(${['entry_id', 'tag_id'].map(b).join(' + ')}), 0) * 2 + count(*) * ${ROW.link} FROM library_entry_tags)`,
  preferences: `(SELECT coalesce(sum(${b('value')}), 0) * 2 + count(*) * ${ROW.preferences} FROM preferences)`,
  wiltglass_presets: `(SELECT coalesce(sum(${['id', 'name', 'settings', 'created_at', 'updated_at'].map(b).join(' + ')}), 0) * 2 + count(*) * ${ROW.preset} FROM wiltglass_presets)`,
  seed_sources: `(SELECT coalesce(sum(${['id', 'label', 'kind', 'created_at', 'updated_at'].map(b).join(' + ')}), 0) * 2 + count(*) * ${ROW.seedSource} FROM seed_sources)`,
  seed_items: `(SELECT coalesce(sum(${['id', 'source_id', 'filename', 'kind', 'mime', 'title', 'created_at', 'updated_at'].map(b).join(' + ')}), 0) * 2 + count(*) * ${ROW.seedItem} FROM seed_items)`,
  seed_playlists: `(SELECT coalesce(sum(${['id', 'name', 'created_at', 'updated_at'].map(b).join(' + ')}), 0) * 2 + count(*) * ${ROW.playlist} FROM seed_playlists)`,
  seed_playlist_entries: `(SELECT coalesce(sum(${['playlist_id', 'item_id'].map(b).join(' + ')}), 0) * 2 + count(*) * ${ROW.playlistEntry} FROM seed_playlist_entries)`,
  seed_collection: `(SELECT coalesce(sum(${b('setup_completed_at')}), 0) * 2 + count(*) * ${ROW.unlock} FROM seed_collection)`,
  seed_unlocks: `(SELECT coalesce(sum(${['item_id', 'unlocked_at', 'method', 'archived_at'].map(b).join(' + ')}), 0) * 2 + count(*) * ${ROW.unlock} FROM seed_unlocks)`,
  seed_offer: `(SELECT coalesce(sum(${['offer_id', 'item_id', 'created_at'].map(b).join(' + ')}), 0) * 2 + count(*) * ${ROW.offer} FROM seed_offer)`,
  seed_collection_events: `(SELECT coalesce(sum(${['at', 'kind', 'item_id', 'offer_id'].map(b).join(' + ')}), 0) * 2 + count(*) * ${ROW.collectionEvent} FROM seed_collection_events)`,
  // Only the app_meta row that backups carry (last-used instrument settings).
  app_meta: `(SELECT coalesce(sum(${b('value')}), 0) * 2 + count(*) * ${ROW.preferences} FROM app_meta WHERE key = 'wiltglass_last_settings')`,
};

export class RecordsBudgetError extends Error {
  readonly bytes: number;
  constructor(bytes: number) {
    super('Your records have reached the size one backup can hold. Shorten or remove some entries or events before adding more.');
    this.name = 'RecordsBudgetError';
    this.bytes = bytes;
  }
}

/** Counts only tables that exist, so a write during or before a migration still works. */
export async function recordsBytes(tx: SqlDatabase): Promise<number> {
  const present = await tx.getAll<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'");
  const parts = present.map(r => PARTS[r.name]).filter((x): x is string => !!x);
  if (!parts.length) return 0;
  return (await tx.getFirst<{ bytes: number }>(`SELECT ${parts.join(' + ')} AS bytes`))?.bytes ?? 0;
}

/** Call inside the write's transaction, after the write: throwing rolls it back. */
export async function assertWithinBudget(tx: SqlDatabase): Promise<void> {
  const bytes = await recordsBytes(tx);
  if (bytes > RECORDS_BUDGET_BYTES) throw new RecordsBudgetError(bytes);
}
