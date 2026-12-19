import { seed } from './seed/seed.ts';
import { sourceIdForUri } from './seed/store.ts';
import { instrumentActive, InstrumentPlayingError } from './wiltglass/engine.ts';
import * as Crypto from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import * as LegacyFS from 'expo-file-system/legacy';
import { getMeta, META_LAST_BACKUP, setMeta } from './appMeta.ts';
import { base64ToBytes, bytesToBase64 } from './base64.ts';
import { applySnapshot, createBackupFile, currentDigest, dataDigest, openBackupFile, type Snapshot } from './backupData.ts';
import { BackupError, MAX_FILE, type DeriveKey } from './backupFormat.ts';
import { deriveArgon2id } from './kdf.ts';
import { TransactionRollbackError } from './sqlAdapter.ts';
import { getDatabase, recoverInto } from './storage.ts';
import { APP_VERSION } from './version.ts';

const SAF = LegacyFS.StorageAccessFramework;

/** Argon2id that yields to the UI thread and records how long derivation took (timing only is logged). */
function timedDerive(times: number[]): DeriveKey {
  return async (pw, salt, { m, t, p }) => {
    const start = Date.now();
    const { key, engine } = await deriveArgon2id(pw, salt, { m, t, p });
    const ms = Date.now() - start;
    times.push(ms);
    console.info(`[everwilt] argon2id engine=${engine} m=${m} t=${t} p=${p} took ${ms} ms`);
    return key;
  };
}

/**
 * Within one backup creation, the self-check decrypt uses the same passphrase,
 * salt and settings as encryption, so reuse the derived key instead of paying
 * for a second derivation. Returns copies (callers zero their key); the cache is
 * zeroed by dispose().
 */
function reuseWithinCreation(inner: DeriveKey): { derive: DeriveKey; dispose: () => void } {
  const cache = new Map<string, Uint8Array>();
  return {
    derive: async (pw, salt, params) => {
      const id = `${Array.from(salt).join(',')}|${params.m}|${params.t}|${params.p}`;
      let cached = cache.get(id);
      if (!cached) {
        const fresh = await inner(pw, salt, params);
        cached = fresh.slice();
        fresh.fill(0); // only the cache copy survives; callers get their own copies
        cache.set(id, cached);
      }
      return cached.slice();
    },
    dispose: () => { for (const k of cache.values()) k.fill(0); cache.clear(); },
  };
}

const random = (n: number) => Crypto.getRandomBytes(n);

function fileName(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `everwilt-backup-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.everwiltbackup`;
}

export async function lastBackupAt(): Promise<string | null> {
  return getMeta(await getDatabase(), META_LAST_BACKUP);
}

export type CreatedBackup = { bytes: Uint8Array; snapshot: Snapshot; kdfMs: number; name: string };

export async function createBackup(passphrase: string): Promise<CreatedBackup> {
  const db = await getDatabase();
  const times: number[] = [];
  const now = new Date();
  const reuse = reuseWithinCreation(timedDerive(times));
  try {
    const { bytes, snapshot } = await createBackupFile(
      db,
      passphrase,
      { appVersion: APP_VERSION, exportId: Crypto.randomUUID(), exportedAt: now.toISOString() },
      { random, derive: reuse.derive },
    );
    return { bytes, snapshot, kdfMs: times[0] ?? 0, name: fileName(now) };
  } finally {
    reuse.dispose();
  }
}

/** 'saved-unrecorded': the file is written and verified, but the "last backup" time could not be stored. */
export type SaveResult = 'saved' | 'saved-unrecorded' | 'cancelled' | 'unverified' | 'failed';

/** Android document interface; read back and compare before claiming success. */
export async function saveBackup(created: CreatedBackup): Promise<SaveResult> {
  const perm = await SAF.requestDirectoryPermissionsAsync(SAF.getUriForDirectoryInRoot('Documents'));
  if (!perm.granted) return 'cancelled';
  const encoded = bytesToBase64(created.bytes);
  let uri: string;
  try {
    uri = await SAF.createFileAsync(perm.directoryUri, created.name, 'application/octet-stream');
    await LegacyFS.writeAsStringAsync(uri, encoded, { encoding: LegacyFS.EncodingType.Base64 });
  } catch {
    return 'failed';
  }
  try {
    const back = await LegacyFS.readAsStringAsync(uri, { encoding: LegacyFS.EncodingType.Base64 });
    if (back.replace(/[\r\n]/g, '') !== encoded) return 'unverified';
  } catch {
    return 'unverified';
  }
  try {
    await setMeta(await getDatabase(), META_LAST_BACKUP, new Date().toISOString());
  } catch {
    return 'saved-unrecorded';
  }
  return 'saved';
}

