import * as Crypto from 'expo-crypto';
import { File } from 'expo-file-system';
import * as LegacyFS from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import { defaultDatabaseDirectory, deleteDatabaseAsync, openDatabaseAsync } from 'expo-sqlite';
import type { SqlDatabase } from './db.ts';
import { importLegacyPreferences, type LegacyImportResult } from './legacyImport.ts';
import type { Preferences } from './preferences.ts';
import { readPreferences, writePreferences } from './preferencesStore.ts';
import { migrate } from './schema.ts';
import { serialAdapter } from './sqlAdapter.ts';
import {
  finishRecovery,
  pendingRecovery,
  RecoveryInProgressError,
  recoveryId,
  setAsidePartial,
  setAsideUnreadable,
  type KeyStore,
  type RecoveryFiles,
} from './recovery.ts';
import {
  EncryptedDatabaseUnreadableError,
  EncryptionUnavailableError,
  isNotADatabaseError,
  isValidKeyHex,
  MissingDatabaseKeyError,
  toHex,
} from './storageErrors.ts';

const DB_NAME = 'everwilt.db';
/** Plaintext database written by builds before APP05. */
const LEGACY_DB_NAME = 'everwilt-preview.db';
/** Android Keystore-protected (via SecureStore). Never logged, exported or backed up. */
const KEY_ID = 'everwilt.db.key.v1';

export type StorageStatus = { cipherVersion: string; verifiedUnreadableWithoutKey: true; legacy: LegacyImportResult | 'none' };

