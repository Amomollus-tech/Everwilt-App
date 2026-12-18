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

let connection: Promise<{ db: SqlDatabase; status: StorageStatus }> | undefined;

async function initialize(): Promise<{ db: SqlDatabase; status: StorageStatus }> {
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

/**
 * Only for restore when the current data cannot be opened (missing key or
 * unreadable file). Moves the database files and any existing key aside under
 * timestamped names. Nothing is deleted, so the old data stays recoverable.
 * Refuses if the database actually opens.
 */
export async function setAsideUnreadableDatabase(): Promise<{ stamp: string }> {
  try {
    await database();
    throw new Error('Current data opens normally; refusing to set it aside');
  } catch (e) {
    if (!(e instanceof MissingDatabaseKeyError) && !(e instanceof EncryptedDatabaseUnreadableError)) throw e;
  }
  connection = undefined;
  const stamp = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const from = `file://${dbPath(DB_NAME + suffix)}`;
    const info = await LegacyFS.getInfoAsync(from);
    if (info.exists) await LegacyFS.moveAsync({ from, to: `file://${dbPath(`${DB_NAME}.unreadable-${stamp}${suffix}`)}` });
  }
  const oldKey = await SecureStore.getItemAsync(KEY_ID);
  if (oldKey !== null) {
    await SecureStore.setItemAsync(`${KEY_ID}.unreadable-${stamp}`, oldKey);
    if ((await SecureStore.getItemAsync(`${KEY_ID}.unreadable-${stamp}`)) !== oldKey) throw new Error('Could not preserve the old key');
    await SecureStore.deleteItemAsync(KEY_ID);
  }
  if (exists(DB_NAME)) throw new Error('Database file is still present after moving it aside');
  return { stamp };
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
