import { openDatabaseAsync } from 'expo-sqlite';
import { decodePreferences, defaults, type Preferences } from './preferences';
type DB = Awaited<ReturnType<typeof openDatabaseAsync>>;
let connection: Promise<DB> | undefined;
async function initialize(): Promise<DB> {
  const db = await openDatabaseAsync('everwilt-preview.db');
  try {
    const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    if (!row || row.user_version < 0 || row.user_version > 1) throw new Error('Unsupported database version');
    if (row.user_version === 0) {
      await db.withExclusiveTransactionAsync(async tx => {
        await tx.execAsync('CREATE TABLE IF NOT EXISTS preferences (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL); PRAGMA user_version = 1;');
      });
    }
    return db;
  } catch (e) { await db.closeAsync(); throw e; }
}
function database(): Promise<DB> {
  if (!connection) connection = initialize().catch(e => { connection = undefined; throw e; });
  return connection;
}
export async function loadPreferences(): Promise<Preferences> {
  const db = await database();
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM preferences WHERE id = ?', 1);
  return row ? decodePreferences(row.value) : defaults();
}
export async function savePreferences(p: Preferences): Promise<void> {
  const encoded = JSON.stringify(p);
  decodePreferences(encoded);
  const db = await database();
  await db.runAsync('INSERT INTO preferences (id, value) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value', 1, encoded);
}