function dbPath(name: string): string {
  const dir = defaultDatabaseDirectory.replace(/^file:\/\//, '').replace(/\/$/, '');
  return `${dir}/${name}`;
}

function exists(name: string): boolean {
  return new File(`file://${dbPath(name)}`).exists;
}

async function databaseKey(): Promise<string> {
  const stored = await SecureStore.getItemAsync(KEY_ID);
  if (stored !== null) {
    if (!isValidKeyHex(stored)) throw new EncryptedDatabaseUnreadableError(new Error('Stored key is malformed'));
    return stored;
  }
  // Never mint a new key for data that already exists: that would make it unreadable forever.
  if (exists(DB_NAME)) throw new MissingDatabaseKeyError();
  const fresh = toHex(await Crypto.getRandomBytesAsync(32));
  await SecureStore.setItemAsync(KEY_ID, fresh);
  if ((await SecureStore.getItemAsync(KEY_ID)) !== fresh) throw new Error('Could not store the database key');
  return fresh;
}

/**
 * Proves encryption at rest on this device: a second connection without the key
 * must fail to read the schema. If it can read it, refuse to continue.
 */
async function assertUnreadableWithoutKey(): Promise<void> {
  const probe = await openDatabaseAsync(DB_NAME, { useNewConnection: true });
  let outcome: unknown = 'readable';
  try {
    await probe.getFirstAsync('SELECT count(*) AS n FROM sqlite_master');
  } catch (e) {
    outcome = e;
  } finally {
    await probe.closeAsync().catch(() => undefined);
  }
  // Only SQLITE_NOTADB ("file is not a database") proves the file is ciphertext.
  // Any other failure (lock, path, I/O) proves nothing, so fail closed (Grok G3).
  if (!isNotADatabaseError(outcome)) throw new EncryptionUnavailableError();
}

const MARKER = 'everwilt.recovery.json';
const MARKER_TMP = 'everwilt.recovery.json.tmp';
const uri = (name: string) => `file://${dbPath(name)}`;
const fileExists = async (name: string) => (await LegacyFS.getInfoAsync(uri(name))).exists;

/**
 * Marker writes go to a temp file first; the old marker is removed only once the
 * new one is fully written, then the temp is renamed into place. So at any
 * instant either the marker or a complete temp holds the latest durable state.
 */
const recoveryFiles: RecoveryFiles = {
  exists: fileExists,
  move: (from, to) => LegacyFS.moveAsync({ from: uri(from), to: uri(to) }),
  async readMarker() {
    if (await fileExists(MARKER)) return LegacyFS.readAsStringAsync(uri(MARKER));
    if (!(await fileExists(MARKER_TMP))) return null;
    const tmp = await LegacyFS.readAsStringAsync(uri(MARKER_TMP));
    try { JSON.parse(tmp); return tmp; } catch {
      // No marker and a torn temp can only be an interrupted *first* write: nothing moved yet.
      await LegacyFS.deleteAsync(uri(MARKER_TMP), { idempotent: true });
      return null;
    }
  },
  async writeMarker(json) {
    await LegacyFS.writeAsStringAsync(uri(MARKER_TMP), json);
    if ((await LegacyFS.readAsStringAsync(uri(MARKER_TMP))) !== json) throw new Error('Could not write the recovery marker');
    await LegacyFS.deleteAsync(uri(MARKER), { idempotent: true });
    await LegacyFS.moveAsync({ from: uri(MARKER_TMP), to: uri(MARKER) });
  },
  async deleteMarker() {
    await LegacyFS.deleteAsync(uri(MARKER_TMP), { idempotent: true });
    await LegacyFS.deleteAsync(uri(MARKER), { idempotent: true });
  },
};

const keyStore: KeyStore = {
  get: id => SecureStore.getItemAsync(id),
  set: (id, v) => SecureStore.setItemAsync(id, v),
  delete: id => SecureStore.deleteItemAsync(id),
};

let connection: Promise<{ db: SqlDatabase; status: StorageStatus }> | undefined;
/** True only while recovery restore is writing into the fresh database. */
let recoveryOpen = false;

async function initialize(): Promise<{ db: SqlDatabase; status: StorageStatus }> {
  // An interrupted restore must be finished first; never open or create data around it.
  if (!recoveryOpen) {
    const pending = await pendingRecovery(recoveryFiles);
    // A restore that verified but crashed before clearing its marker is complete.
    if (pending?.phase === 'verified') await finishRecovery(recoveryFiles);
    else if (pending) throw new RecoveryInProgressError();
  }
  const key = await databaseKey();
  const native = await openDatabaseAsync(DB_NAME);
  const db = serialAdapter(native);
  try {
    await db.exec(`PRAGMA key = "x'${key}'"`); // key is validated hex; never interpolate anything else
    const cipher = await db.getFirst<{ cipher_version: string }>('PRAGMA cipher_version');
    if (!cipher?.cipher_version) throw new EncryptionUnavailableError();
    try {
      await db.getFirst('SELECT count(*) AS n FROM sqlite_master');
    } catch (e) {
      throw new EncryptedDatabaseUnreadableError(e);
    }
    await migrate(db);
    await assertUnreadableWithoutKey();
    let legacy: StorageStatus['legacy'] = 'none';
    if (exists(LEGACY_DB_NAME)) {
      legacy = await importLegacyPreferences(db, dbPath(LEGACY_DB_NAME), " KEY ''");
      // Plaintext retired only after the copy was verified (or found nothing to copy).
      await deleteDatabaseAsync(LEGACY_DB_NAME);
    }
    return { db, status: { cipherVersion: cipher.cipher_version, verifiedUnreadableWithoutKey: true, legacy } };
  } catch (e) {
    await db.close().catch(() => undefined);
    throw e;
  }
}

function database() {
  if (!connection) connection = initialize().catch(e => { connection = undefined; throw e; });
  return connection;
}

/** The open, keyed, migrated database. */
export async function getDatabase(): Promise<SqlDatabase> {
  return (await database()).db;
}

async function closeConnection(): Promise<void> {
  const c = connection;
  connection = undefined;
  if (c) await c.then(x => x.db.close(), () => undefined).catch(() => undefined);
}

/**
 * Recovery restore when the current data cannot be opened (missing key or
 * unreadable file). Crash-safe and resumable (see recovery.ts): old files and
 * keys are moved aside, never deleted. `write` fills the fresh database and
 * returns whether the result verified; only then is the recovery marked done.
 * Refuses if the current data actually opens.
 */
let recoveryChain: Promise<unknown> = Promise.resolve();

/** One recovery at a time in this process (Grok G11 #2); a second launch is already safe via the marker. */
export function recoverInto(write: (db: SqlDatabase) => Promise<boolean>): Promise<boolean> {
  const run = recoveryChain.then(() => recoverIntoOnce(write), () => recoverIntoOnce(write));
  recoveryChain = run.catch(() => undefined);
  return run;
}

async function recoverIntoOnce(write: (db: SqlDatabase) => Promise<boolean>): Promise<boolean> {
  if (!(await pendingRecovery(recoveryFiles))) {
    try {
      await database();
      throw new Error('Current data opens normally; refusing to set it aside');
    } catch (e) {
      if (!(e instanceof MissingDatabaseKeyError) && !(e instanceof EncryptedDatabaseUnreadableError)) throw e;
    }
  }
  await closeConnection();
  const rand = toHex(await Crypto.getRandomBytesAsync(4));
  await setAsideUnreadable(recoveryFiles, keyStore, KEY_ID, () => recoveryId(new Date(), rand));
  // A fresh database left by an earlier interrupted attempt is moved aside too.
  await setAsidePartial(recoveryFiles, keyStore, KEY_ID);
  recoveryOpen = true;
  let ok = false;
  try {
    ok = await write(await getDatabase());
  } finally {
    recoveryOpen = false;
  }
  if (ok) await finishRecovery(recoveryFiles);
  else await closeConnection(); // marker stays; the next attempt sets this partial data aside
  return ok;
}

export async function storageStatus(): Promise<StorageStatus> {
  return (await database()).status;
}

export async function loadPreferences(): Promise<Preferences> {
  return readPreferences((await database()).db);
}

export async function savePreferences(p: Preferences): Promise<void> {
  await writePreferences((await database()).db, p);
}
