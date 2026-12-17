import type { SqlDatabase } from './db.ts';

export const META_LAST_BACKUP = 'last_successful_backup_at';

export async function getMeta(db: SqlDatabase, key: string): Promise<string | null> {
  return (await db.getFirst<{ value: string }>('SELECT value FROM app_meta WHERE key = ?', key))?.value ?? null;
}

export async function setMeta(db: SqlDatabase, key: string, value: string): Promise<void> {
  await db.run('INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}
