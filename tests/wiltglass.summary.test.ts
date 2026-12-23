import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, RHYTHM_LABELS, TONE_LABELS } from '../src/wiltglass/model.ts';
import { presetSummary } from '../src/wiltglass/summary.ts';

const r0 = RHYTHM_LABELS.R0;

test('preset summary names tempo, beat, rhythm, sound and volume (C20 #5)', () => {
  assert.equal(presetSummary(DEFAULT_SETTINGS), `120 BPM · 4 beats per bar · ${r0} · ${TONE_LABELS.click} · Volume 80%`);
  assert.equal(presetSummary({ ...DEFAULT_SETTINGS, beatsPerBar: 1, volume: 0 }), `120 BPM · 1 beat per bar · ${r0} · ${TONE_LABELS.click} · Volume 0%`);
  assert.equal(presetSummary({ ...DEFAULT_SETTINGS, volume: 1 }).endsWith(' · Volume 100%'), true);
});

test('a distinct accent is named; with no accent it is marked saved, not used', () => {
  const s = { ...DEFAULT_SETTINGS, accentTone: 'bell' as const, accentLevel: 0.7 };
  assert.equal(presetSummary(s), `120 BPM · 4 beats per bar · ${r0} · ${TONE_LABELS.click}, accent ${TONE_LABELS.bell} 70% · Volume 80%`);
  assert.equal(presetSummary({ ...s, beatsPerBar: 0 }), `120 BPM · No accent · ${r0} · ${TONE_LABELS.click} (accent ${TONE_LABELS.bell} 70% saved, not used) · Volume 80%`);
  // The implied accent (same sound at 100%) adds nothing, with or without bars.
  assert.equal(presetSummary({ ...DEFAULT_SETTINGS, beatsPerBar: 0 }), `120 BPM · No accent · ${r0} · ${TONE_LABELS.click} · Volume 80%`);
});
