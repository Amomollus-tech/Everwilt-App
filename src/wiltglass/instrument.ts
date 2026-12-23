/** Pure display logic for the full-screen Wiltglass, unit-tested. The audio clock is the native engine. */
import type { RhythmId } from './timing.ts';

export const OPAL_COUNT = 7;
/**
 * Up to this tempo the opals climb and fall once per beat (the folio). Faster, that would flicker, so
 * they climb on one beat and fall on the next ("or per set cadence").
 */
export const ONE_SWEEP_MAX_BPM = 150;

/**
 * How many opals are lit, counted from the bottom: 0 when nothing plays, else 1–7. `beat` and `phase`
 * are the engine's playback position, so the light follows what is heard. Steps, not a tween, so it is
 * the same with reduced motion on.
 */
export function opalLevel(beat: number, phase: number, bpm: number): number {
  if (beat < 0) return 0;
  const p = Math.min(Math.max(phase, 0), 1);
  const height = bpm <= ONE_SWEEP_MAX_BPM ? 1 - Math.abs(2 * p - 1) : beat % 2 === 0 ? p : 1 - p;
  return 1 + Math.round(height * (OPAL_COUNT - 1));
}

/** Which beat of the bar is sounding (0 is the accent), or -1. */
export const beatInBar = (beat: number, beatsPerBar: number) => (beat < 0 || beatsPerBar <= 0 ? -1 : beat % beatsPerBar);

/** The engine counts beats per bar; the glass writes them the way the approved design does (4/4, 6/8, 9/8). */
export const timeSignature = (beatsPerBar: number) => (beatsPerBar <= 0 ? '–' : `${beatsPerBar}/${beatsPerBar >= 6 ? 8 : 4}`);

/** Short names that fit the glass. The full names stay in RHYTHM_LABELS. */
export const RHYTHM_SHORT: Record<RhythmId, string> = {
  R0: 'Regular', R1: 'Eighths', R2: 'Offbeat', R3: 'Triplets', R4: 'Shuffle', R5: 'Sixteenths', R6: 'Gallop', R7: 'Two-beat',
};

/** 00:00.0, then 1:00:00 from an hour on. */
export function clockTenths(ms: number): string {
  const t = Math.floor(Math.max(0, ms) / 100);
  const s = Math.floor(t / 10), h = Math.floor(s / 3600);
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}` : `${p(Math.floor(s / 60))}:${p(s % 60)}.${t % 10}`;
}

/** The preset before or after the current one, wrapping round. With none current: next is the first, previous the last. */
export function neighbour<T extends { id: string }>(list: readonly T[], currentId: string | null, step: 1 | -1): T | null {
  if (list.length === 0) return null;
  const at = list.findIndex(p => p.id === currentId);
  if (at < 0) return step === 1 ? list[0]! : list[list.length - 1]!;
  return list[(at + step + list.length) % list.length]!;
}

/** Session timer lengths, in minutes. 0 is off. */
export const TIMER_MINUTES = [0, 1, 2, 3, 5, 10, 15, 20, 30, 45, 60] as const;
export const TIMER_MAX_MINUTES = 180;
