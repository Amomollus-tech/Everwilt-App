import { getMeta, setMeta } from '../appMeta.ts';
import type { SqlDatabase } from '../db.ts';
import { DEFAULT_SETTINGS, validateSettings, type InstrumentSettings } from './model.ts';

const KEY = 'wiltglass_last_settings';

/** Last configuration (encrypted DB). Unreadable values fall back to defaults without being overwritten until the next save. */
export async function loadInstrumentSettings(db: SqlDatabase): Promise<InstrumentSettings> {
  const raw = await getMeta(db, KEY);
  if (!raw) return { ...DEFAULT_SETTINGS };
  try { return validateSettings(JSON.parse(raw)); } catch { return { ...DEFAULT_SETTINGS }; }
}

export async function saveInstrumentSettings(db: SqlDatabase, s: InstrumentSettings): Promise<void> {
  await setMeta(db, KEY, JSON.stringify(validateSettings(s)));
}
