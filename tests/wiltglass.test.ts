import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampBpm, decodeSavedSettings, DEFAULT_SETTINGS, formatElapsed, incompatibility, RHYTHMS, rhythmSpec, traceIndex, validateSettings } from '../src/wiltglass/model.ts';

test('the C6 catalogue drives the engine: eight patterns, offsets inside their cycle', () => {
  assert.deepEqual(RHYTHMS.map(r => r.id), ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7']);
  for (const r of RHYTHMS) {
    const { pattern, cycleBeats } = rhythmSpec(r.id);
    assert.ok(cycleBeats === 1 || cycleBeats === 2);
    for (let i = 0; i < pattern.length; i++) {
      assert.ok(pattern[i]! >= 0 && pattern[i]! < cycleBeats, r.id);
      if (i) assert.ok(pattern[i]! > pattern[i - 1]!, r.id);
    }
  }
  assert.deepEqual(rhythmSpec('R2'), { pattern: [0.5], cycleBeats: 1 }); // leading rest kept
  assert.deepEqual(rhythmSpec('R7'), { pattern: [0, 2 / 3, 4 / 3], cycleBeats: 2 });
});

test('quarter triplet pairs only with even beats, with a readable reason', () => {
  for (let b = 0; b <= 9; b++) assert.equal(incompatibility('R7', b) === null, b % 2 === 0, `beats ${b}`);
  for (let b = 0; b <= 9; b++) assert.equal(incompatibility('R3', b), null);
  assert.match(incompatibility('R7', 3)!, /0, 2, 4, 6 or 8/);
  assert.throws(() => validateSettings({ ...DEFAULT_SETTINGS, rhythm: 'R7', beatsPerBar: 3 }), /incompatible/);
});

test('saved settings from earlier previews keep their values; rhythm names map to C6', () => {
  const old = { bpm: 96, beatsPerBar: 3, rhythm: 'triplets', tone: 'bell', volume: 0.5, traceOrientation: 'vertical' };
  assert.deepEqual(decodeSavedSettings(old), { ...old, rhythm: 'R3', accentTone: 'bell', accentLevel: 1 }, 'pre-C16-H settings keep the accent they always had');
  assert.equal(decodeSavedSettings({ ...old, rhythm: 'quintuplets' }).rhythm, 'R0'); // no C6 equivalent
  assert.equal(decodeSavedSettings({ ...old, rhythm: 'swing' }).rhythm, 'R4');
  assert.deepEqual(decodeSavedSettings({ ...old, bpm: 999 }), DEFAULT_SETTINGS);
  assert.deepEqual(decodeSavedSettings('nonsense'), DEFAULT_SETTINGS);
  assert.deepEqual(decodeSavedSettings({ ...DEFAULT_SETTINGS, rhythm: 'R6' }), { ...DEFAULT_SETTINGS, rhythm: 'R6' });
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

test('settings validation rejects anything outside the instrument range', () => {
  assert.deepEqual(validateSettings(DEFAULT_SETTINGS), DEFAULT_SETTINGS);
  for (const bad of [{ ...DEFAULT_SETTINGS, bpm: 251 }, { ...DEFAULT_SETTINGS, bpm: 120.5 }, { ...DEFAULT_SETTINGS, beatsPerBar: 10 }, { ...DEFAULT_SETTINGS, tone: 'gong' }, { ...DEFAULT_SETTINGS, rhythm: 'waltz' }, { ...DEFAULT_SETTINGS, volume: 2 }, null]) {
    assert.throws(() => validateSettings(bad));
  }
});

test('elapsed time formatting', () => {
  assert.equal(formatElapsed(0), '00:00');
  assert.equal(formatElapsed(61_500), '01:01');
  assert.equal(formatElapsed(3_723_000), '1:02:03');
});

test('C16-H: ten sounds, a separate accent sound and accent intensity are validated', async () => {
  const { TONES, TONE_LABELS, withAccentDefaults, legacyAccent, ACCENT_MIN } = await import('../src/wiltglass/model.ts');
  assert.equal(TONES.length, 11);
  for (const t of TONES) assert.ok(TONE_LABELS[t], t);
  const ok = { ...DEFAULT_SETTINGS, tone: 'heartbeat' as const, accentTone: 'brass' as const, accentLevel: 0.6 };
  assert.deepEqual(validateSettings(ok), ok);
  for (const bad of [
    { ...ok, accentTone: 'gong' },
    { ...ok, accentLevel: 0 },
    { ...ok, accentLevel: ACCENT_MIN - 0.01 },
    { ...ok, accentLevel: 1.1 },
    { ...ok, accentLevel: Number.NaN },
    { ...ok, accentLevel: '1' },
  ]) assert.throws(() => validateSettings(bad));
  // Only both-absent counts as pre-C16-H; one field alone is not filled in.
  const { accentLevel: _l, ...noLevel } = ok;
  assert.throws(() => validateSettings(withAccentDefaults(noLevel)));
  assert.equal(decodeSavedSettings(noLevel).accentTone, DEFAULT_SETTINGS.accentTone, 'unusable: defaults, not a guess');
  assert.ok(legacyAccent(DEFAULT_SETTINGS));
  assert.ok(!legacyAccent(ok));
});
