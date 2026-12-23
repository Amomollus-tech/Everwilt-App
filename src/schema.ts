import type { SqlDatabase } from './db.ts';

export type Migration = { version: number; up: (tx: SqlDatabase) => Promise<void> };

/** Append-only. Never edit or reorder a released migration; add a new one. */
export const migrations: readonly Migration[] = [
  {
    version: 1,
    up: tx => tx.exec('CREATE TABLE IF NOT EXISTS preferences (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL)'),
  },
  {
    // Device-local app facts (e.g. last successful backup). Not part of backups.
    version: 2,
    up: tx => tx.exec('CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)'),
  },
  {
    // APP06 calendar (C3). Times are stored as civil strings + zone; instants are derived.
    version: 3,
    up: tx => tx.exec(`
      CREATE TABLE IF NOT EXISTS calendar_events (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL,
        notes TEXT,
        location TEXT,
        kind TEXT NOT NULL CHECK (kind IN ('timed', 'allday')),
        start_local TEXT,
        tz TEXT,
        fold INTEGER CHECK (fold IN (0, 1)),
        duration_min INTEGER,
        start_date TEXT,
        span_days INTEGER,
        rule TEXT,
        series_id TEXT,
        original_key TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1)
      );
      CREATE INDEX IF NOT EXISTS calendar_events_series ON calendar_events (series_id);
      CREATE TABLE IF NOT EXISTS calendar_exceptions (
        series_id TEXT NOT NULL,
        original_key TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('cancelled', 'replaced')),
        replacement_id TEXT,
        PRIMARY KEY (series_id, original_key)
      );`),
  },
  {
    // Library (C5). search_key and name_key are derived (rebuildable), never exported.
    version: 4,
    up: tx => tx.exec(`
      CREATE TABLE IF NOT EXISTS library_entries (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL,
        title_key TEXT NOT NULL,
        summary TEXT,
        notes TEXT,
        source_label TEXT,
        source_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1),
        search_key TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS library_entries_updated ON library_entries (updated_at DESC, id);
      CREATE INDEX IF NOT EXISTS library_entries_title ON library_entries (title_key, id);
      CREATE TABLE IF NOT EXISTS library_tags (
        id TEXT PRIMARY KEY NOT NULL,
        label TEXT NOT NULL,
        name_key TEXT NOT NULL UNIQUE
      );
      CREATE TABLE IF NOT EXISTS library_entry_tags (
        entry_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        PRIMARY KEY (entry_id, tag_id)
      );
      CREATE INDEX IF NOT EXISTS library_entry_tags_tag ON library_entry_tags (tag_id);`),
  },
  {
    // Digital Wiltglass named presets (ChatGPT C9 step 1). Settings are canonical JSON.
    version: 5,
    up: tx => tx.exec(`
      CREATE TABLE IF NOT EXISTS wiltglass_presets (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL UNIQUE,
        settings TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1)
      );
    `),
  },
  {
    // Blighted Seed library (ChatGPT C11 §5, slice 2). seed_sources/seed_items are
    // portable records; *_bindings are device-local access (never exported).
    version: 6,
    up: tx => tx.exec(`
      CREATE TABLE IF NOT EXISTS seed_sources (
        id TEXT PRIMARY KEY NOT NULL,
        label TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('folder')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1)
      );
      CREATE TABLE IF NOT EXISTS seed_items (
        id TEXT PRIMARY KEY NOT NULL,
        source_id TEXT,
        filename TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('audio', 'video', 'unknown')),
        mime TEXT,
        size_bytes INTEGER,
        title TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1)
      );
      CREATE INDEX IF NOT EXISTS seed_items_source ON seed_items (source_id, filename, id);
      CREATE TABLE IF NOT EXISTS seed_source_bindings (
        source_id TEXT PRIMARY KEY NOT NULL,
        tree_uri TEXT NOT NULL UNIQUE,
        scan_generation INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS seed_item_bindings (
        item_id TEXT PRIMARY KEY NOT NULL,
        source_id TEXT NOT NULL,
        document_id TEXT NOT NULL,
        observed_size INTEGER,
        scan_generation INTEGER NOT NULL,
        available INTEGER NOT NULL CHECK (available IN (0, 1)),
        UNIQUE (source_id, document_id)
      );
    `),
  },
  {
    // Blighted Seed playlists (owner, 2026-12-21). Portable records; entries point at seed_items.
    version: 7,
    up: tx => tx.exec(`
      CREATE TABLE IF NOT EXISTS seed_playlists (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1)
      );
      CREATE TABLE IF NOT EXISTS seed_playlist_entries (
        playlist_id TEXT NOT NULL,
        position INTEGER NOT NULL CHECK (position >= 0),
        item_id TEXT NOT NULL,
        PRIMARY KEY (playlist_id, position)
      );
      CREATE INDEX IF NOT EXISTS seed_playlist_entries_item ON seed_playlist_entries (item_id);
    `),
  },
  {
    // Blighted Seed collection (C16 owner decisions, 2026-12-21): setup, unlocks (permanent, archivable),
    // the one outstanding discovery offer, and history. Portable records, all in backups.
    version: 8,
    up: tx => tx.exec(`
      CREATE TABLE IF NOT EXISTS seed_collection (
        id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
        setup_completed_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS seed_unlocks (
        item_id TEXT PRIMARY KEY NOT NULL,
        unlocked_at TEXT NOT NULL,
        method TEXT NOT NULL CHECK (method IN ('setup', 'discovery')),
        archived_at TEXT
      );
      CREATE TABLE IF NOT EXISTS seed_offer (
        position INTEGER PRIMARY KEY NOT NULL CHECK (position BETWEEN 0 AND 2),
        offer_id TEXT NOT NULL,
        item_id TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS seed_collection_events (
        seq INTEGER PRIMARY KEY NOT NULL CHECK (seq >= 1),
        at TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('setup', 'offer', 'unlock', 'archive', 'restore')),
        item_id TEXT,
        offer_id TEXT
      );
    `),
  },
  {
    // The private game file and the practice game's events (owner, 2026-12-23). Not in backups yet.
    version: 9,
    up: tx => tx.exec(`
      CREATE TABLE IF NOT EXISTS game_pack (
        id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
        json TEXT NOT NULL,
        loaded_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS game_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
        at TEXT NOT NULL,
        event TEXT NOT NULL
      );
    `),
  },
];

