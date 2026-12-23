import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beatInBar, clockTenths, litRange, neighbour, OPAL_COUNT, opalsLit, strikeRange, timeSignature } from '../src/wiltglass/instrument.ts';
import { cleanLightOffset } from '../src/wiltglass/lightTiming.ts';
import { BUTTONS, fitFrame, FRAME, OPALS, READOUT, type Box } from '../src/wiltglass/layout.ts';

/** Animated-style linear interpolation, as the phone does it. */
const at = (r: { inputRange: number[]; outputRange: number[] }, x: number) => {
  let i = 1;
  while (i < r.inputRange.length - 1 && r.inputRange[i]! < x) i++;
  const [a, b, p, q] = [r.inputRange[i - 1]!, r.inputRange[i]!, r.outputRange[i - 1]!, r.outputRange[i]!];
  return p + (q - p) * (x - a) / (b - a);
};

test('each beat is one trip, and the end is reached exactly as the beat sounds, never before', () => {
  for (const beat of [0, 2, 56]) {
    assert.deepEqual([0, 0.999, 1, 1.16, 1.17, 1.999].map(x => opalsLit(beat + x)), [1, 6, 7, 7, 6, 2]);
  }
  for (let i = 1; i < 1000; i++) assert.ok(opalsLit(i / 1000) >= opalsLit((i - 1) / 1000), `climb ${i}`);
  for (let i = 1001; i < 2000; i++) assert.ok(opalsLit(i / 1000) <= opalsLit((i - 1) / 1000), `fall ${i}`);
});

test('the drawn lights match the journey at every tempo, to within a millisecond', () => {
  const ranges = Array.from({ length: OPAL_COUNT }, (_, h) => litRange(h));
  for (const r of ranges) for (let i = 1; i < r.inputRange.length; i++) assert.ok(r.inputRange[i]! > r.inputRange[i - 1]!);
  for (const bpm of [30, 60, 120, 190, 250]) {
    for (let ms = 1; ms < 120_000 / bpm; ms += 7) {
      const x = ms * bpm / 60_000;
      if (Math.abs(x * 6 - Math.round(x * 6)) < 0.01) continue; // on an edge
      assert.equal(ranges.reduce((n, r) => n + Math.round(at(r, x)), 0), opalsLit(x), `${bpm} BPM, ${ms} ms`);
    }
  }
});

test('the end opal swells on the beat and settles before the next step', () => {
  assert.ok(at(strikeRange(true), 1) > 1.2 && at(strikeRange(true), 0.99) === 1 && at(strikeRange(true), 1.2) === 1);
  assert.ok(at(strikeRange(false), 0) > 1.2 && at(strikeRange(false), 0.2) === 1 && at(strikeRange(false), 1.9) === 1);
});

test('light timing is kept in tens within 200 ms', () => {
  assert.deepEqual([null, '', 'x', '30', '-14', 999, NaN].map(cleanLightOffset), [0, 0, 0, 30, -10, 200, 0]);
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
