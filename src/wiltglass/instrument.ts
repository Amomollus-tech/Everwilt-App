/** Pure display logic for the full-screen Wiltglass, unit-tested. The audio clock is the native engine. */
import type { RhythmId } from './timing.ts';

export const OPAL_COUNT = 7;
/**
 * The opals' journey, in beats modulo 2: 0–1 climbs, 1–2 falls, so each beat is one trip (owner,
 * 2026-12-23). `height` counts from the bottom, 0 to 6. The end opal changes exactly when a beat
 * sounds: the top one lights at 1, and at 0 (= 2) only the bottom one is left. A window says when an
 * opal is lit; it steps, never fades, so it is the same with reduced motion on.
 */
export function litWindow(height: number): readonly [on: number, off: number] {
  return [height / (OPAL_COUNT - 1), Math.min(2, 1 + (OPAL_COUNT - height) / (OPAL_COUNT - 1))];
}

/** How many opals are lit at a point of the journey (for tests; the screen animates the windows). */
export function opalsLit(position: number): number {
  const x = ((position % 2) + 2) % 2;
  let n = 0;
  for (let h = 0; h < OPAL_COUNT; h++) { const [on, off] = litWindow(h); if (x >= on && x < off) n++; }
  return n;
}

/** Step edges are this wide (in beats): under a millisecond at any tempo. */
const EDGE = 0.0004;

/** An opal's window as an Animated interpolation over 0–2. */
export function litRange(height: number): { inputRange: number[]; outputRange: number[] } {
  const [on, off] = litWindow(height);
  const inputRange = [0], outputRange = [on === 0 ? 1 : 0];
  if (on > 0) { inputRange.push(on - EDGE, on); outputRange.push(0, 1); }
  if (off < 2) { inputRange.push(off - EDGE, off, 2); outputRange.push(1, 0, 0); } else { inputRange.push(2); outputRange.push(1); }
  return { inputRange, outputRange };
}

/** The end opals swell for a moment as each beat strikes: the top one at 1, the bottom one at 0. */
export function strikeRange(top: boolean): { inputRange: number[]; outputRange: number[] } {
  const swell = 1.3, over = 1 / (OPAL_COUNT - 1);
  return top
    ? { inputRange: [0, 1 - EDGE, 1, 1 + over, 2], outputRange: [1, 1, swell, 1, 1] }
    : { inputRange: [0, over, 2], outputRange: [swell, 1, 1] };
}

/** Time from asking for a frame to seeing it: about two 60 Hz frames. The lights are run this much ahead. */
export const DISPLAY_DELAY_MS = 35;
/** Re-aim the running animation when it strays from the sound by more than this. */
export const RESYNC_MS = 10;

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
