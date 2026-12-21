// Owner choice (2026-12-21): practice with Wiltglass and Blighted Seed music together.
// When on, the Wiltglass click mixes over the music instead of taking the audio
// (it holds no audio focus and pauses for calls by itself). Music volume is the
// other half of the balance. Device-only (app_meta), not part of backups.
import type { SqlDatabase } from './db.ts';
import { getMeta, setMeta } from './appMeta.ts';

export type Practice = { on: boolean; musicVolume: number };
export const DEFAULT_PRACTICE: Practice = { on: false, musicVolume: 1 };
const KEY = 'practice_mode';

export function decodePractice(v: string | null): Practice {
  if (!v) return DEFAULT_PRACTICE;
  try {
    const o = JSON.parse(v) as Record<string, unknown>;
    const mv = o.musicVolume;
    return {
      on: o.on === true,
      musicVolume: typeof mv === 'number' && mv >= 0 && mv <= 1 ? Math.round(mv * 10) / 10 : DEFAULT_PRACTICE.musicVolume,
    };
  } catch {
    return DEFAULT_PRACTICE;
  }
}

/** Steps the music volume by tenths, clamped to 0–100%. */
export function stepVolume(v: number, dir: 1 | -1): number {
  return Math.min(1, Math.max(0, Math.round((v + dir * 0.1) * 10) / 10));
}

let cache: Practice | null = null;

export async function loadPractice(db: SqlDatabase): Promise<Practice> {
  cache = decodePractice(await getMeta(db, KEY));
  return cache;
}

export async function savePractice(db: SqlDatabase, p: Practice): Promise<void> {
  await setMeta(db, KEY, JSON.stringify({ on: p.on, musicVolume: p.musicVolume }));
  cache = p;
}

/** Last loaded or saved value, for start paths that already awaited the database. */
export function cachedPractice(): Practice | null {
  return cache;
}