export class UnsupportedSchemaError extends Error {
  readonly found: number;
  readonly supported: number;
  constructor(found: number, supported: number) {
    super(`Database schema version ${found} is newer than this app supports (${supported})`);
    this.name = 'UnsupportedSchemaError';
    this.found = found;
    this.supported = supported;
  }
}

export async function schemaVersion(db: SqlDatabase): Promise<number> {
  const row = await db.getFirst<{ user_version: number }>('PRAGMA user_version');
  if (!row || !Number.isInteger(row.user_version) || row.user_version < 0) throw new Error('Unreadable schema version');
  return row.user_version;
}

/**
 * Brings the database up to the latest schema. Each migration and its version
 * bump commit together, so a failure leaves the previous version intact. A
 * database written by a newer app version is refused, never modified.
 */
export async function migrate(db: SqlDatabase, list: readonly Migration[] = migrations): Promise<number> {
  const latest = list.length ? list[list.length - 1].version : 0;
  list.forEach((m, i) => {
    if (m.version !== i + 1) throw new Error('Migrations must be numbered consecutively from 1');
  });
  let current = await schemaVersion(db);
  if (current > latest) throw new UnsupportedSchemaError(current, latest);
  for (const m of list.slice(current)) {
    await db.transaction(async tx => {
      await m.up(tx);
      await tx.exec(`PRAGMA user_version = ${m.version}`);
    });
    current = m.version;
  }
  return current;
}
