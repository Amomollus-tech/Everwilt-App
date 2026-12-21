// Owner choice (2026-12-21): the book opening has its own setting.
//   follow: play unless the phone asks for reduced motion (default)
//   always: play even when the phone's animations are off (still skippable; skipped for a screen reader)
//   off:    never play
import type { SqlDatabase } from './db.ts';
import { getMeta, setMeta } from './appMeta.ts';

export type OpeningMode = 'follow' | 'always' | 'off';
export const OPENING_MODES: readonly OpeningMode[] = ['follow', 'always', 'off'];
const KEY = 'opening_mode';

export function decodeOpeningMode(v: string | null): OpeningMode {
  return v === 'always' || v === 'off' ? v : 'follow';
}

export async function loadOpeningMode(db: SqlDatabase): Promise<OpeningMode> {
  return decodeOpeningMode(await getMeta(db, KEY));
}

export async function saveOpeningMode(db: SqlDatabase, m: OpeningMode): Promise<void> {
  await setMeta(db, KEY, m);
}
