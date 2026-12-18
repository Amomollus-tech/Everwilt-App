import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaults, decodePreferences, encodePreferences, move, toggle } from '../src/preferences.ts';
test('defaults are independent and roundtrip', () => {
  const a = defaults(), b = defaults();
  a.order.reverse();
  assert.notDeepEqual(a, b);
  assert.deepEqual(decodePreferences(JSON.stringify(b)), b);
});
test('toggle is reversible without mutating input', () => {
  const p = defaults(), q = toggle(p, 'agenda');
  assert.deepEqual(p.hidden, []);
  assert.deepEqual(q.hidden, ['agenda']);
  assert.deepEqual(toggle(q, 'agenda'), p);
});
test('moves preserve membership and clamp at edges', () => {
  const p = defaults();
  assert.deepEqual(move(p, 'agenda', -1), p);
  assert.deepEqual(move(p, 'wiltglass', 1), p);
  assert.deepEqual(move(p, 'agenda', 1).order, ['library', 'agenda', 'overview', 'wiltglass']);
  assert.deepEqual(p.order, ['agenda', 'library', 'overview', 'wiltglass']);
});
test('malformed configuration fails closed', () => {
  for (const raw of ['null', '[]', '{}', '{', '{"order":["agenda","agenda","library"],"hidden":[]}', '{"order":"agenda","hidden":[]}', '{"order":["agenda","library","overview"]}', '{"order":["agenda","library","overview"],"hidden":["unknown"]}', '{"order":["agenda","library","overview"],"hidden":["agenda","agenda"]}']) {
    assert.throws(() => decodePreferences(raw));
  }
});

test('widgets added in a later version are appended to an older saved order', () => {
  const older = '{"order":["overview","agenda"],"hidden":["agenda"]}';
  assert.deepEqual(decodePreferences(older), { order: ['overview', 'agenda', 'library', 'wiltglass'], hidden: ['agenda'] });
});
test('encode rejects an incomplete order and ignores extra fields', () => {
  assert.throws(() => encodePreferences({ order: ['agenda'], hidden: [] }));
  const extra = { ...defaults(), secret: 'x' } as ReturnType<typeof defaults>;
  assert.equal(encodePreferences(extra), JSON.stringify(defaults()));
});
