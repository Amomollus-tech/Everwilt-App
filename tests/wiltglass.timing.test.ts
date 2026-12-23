import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RHYTHMS,
  TAP_MAX_MS,
  TAP_MIN_MS,
  TAP_RESTART_MS,
  TEMPO_MAX,
  TEMPO_MIN,
  bpmFromIntervalMs,
  displayedSeconds,
  initialStopwatch,
  initialTap,
  isCompatible,
  median,
  rhythmById,
  stopwatchReset,
  stopwatchStart,
  stopwatchStop,
  stopwatchTick,
  tap,
  type RhythmId,
} from '../src/wiltglass/timing.ts';

test('rhythm catalogue has exactly eight patterns with the C6 offsets', () => {
  assert.equal(RHYTHMS.length, 8);
  const expected: Record<RhythmId, { offsets: number[]; cycle: number }> = {
    R0: { offsets: [0], cycle: 1 },
    R1: { offsets: [0, 0.5], cycle: 1 },
    R2: { offsets: [0.5], cycle: 1 },
    R3: { offsets: [0, 1 / 3, 2 / 3], cycle: 1 },
    R4: { offsets: [0, 2 / 3], cycle: 1 },
    R5: { offsets: [0, 0.25, 0.5, 0.75], cycle: 1 },
    R6: { offsets: [0, 0.75], cycle: 1 },
    R7: { offsets: [0, 2 / 3, 4 / 3], cycle: 2 },
  };
  for (const r of RHYTHMS) {
    assert.deepEqual([...r.offsets], expected[r.id].offsets);
    assert.equal(r.cycleBeats, expected[r.id].cycle);
  }
});

test('R7 is incompatible with odd beat counts; others accept 0–8', () => {
  for (const b of [1, 3, 5, 7, 9]) assert.equal(isCompatible('R7', b), false);
  for (const b of [0, 2, 4, 6, 8]) assert.equal(isCompatible('R7', b), true);
  for (const id of ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6'] as const) {
    for (let b = 0; b <= 9; b++) assert.equal(isCompatible(id, b), true);
  }
  assert.throws(() => rhythmById('R9' as RhythmId));
});

test('median is correct for odd and even lengths', () => {
  assert.equal(median([500]), 500);
  assert.equal(median([400, 600]), 500);
  assert.equal(median([300, 500, 700]), 500);
  assert.equal(median([200, 400, 600, 800]), 500);
});

test('tap-tempo: first tap arms, second produces estimate, median of up to 4', () => {
  let s = initialTap();
  s = tap(s, 0);
  assert.equal(s.bpm, null);
  assert.deepEqual(s.taps, [0]);

  s = tap(s, 500); // 500 ms → 120 BPM
  assert.equal(s.bpm, 120);
  assert.deepEqual(s.intervals, [500]);

  s = tap(s, 1000); // another 500
  assert.equal(s.bpm, 120);

  s = tap(s, 1400); // 400 ms
  s = tap(s, 1800); // 400 ms
  // intervals: 500, 500, 400, 400 → median 450 → 133 BPM
  assert.equal(s.intervals.length, 4);
  assert.equal(s.bpm, bpmFromIntervalMs(450));

  // Fifth valid interval drops the oldest
  s = tap(s, 2200); // 400 ms
  assert.equal(s.intervals.length, 4);
  assert.deepEqual(s.intervals, [500, 400, 400, 400]);
});

test('tap-tempo: intervals outside 240–2000 ms are ignored; >2 s idle restarts', () => {
  let s = initialTap();
  s = tap(s, 0);
  s = tap(s, 100); // too short
  assert.equal(s.bpm, null);
  assert.deepEqual(s.intervals, []);

  s = tap(s, 100 + TAP_MAX_MS + 1); // too long from last tap
  assert.equal(s.bpm, null);

  // Restart after idle
  s = tap(s, 10_000);
  s = tap(s, 10_500);
  assert.equal(s.bpm, 120);
  s = tap(s, 10_500 + TAP_RESTART_MS + 1);
  assert.equal(s.bpm, null);
  assert.deepEqual(s.intervals, []);
  assert.equal(s.taps.length, 1);
});

