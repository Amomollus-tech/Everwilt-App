import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beatView, rhythmSpec } from '../src/wiltglass/model.ts';

test('pearl follows the beat in the bar; beat 0 of a bar is the accent', () => {
  const q = rhythmSpec('R0');
  assert.deepEqual(beatView(-1, 0, 4, q.pattern, q.cycleBeats), { pearls: 4, lit: -1, accented: true, subs: 0, sub: -1 });
  assert.equal(beatView(0, 0.1, 4, q.pattern, q.cycleBeats).lit, 0);
  assert.equal(beatView(5, 0.9, 4, q.pattern, q.cycleBeats).lit, 1);
  assert.equal(beatView(57, 0.2, 3, q.pattern, q.cycleBeats).lit, 0); // never a running count
});

test('no bars: one pearl that flashes on each beat', () => {
  const q = rhythmSpec('R0');
  const a = beatView(7, 0.2, 0, q.pattern, q.cycleBeats);
  assert.deepEqual([a.pearls, a.lit, a.accented], [1, 0, false]);
  assert.equal(beatView(7, 0.7, 0, q.pattern, q.cycleBeats).lit, -1);
});

test('subdivision dots light with the onsets heard inside the beat', () => {
  const s = rhythmSpec('R5'); // sixteenths
  assert.deepEqual([beatView(2, 0.0, 4, s.pattern, s.cycleBeats).subs, beatView(2, 0.0, 4, s.pattern, s.cycleBeats).sub], [4, 0]);
  assert.equal(beatView(2, 0.6, 4, s.pattern, s.cycleBeats).sub, 2);
  const off = rhythmSpec('R2'); // offbeat: nothing heard until halfway
  assert.equal(beatView(1, 0.3, 4, off.pattern, off.cycleBeats).sub, -1);
  assert.equal(beatView(1, 0.6, 4, off.pattern, off.cycleBeats).sub, 0);
});

test('two-beat quarter triplet splits its onsets across both beats', () => {
  const t = rhythmSpec('R7'); // onsets 0, 2/3, 4/3 over 2 beats
  assert.equal(beatView(4, 0.1, 4, t.pattern, t.cycleBeats).subs, 2);
  assert.equal(beatView(4, 0.7, 4, t.pattern, t.cycleBeats).sub, 1);
  const second = beatView(5, 0.2, 4, t.pattern, t.cycleBeats);
  assert.deepEqual([second.subs, second.sub], [1, -1]);
  assert.equal(beatView(5, 0.4, 4, t.pattern, t.cycleBeats).sub, 0);
});
