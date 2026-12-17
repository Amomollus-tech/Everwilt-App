import type { SqlDatabase } from './db.ts';
import { BackupError, decryptBackup, encryptBackup, type DeriveKey, type KdfPolicy } from './backupFormat.ts';
import { decodePreferences } from './preferences.ts';
import { schemaVersion } from './schema.ts';

/** Version of the logical record layout inside a backup (independent of SQLite schema). */
export const RECORD_SCHEMA_VERSION = 1;

export type Snapshot = {
  kind: 'everwilt-logical-backup';
  recordSchemaVersion: number;
  dbSchemaVersion: number;
  appVersion: string;
  exportId: string;
  exportedAt: string;
  data: { preferences: string | null };
  counts: { preferences: number };
};

export type BackupMeta = { appVersion: string; exportId: string; exportedAt: string };

/** Reads everything inside one transaction so the snapshot is consistent (B22). */
export async function buildSnapshot(db: SqlDatabase, meta: BackupMeta): Promise<Snapshot> {
  let snap: Snapshot | undefined;
  await db.transaction(async tx => {
    const dbSchemaVersion = await schemaVersion(tx);
    const row = await tx.getFirst<{ value: string }>('SELECT value FROM preferences WHERE id = 1');
    snap = {
      kind: 'everwilt-logical-backup',
      recordSchemaVersion: RECORD_SCHEMA_VERSION,
      dbSchemaVersion,
      ...meta,
      data: { preferences: row?.value ?? null },
      counts: { preferences: row ? 1 : 0 },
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
  return {
    kind: 'everwilt-logical-backup',
    recordSchemaVersion: s.recordSchemaVersion,
    dbSchemaVersion: s.dbSchemaVersion,
    appVersion: s.appVersion as string,
    exportId: s.exportId as string,
    exportedAt: s.exportedAt as string,
    data: { preferences: prefs },
    counts: { preferences: prefs === null ? 0 : 1 },
  };
}

/** Replaces current data with the snapshot in one transaction; all or nothing (B10). */
export async function applySnapshot(db: SqlDatabase, snap: Snapshot): Promise<void> {
  await db.transaction(async tx => {
    await tx.run('DELETE FROM preferences');
    if (snap.data.preferences !== null) await tx.run('INSERT INTO preferences (id, value) VALUES (1, ?)', snap.data.preferences);
    const check = await tx.getFirst<{ n: number }>('SELECT count(*) AS n FROM preferences');
    if (check?.n !== snap.counts.preferences) throw new Error('Restore verification failed');
  });
}

export type CryptoDeps = { random: (n: number) => Uint8Array; derive?: DeriveKey; policy?: KdfPolicy; kdf?: { m: number; t: number; p: number } };

export async function createBackupFile(db: SqlDatabase, passphrase: string, meta: BackupMeta, deps: CryptoDeps): Promise<{ bytes: Uint8Array; snapshot: Snapshot }> {
  const snapshot = await buildSnapshot(db, meta);
  const bytes = await encryptBackup(new TextEncoder().encode(JSON.stringify(snapshot)), passphrase, deps);
  // Prove the file we are about to hand over actually opens (export validation).
  const roundTrip = parseSnapshot(await decryptBackup(bytes, passphrase, deps));
  if (roundTrip.exportId !== snapshot.exportId) throw new Error('Backup verification failed');
  return { bytes, snapshot };
}

/** Decrypts and validates without changing anything; the caller confirms, then applySnapshot. */
export async function openBackupFile(file: Uint8Array, passphrase: string, deps: Pick<CryptoDeps, 'derive' | 'policy'> = {}): Promise<Snapshot> {
  return parseSnapshot(await decryptBackup(file, passphrase, deps));
}
