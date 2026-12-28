// Owner's choices for the wheel home page. Kept on this device only (app_meta), not in backups.
import { getMeta, setMeta } from '../appMeta.ts';
import type { SqlDatabase } from '../db.ts';
import { decodeWheelPrefs, type WheelPrefs } from './wheelState.ts';

const KEY = 'wheel_prefs';
export const loadWheelPrefs = async (db: SqlDatabase): Promise<WheelPrefs> => decodeWheelPrefs(await getMeta(db, KEY));
export const saveWheelPrefs = (db: SqlDatabase, p: WheelPrefs): Promise<void> => setMeta(db, KEY, JSON.stringify(p));
