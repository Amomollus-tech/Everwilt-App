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
