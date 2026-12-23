import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beatInBar, clockTenths, neighbour, ONE_SWEEP_MAX_BPM, opalLevel, timeSignature } from '../src/wiltglass/instrument.ts';
import { BUTTONS, fitFrame, FRAME, OPALS, READOUT, type Box } from '../src/wiltglass/layout.ts';

const sweep = (beat: number, bpm: number) => Array.from({ length: 101 }, (_, i) => opalLevel(beat, i / 100, bpm));

test('opals climb to seven and fall back once per beat', () => {
  assert.equal(opalLevel(-1, 0.5, 60), 0);
  for (const beat of [0, 1, 7]) {
    const l = sweep(beat, 60);
    assert.deepEqual([l[0], l[50], l[100]], [1, 7, 1]);
    assert.deepEqual([...new Set(l)].sort(), [1, 2, 3, 4, 5, 6, 7]);
    for (let i = 1; i <= 100; i++) assert.ok(i <= 50 ? l[i]! >= l[i - 1]! : l[i]! <= l[i - 1]!, `step ${i}`);
  }
});

test('fast tempos climb on one beat and fall on the next, meeting without a jump', () => {
  const up = sweep(0, ONE_SWEEP_MAX_BPM + 1), down = sweep(1, ONE_SWEEP_MAX_BPM + 1);
  assert.deepEqual([up[0], up[100], down[0], down[100]], [1, 7, 7, 1]);
});

test('beat of the bar, never a running count', () => {
  assert.equal(beatInBar(57, 4), 1);
  assert.equal(beatInBar(9, 9), 0);
  assert.equal(beatInBar(5, 0), -1);
  assert.equal(beatInBar(-1, 4), -1);
});

test('signatures and clock match the approved glass', () => {
  assert.deepEqual([0, 2, 3, 4, 6, 9].map(timeSignature), ['–', '2/4', '3/4', '4/4', '6/8', '9/8']);
  assert.deepEqual([0, 61_250, 3_600_000].map(clockTenths), ['00:00.0', '01:01.2', '1:00:00']);
});

test('previous and next preset wrap round', () => {
  const l = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(neighbour([], null, 1), null);
  assert.deepEqual([neighbour(l, null, 1), neighbour(l, null, -1), neighbour(l, 'c', 1), neighbour(l, 'a', -1), neighbour(l, 'gone', 1)].map(p => p!.id), ['a', 'c', 'a', 'c', 'a']);
});

test('controls stay on the picture, never overlap, and are 48 dp on a 360 dp wide phone', () => {
  const all = Object.entries(BUTTONS) as [string, Box][];
  const k = 360 / FRAME.width;
  for (const [id, b] of all) {
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= FRAME.width && b.y + b.h <= FRAME.height, id);
    assert.ok(b.w * k >= 48 && b.h * k >= 48, `${id} is ${(b.w * k).toFixed(1)} x ${(b.h * k).toFixed(1)} dp`);
    for (const [other, o] of all) if (other !== id) assert.ok(b.x + b.w <= o.x || o.x + o.w <= b.x || b.y + b.h <= o.y || o.y + o.h <= b.y, `${id} overlaps ${other}`);
  }
  for (const b of Object.values(READOUT)) assert.ok(b.y + b.h < BUTTONS.pulse.y);
});

test('the whole instrument fits any screen shape', () => {
  for (const [w, h] of [[360, 760], [320, 568], [800, 1200], [900, 400]] as const) {
    const f = fitFrame(w, h);
    assert.ok(f.left >= 0 && f.top >= -1e-9 && f.width <= w + 1e-9 && f.height <= h + 1e-9);
  }
  assert.equal(fitFrame(0, 0).scale, 0);
});

test('the art script and the layout agree on the opals', () => {
  const py = readFileSync(join(import.meta.dirname, '..', 'scripts', 'wiltglass_art.py'), 'utf8');
  const m = /^OPALS = \[(.*)\]$/m.exec(py)![1]!;
  assert.deepEqual([...m.matchAll(/\((\d+), (\d+)\)/g)].map(x => [Number(x[1]), Number(x[2])]), OPALS.map(o => [...o]));
});
