import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampBpm, DEFAULT_SETTINGS, formatElapsed, RHYTHMS, rhythmPattern, TapTempo, traceIndex, validateSettings } from '../src/wiltglass/model.ts';

test('every rhythm starts on the beat with increasing offsets inside one beat', () => {
  for (const r of RHYTHMS) {
    assert.equal(r.pattern[0], 0, r.id);
    for (let i = 1; i < r.pattern.length; i++) assert.ok(r.pattern[i] > r.pattern[i - 1] && r.pattern[i] < 1, r.id);
    assert.ok(r.pattern.length <= 12);
  }
  assert.equal(new Set(RHYTHMS.map(r => r.id)).size, RHYTHMS.length);
  assert.deepEqual(rhythmPattern('triplets'), [0, 1 / 3, 2 / 3]);
});

test('tempo is clamped to 30-250', () => {
  assert.equal(clampBpm(10), 30);
  assert.equal(clampBpm(300), 250);
  assert.equal(clampBpm(119.6), 120);
});

test('trace sweeps out and back, landing on the ends at each beat', () => {
  assert.equal(traceIndex(0, 0), 0);
  assert.equal(traceIndex(0, 0.5), 3);
  assert.equal(traceIndex(0, 0.999), 6);
  assert.equal(traceIndex(1, 0), 6);
  assert.equal(traceIndex(1, 0.5), 3);
  assert.equal(traceIndex(2, 0), 0);
  assert.equal(traceIndex(-1, 0.4), 0); // not started
  const seen = new Set<number>();
  for (let k = 0; k < 100; k++) seen.add(traceIndex(0, k / 100));
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3, 4, 5, 6]);
});

test('tap tempo: median of intervals, resets after a pause, ignores one stray tap', () => {
  const t = new TapTempo();
  assert.equal(t.tap(0), null);
  assert.equal(t.tap(500), null);
  assert.equal(t.tap(1000), 120);
  assert.equal(t.tap(1300), 120);   // stray early tap; median keeps 120
  assert.equal(t.tap(2000), 120);
  assert.equal(t.tap(10_000), null); // >2 s gap: new sequence
  assert.equal(t.tap(11_000), null);
  assert.equal(t.tap(12_000), 60);
});

test('settings validation rejects anything outside the instrument range', () => {
  assert.deepEqual(validateSettings(DEFAULT_SETTINGS), DEFAULT_SETTINGS);
  for (const bad of [{ ...DEFAULT_SETTINGS, bpm: 251 }, { ...DEFAULT_SETTINGS, bpm: 120.5 }, { ...DEFAULT_SETTINGS, beatsPerBar: 9 }, { ...DEFAULT_SETTINGS, tone: 'gong' }, { ...DEFAULT_SETTINGS, rhythm: 'waltz' }, { ...DEFAULT_SETTINGS, volume: 2 }, null]) {
    assert.throws(() => validateSettings(bad));
  }
});

test('elapsed time formatting', () => {
  assert.equal(formatElapsed(0), '00:00');
  assert.equal(formatElapsed(61_500), '01:01');
  assert.equal(formatElapsed(3_723_000), '1:02:03');
});
