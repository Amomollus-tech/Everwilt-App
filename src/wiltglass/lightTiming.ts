// Fine adjustment of the opals against the sound (owner feedback, 2026-12-23). Phones and headphones
// differ in delay the app cannot fully measure, so the owner can nudge the lights by ear and eye.
// Device-only (app_meta), not part of presets or backups.
import type { SqlDatabase } from '../db.ts';
import { getMeta, setMeta } from '../appMeta.ts';

const KEY = 'wiltglass_light_offset';
export const LIGHT_STEP_MS = 10;
export const LIGHT_MAX_MS = 200;

/** Positive: lights earlier. Clamped to ±200 ms in tens; anything unreadable is 0. */
export function cleanLightOffset(v: unknown): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return 0;
  return Math.min(LIGHT_MAX_MS, Math.max(-LIGHT_MAX_MS, Math.round(n / LIGHT_STEP_MS) * LIGHT_STEP_MS)) || 0;
}
export const loadLightOffset = async (db: SqlDatabase) => cleanLightOffset(await getMeta(db, KEY));
export const saveLightOffset = (db: SqlDatabase, ms: number) => setMeta(db, KEY, String(cleanLightOffset(ms)));
