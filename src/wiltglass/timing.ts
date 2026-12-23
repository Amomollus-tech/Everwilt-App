/**
 * Pure C6 timing utilities for Digital Wiltglass.
 * No React, no native code. Driven by injected timestamps.
 *
 * Contracts from ChatGPT C6 (accepted by Claude):
 * - Tap-tempo: first tap arms; subsequent taps supply intervals.
 *   Median of up to 4 most recent valid intervals (240–2000 ms).
 *   Intervals outside that range are ignored. Idle > 2000 ms restarts.
 *   Integer BPM via standard rounding. Does not auto-start audio.
 * - Rhythm catalogue: eight patterns as within-beat fractional offsets.
 * - Stopwatch: monotonic elapsed, Start/Stop/Reset, displayed floor 1 s,
 *   hard stop at 7199 s (1:59:59). Paused time excluded.
 * - DM110 has no countdown timer; none is provided here.
 */

export const TEMPO_MIN = 30;
export const TEMPO_MAX = 250;
export const TAP_MIN_MS = 240;
export const TAP_MAX_MS = 2000;
export const TAP_RESTART_MS = 2000;
export const TAP_WINDOW = 4;
export const STOPWATCH_MAX_S = 7199;
const STOPWATCH_MAX_MS = STOPWATCH_MAX_S * 1000;

/** Caller supplies monotonic milliseconds, not wall-clock time. */
function validTimestamp(nowMs: number, minimum = 0): void {
  if (!Number.isFinite(nowMs) || nowMs < minimum) {
    throw new RangeError('Expected a finite, nondecreasing monotonic timestamp');
  }
}

export type RhythmId = 'R0' | 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7';

export type RhythmPattern = {
  id: RhythmId;
  label: string;
  /** Subdivision grid size within the cycle. */
  grid: number;
  /** Onset offsets in beats (0 = start of cycle). */
  offsets: readonly number[];
  /** Cycle length in beats (1 for most; 2 for the quarter-note triplet). */
  cycleBeats: number;
  /** Beat counts this pattern may be paired with. */
  allowedBeats: readonly number[];
};