test('tap-tempo: boundary intervals map to 250 and 30 BPM', () => {
  let s = initialTap();
  s = tap(s, 0);
  s = tap(s, TAP_MIN_MS);
  assert.equal(s.bpm, TEMPO_MAX);

  s = initialTap();
  s = tap(s, 0);
  s = tap(s, TAP_MAX_MS);
  assert.equal(s.bpm, TEMPO_MIN);
});

test('stopwatch: start/stop/reset, paused time excluded, 1 s floor, hard stop at 7199 s', () => {
  let s = initialStopwatch();
  assert.equal(displayedSeconds(s, 0), 0);

  s = stopwatchStart(s, 1000);
  assert.equal(s.phase, 'running');
  assert.equal(displayedSeconds(s, 1000), 0);
  assert.equal(displayedSeconds(s, 1999), 0);
  assert.equal(displayedSeconds(s, 2000), 1);

  s = stopwatchStop(s, 3500); // 2.5 s elapsed
  assert.equal(s.phase, 'paused');
  assert.equal(displayedSeconds(s, 10_000), 2); // paused time ignored

  s = stopwatchStart(s, 10_000);
  assert.equal(displayedSeconds(s, 11_000), 3);

  s = stopwatchReset(s, 12_000);
  assert.equal(s.phase, 'running');
  assert.equal(displayedSeconds(s, 12_000), 0);

  s = stopwatchStop(s, 13_000);
  s = stopwatchReset(s, 14_000);
  assert.equal(s.phase, 'idle');
  assert.equal(s.elapsedMs, 0);

  // Hard cap
  s = stopwatchStart(initialStopwatch(), 0);
  s = stopwatchTick(s, 7199_000);
  assert.equal(s.phase, 'stopped');
  assert.equal(displayedSeconds(s, 7200_000), 7199);
  s = stopwatchStart(s, 8000_000); // from stopped restarts at zero
  assert.equal(displayedSeconds(s, 8000_000), 0);
});

test('tap history remains bounded during a long sequence, including invalid intervals', () => {
  let s = initialTap();
  for (let i = 0; i < 10000; i++) s = tap(s, i * 500);
  assert.equal(s.bpm, 120);
  assert.equal(s.intervals.length, 4);
  assert.ok(s.taps.length <= 5);
  const last = s.taps[s.taps.length - 1]!;
  for (let i = 1; i <= 100; i++) s = tap(s, last + i * 100);
  assert.equal(s.bpm, 120);
  assert.equal(s.intervals.length, 4);
  assert.ok(s.taps.length <= 5);
});

test('invalid timestamps and invalid interval estimates are rejected without mutation', () => {
  for (const n of [NaN, Infinity, -Infinity, -1]) {
    assert.throws(() => tap(initialTap(), n), RangeError);
    assert.throws(() => stopwatchStart(initialStopwatch(), n), RangeError);
  }
  const armed = tap(initialTap(), 500);
  assert.throws(() => tap(armed, 499), RangeError);
  assert.deepEqual(armed.taps, [500]);
  for (const n of [NaN, Infinity, 0, 239, 2001]) {
    assert.throws(() => bpmFromIntervalMs(n), RangeError);
  }
  assert.throws(() => median([NaN]), RangeError);
  const running = stopwatchStart(initialStopwatch(), 1000);
  assert.throws(() => displayedSeconds(running, 999), RangeError);
  assert.throws(() => stopwatchStop(running, 999), RangeError);
  assert.throws(() => stopwatchReset(running, 999), RangeError);
  assert.throws(() => stopwatchTick(running, 999), RangeError);
});

test('stopwatch reconciles an unticked cap before handling start or reset', () => {
  const running = stopwatchStart(initialStopwatch(), 1000);
  const cap = 1000 + 7199_000;
  assert.equal(displayedSeconds(running, cap - 1), 7198);
  assert.equal(displayedSeconds(running, cap), 7199);
  const stopped = stopwatchStart(running, cap);
  assert.equal(stopped.phase, 'stopped');
  assert.equal(stopped.elapsedMs, 7199_000);
  assert.deepEqual(stopwatchReset(running, cap), initialStopwatch());
  assert.equal(stopwatchStart(stopped, cap + 1).phase, 'running');
});
