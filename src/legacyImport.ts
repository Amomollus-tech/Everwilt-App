import type { SqlDatabase } from './db.ts';
import { UnsupportedSchemaError } from './schema.ts';

export type LegacyImportResult = 'imported' | 'already-present' | 'nothing-to-import';

/** Highest plaintext (pre-encryption) schema version this build can read. */
export const LEGACY_SCHEMA_MAX = 1;

/**
 * Copies data from the pre-encryption plaintext database into the current
 * (encrypted, already migrated) database. Never overwrites a value already
 * present in the destination, never modifies the legacy file, and is safe to
 * repeat after an interruption. The caller deletes the legacy file only after
 * this resolves.
 *
 * @param attachKeyClause SQLCipher needs " KEY ''" to attach a plaintext file;
 *   plain SQLite (tests) uses "".
 */
export async function importLegacyPreferences(db: SqlDatabase, legacyPath: string, attachKeyClause: string): Promise<LegacyImportResult> {
  if (attachKeyClause !== '' && attachKeyClause !== " KEY ''") throw new Error('Unexpected attach clause');
  await db.run(`ATTACH DATABASE ? AS legacy${attachKeyClause}`, legacyPath);
  try {
    const v = await db.getFirst<{ user_version: number }>('PRAGMA legacy.user_version');
    const version = v?.user_version ?? 0;
    if (version > LEGACY_SCHEMA_MAX) throw new UnsupportedSchemaError(version, LEGACY_SCHEMA_MAX);
    const table = await db.getFirst<{ name: string }>("SELECT name FROM legacy.sqlite_master WHERE type = 'table' AND name = 'preferences'");
    if (!table) return 'nothing-to-import';
    const row = await db.getFirst<{ value: string }>('SELECT value FROM legacy.preferences WHERE id = 1');
    if (!row) return 'nothing-to-import';
    const existing = await db.getFirst<{ value: string }>('SELECT value FROM main.preferences WHERE id = 1');
    if (existing) return 'already-present';
    // Copied verbatim: an unreadable legacy value stays recoverable/visible to the
    // user (CorruptPreferencesError) instead of being silently dropped.
    await db.run('INSERT OR IGNORE INTO main.preferences (id, value) VALUES (1, ?)', row.value);
    const check = await db.getFirst<{ value: string }>('SELECT value FROM main.preferences WHERE id = 1');
    if (check?.value !== row.value) throw new Error('Legacy import verification failed');
    return 'imported';
  } finally {
    await db.exec('DETACH DATABASE legacy');
  }
}
