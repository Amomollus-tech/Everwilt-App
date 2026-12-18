import { assertWithinBudget } from './budget.ts';
import type { SqlDatabase } from './db.ts';
import { decodePreferences, defaults, encodePreferences, type Preferences } from './preferences.ts';

/** Stored layout exists but cannot be read. The stored value is left untouched. */
export class CorruptPreferencesError extends Error {
  constructor(cause: unknown) {
    super('Saved dashboard layout could not be read', { cause });
    this.name = 'CorruptPreferencesError';
  }
}

export async function readPreferences(db: SqlDatabase): Promise<Preferences> {
  const row = await db.getFirst<{ value: string }>('SELECT value FROM preferences WHERE id = ?', 1);
  if (!row) return defaults();
  try {
    return decodePreferences(row.value);
  } catch (e) {
    throw new CorruptPreferencesError(e);
  }
}

export async function writePreferences(db: SqlDatabase, p: Preferences): Promise<void> {
  const encoded = encodePreferences(p);
  // Same records budget as every other growing write (Grok G11 #1).
  await db.transaction(async tx => {
    await tx.run(
      'INSERT INTO preferences (id, value) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value',
      1,
      encoded,
    );
    await assertWithinBudget(tx);
  });
}
