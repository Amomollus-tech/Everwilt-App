import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import type { SqlDatabase, SqlValue } from './db.ts';
import type { Preferences } from './preferences.ts';
import { readPreferences, writePreferences } from './preferencesStore.ts';
import { migrate } from './schema.ts';

function adapt(db: SQLiteDatabase): SqlDatabase {
  return {
    getFirst: <T>(sql: string, ...params: SqlValue[]) => db.getFirstAsync<T>(sql, ...params),
    run: async (sql, ...params) => { await db.runAsync(sql, ...params); },
    exec: sql => db.execAsync(sql),
    transaction: fn => db.withExclusiveTransactionAsync(tx => fn(adapt(tx))),
    close: () => db.closeAsync(),
  };
}

let connection: Promise<SqlDatabase> | undefined;

async function initialize(): Promise<SqlDatabase> {
  const db = adapt(await openDatabaseAsync('everwilt-preview.db'));
  try {
    await migrate(db);
    return db;
  } catch (e) {
    await db.close().catch(() => undefined);
    throw e;
  }
}

function database(): Promise<SqlDatabase> {
  if (!connection) connection = initialize().catch(e => { connection = undefined; throw e; });
  return connection;
}

export async function loadPreferences(): Promise<Preferences> {
  return readPreferences(await database());
}

export async function savePreferences(p: Preferences): Promise<void> {
  await writePreferences(await database(), p);
}