export class UnknownSizeError extends Error {
  constructor() { super('The size of this file could not be checked'); this.name = 'UnknownSizeError'; }
}

/**
 * Returns null when the user cancels. Reads the file in place (no copy into app
 * storage) and only after its size is known to be within the backup limit.
 */
export async function pickBackupFile(): Promise<Uint8Array | null> {
  const r = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: false, multiple: false });
  if (r.canceled || !r.assets?.length) return null;
  const a = r.assets[0];
  let size = typeof a.size === 'number' ? a.size : null;
  if (size === null) {
    const info = await LegacyFS.getInfoAsync(a.uri).catch(() => null);
    if (info && info.exists && 'size' in info && typeof info.size === 'number') size = info.size;
  }
  if (size === null) throw new UnknownSizeError();
  if (size > MAX_FILE) throw new BackupError('too-large', 'File too large');
  const encoded = await LegacyFS.readAsStringAsync(a.uri, { encoding: LegacyFS.EncodingType.Base64 });
  if (encoded.length > Math.ceil(MAX_FILE / 3) * 4 + 4) throw new BackupError('too-large', 'File too large');
  return base64ToBytes(encoded);
}

export async function openBackup(bytes: Uint8Array, passphrase: string): Promise<Snapshot> {
  return openBackupFile(bytes, passphrase, { derive: timedDerive([]) });
}

export type RestoreOutcome = 'restored' | 'failed-unchanged' | 'uncertain';

/**
 * Normal restore into the open database. "Unchanged" is reported only when a
 * digest of ALL records matches the one taken before; a failed rollback is uncertain.
 */
/**
 * After a verified restore, folder access no library folder is bound to any more is
 * released (Grok G18 #4): restored entries come back unlinked and are reconnected by
 * picking the folder again. Best effort: a failure here never changes the outcome.
 */
async function releaseOrphanedSeedGrants(): Promise<void> {
  if (!seed) return;
  try {
    const db = await getDatabase();
    for (const f of seed.folders()) {
      if (!(await sourceIdForUri(db, f.uri))) { try { seed.release(f.uri); } catch { /* already gone */ } }
    }
  } catch { /* nothing to reconcile */ }
}

export async function restoreSnapshot(snapshot: Snapshot): Promise<RestoreOutcome> {
  if (instrumentActive()) throw new InstrumentPlayingError();
  const db = await getDatabase();
  const before = await currentDigest(db);
  try {
    await applySnapshot(db, snapshot);
  } catch (e) {
    if (e instanceof TransactionRollbackError) return 'uncertain';
    try { return (await currentDigest(db)) === before ? 'failed-unchanged' : 'uncertain'; } catch { return 'uncertain'; }
  }
  if (!(await verifyRestored(snapshot))) return 'uncertain';
  await releaseOrphanedSeedGrants();
  return 'restored';
}

/** Recovery restore when current data cannot be opened: set old data aside, then restore into a fresh DB. */
export async function restoreIntoFreshDatabase(snapshot: Snapshot): Promise<RestoreOutcome> {
  if (instrumentActive()) throw new InstrumentPlayingError();
  try {
    const ok = await recoverInto(async db => {
      try { await applySnapshot(db, snapshot); } catch { return false; }
      return verifyRestored(snapshot);
    });
    if (ok) await releaseOrphanedSeedGrants();
    return ok ? 'restored' : 'uncertain';
  } catch {
    return 'uncertain';
  }
}

async function verifyRestored(snapshot: Snapshot): Promise<boolean> {
  try { return (await currentDigest(await getDatabase())) === dataDigest(snapshot.data); } catch { return false; }
}