export const RHYTHMS: readonly RhythmPattern[] = [
  { id: 'R0', label: 'quarter', grid: 1, offsets: [0], cycleBeats: 1, allowedBeats: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  { id: 'R1', label: 'eighths', grid: 2, offsets: [0, 0.5], cycleBeats: 1, allowedBeats: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  { id: 'R2', label: 'offbeat', grid: 2, offsets: [0.5], cycleBeats: 1, allowedBeats: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  { id: 'R3', label: 'eighthTriplet', grid: 3, offsets: [0, 1 / 3, 2 / 3], cycleBeats: 1, allowedBeats: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  { id: 'R4', label: 'tripletOmitMiddle', grid: 3, offsets: [0, 2 / 3], cycleBeats: 1, allowedBeats: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  { id: 'R5', label: 'sixteenths', grid: 4, offsets: [0, 0.25, 0.5, 0.75], cycleBeats: 1, allowedBeats: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  { id: 'R6', label: 'sixteenthOmitMiddle', grid: 4, offsets: [0, 0.75], cycleBeats: 1, allowedBeats: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  { id: 'R7', label: 'quarterTriplet', grid: 3, offsets: [0, 2 / 3, 4 / 3], cycleBeats: 2, allowedBeats: [0, 2, 4, 6, 8] },
] as const;

export function rhythmById(id: RhythmId): RhythmPattern {
  const r = RHYTHMS.find(x => x.id === id);
  if (!r) throw new Error(`Unknown rhythm ${id}`);
  return r;
}

export function isCompatible(rhythm: RhythmId, beats: number): boolean {
  return rhythmById(rhythm).allowedBeats.includes(beats);
}

/** Median of a non-empty list of numbers. Even length uses the average of the two central values. */
export function median(values: readonly number[]): number {
  if (values.length === 0 || values.some(v => !Number.isFinite(v))) throw new RangeError('median requires finite values');
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export function bpmFromIntervalMs(ms: number): number {
  if (!Number.isFinite(ms) || ms < TAP_MIN_MS || ms > TAP_MAX_MS) throw new RangeError('tap interval out of range');
  return Math.round(60_000 / ms);
}

export type TapState = {
  /** At most TAP_WINDOW + 1 recent physical taps; invalid intervals do not affect the estimate. */
  taps: number[];
  /** Valid intervals (ms) contributing to the current estimate, newest last. */
  intervals: number[];
  /** Current BPM estimate, or null if not yet established. */
  bpm: number | null;
};

export function initialTap(): TapState {
  return { taps: [], intervals: [], bpm: null };
}

/**
 * Record a tap at `nowMs`.
 * - First tap of a session (or after restart) arms only.
 * - Subsequent taps produce an interval. Valid (240–2000 ms) intervals are kept
 *   (up to 4); invalid intervals are ignored and do not update the estimate.
 * - Gap > 2000 ms since the previous tap restarts the session (this tap arms).
 */
export function tap(state: TapState, nowMs: number): TapState {
  const last = state.taps[state.taps.length - 1];
  validTimestamp(nowMs, last ?? 0);
  if (last === undefined || nowMs - last > TAP_RESTART_MS) {
    return { taps: [nowMs], intervals: [], bpm: null };
  }
  const interval = nowMs - last;
  const taps = [...state.taps, nowMs].slice(-(TAP_WINDOW + 1));
  if (interval < TAP_MIN_MS || interval > TAP_MAX_MS) {
    // Ignore invalid interval; estimate unchanged. Keep the tap so the next
    // interval is measured from it.
    return { taps, intervals: [...state.intervals], bpm: state.bpm };
  }
  const intervals = [...state.intervals, interval].slice(-TAP_WINDOW);
  const bpm = bpmFromIntervalMs(median(intervals));
  // Clamp to the documented tempo range (defensive; interval bounds already map 30–250).
  const clamped = Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, bpm));
  return { taps, intervals, bpm: clamped };
}

export type StopwatchPhase = 'idle' | 'running' | 'paused' | 'stopped';

export type StopwatchState = {
  phase: StopwatchPhase;
  /** Accumulated running time in milliseconds (paused time excluded). */
  elapsedMs: number;
  /** Monotonic timestamp when the current running segment began, or null. */
  segmentStartMs: number | null;
};

export function initialStopwatch(): StopwatchState {
  return { phase: 'idle', elapsedMs: 0, segmentStartMs: null };
}

function runningElapsed(s: StopwatchState, nowMs: number): number {
  validTimestamp(nowMs, s.segmentStartMs ?? 0);
  if (s.phase !== 'running' || s.segmentStartMs === null) return s.elapsedMs;
  return Math.min(STOPWATCH_MAX_MS, s.elapsedMs + nowMs - s.segmentStartMs);
}

/** Displayed seconds, floored, capped at STOPWATCH_MAX_S. */
export function displayedSeconds(s: StopwatchState, nowMs: number): number {
  return Math.min(STOPWATCH_MAX_S, Math.floor(runningElapsed(s, nowMs) / 1000));
}

export function stopwatchStart(s: StopwatchState, nowMs: number): StopwatchState {
  const current = stopwatchTick(s, nowMs);
  if (current.phase === 'running') return current;
  // A stale running state at the cap must first reconcile to stopped, not silently restart.
  if (s.phase === 'running') return current;
  if (current.phase === 'stopped') return { phase: 'running', elapsedMs: 0, segmentStartMs: nowMs };
  return { phase: 'running', elapsedMs: s.elapsedMs, segmentStartMs: nowMs };
}

export function stopwatchStop(s: StopwatchState, nowMs: number): StopwatchState {
  const elapsed = runningElapsed(s, nowMs);
  if (s.phase !== 'running') return s;
  if (elapsed >= STOPWATCH_MAX_S * 1000) {
    return { phase: 'stopped', elapsedMs: STOPWATCH_MAX_S * 1000, segmentStartMs: null };
  }
  return { phase: 'paused', elapsedMs: elapsed, segmentStartMs: null };
}

/**
 * Reset. If currently running, resets to zero and continues running (documented option).
 * Otherwise returns to idle at zero.
 */
export function stopwatchReset(s: StopwatchState, nowMs: number): StopwatchState {
  const current = stopwatchTick(s, nowMs);
  if (current.phase === 'running') return { phase: 'running', elapsedMs: 0, segmentStartMs: nowMs };
  return initialStopwatch();
}

/** Advance to `nowMs`. If the hard cap is reached while running, transition to stopped. */
export function stopwatchTick(s: StopwatchState, nowMs: number): StopwatchState {
  const elapsed = runningElapsed(s, nowMs);
  if (s.phase !== 'running') return s;
  if (elapsed >= STOPWATCH_MAX_S * 1000) {
    return { phase: 'stopped', elapsedMs: STOPWATCH_MAX_S * 1000, segmentStartMs: null };
  }
  return s;
}
