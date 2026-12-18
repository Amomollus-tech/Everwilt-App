import { assertWithinBudget } from '../budget.ts';
import { getMeta, setMeta } from '../appMeta.ts';
import type { SqlDatabase } from '../db.ts';
import { decodeSavedSettings, DEFAULT_SETTINGS, validateSettings, type InstrumentSettings } from './model.ts';

const KEY = 'wiltglass_last_settings';

/** Last configuration (encrypted DB). Earlier rhythm names are carried over; unreadable values fall back to defaults without being overwritten until the next save. */
export async function loadInstrumentSettings(db: SqlDatabase): Promise<InstrumentSettings> {
  const raw = await getMeta(db, KEY);
  if (!raw) return { ...DEFAULT_SETTINGS };
  try { return decodeSavedSettings(JSON.parse(raw)); } catch { return { ...DEFAULT_SETTINGS }; }
}

/** Budget-checked like every other write that backups carry (Grok G13 #2). */
export async function saveInstrumentSettings(db: SqlDatabase, s: InstrumentSettings): Promise<void> {
  const json = JSON.stringify(validateSettings(s));
  await db.transaction(async tx => {
    await setMeta(tx, KEY, json);
    await assertWithinBudget(tx);
  });
}
