import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay, type GameEvent } from '../src/game/engine.ts';
import { parsePack } from '../src/game/pack.ts';
import { decodeWheelPrefs, DEFAULT_WHEEL_PREFS, parseWheelMessage, performedNote, starAngles, wheelGame } from '../src/home/wheelState.ts';
import { loadWheelPrefs, saveWheelPrefs } from '../src/home/wheelPrefs.ts';
import { migrate } from '../src/schema.ts';
import { openTestDatabase } from './support/nodeSqlite.ts';
import { invented } from './support/inventedGame.ts';

const pack = parsePack(JSON.stringify(invented));
const play = (...ev: GameEvent[]) => ({ pack, state: replay(pack, ev.map((event, i) => ({ seq: i + 1, event }))) });
const doIt = (ritual: string): GameEvent => ({ kind: 'perform', ritual });

test('wheel: levels, shares and rewards are the engine\'s own', () => {
  const g = wheelGame(play(doIt('bake'), doIt('sweep')));
  assert.equal(g.aspects.length, 9);
  assert.deepEqual([g.level, g.into, g.need], [1, 700, 50_000]);
  assert.deepEqual(g.aspects.map(a => a.into), [160, 0, 0, 500, 0, 0, 0, 0, 40]);
  const bake = g.rituals.find(r => r.id === 'bake')!;
  assert.deepEqual([bake.shares, bake.every, bake.reward, bake.times, bake.locked], [[[0, 80], [8, 20]], 'Once a day', '2 XP, 7 Gold, 2 Mana', 1, false]);
  assert.equal(g.rituals.some(r => r.id === 'later'), false, 'undecided rituals stay off the wheel');
  assert.equal(g.rituals.find(r => r.id === 'steep')!.locked, true);
  assert.deepEqual([g.rituals.find(r => r.id === 'plain')!.att, g.rituals.find(r => r.id === 'plain')!.angle], [null, null]);
});

test('wheel: star map follows the written diagram rules', () => {
  const a = starAngles([
    { id: 'z', shares: [[3, 100]] }, { id: 'b', shares: [[3, 80], [8, 20]] }, { id: 'c', shares: [[3, 70], [7, 30]] },
    { id: 'tie', shares: [[8, 50], [7, 50]] }, { id: 'top', shares: [[0, 100]] },
  ]);
  // Sector 3 is centred on 120 degrees. Aspect 8 lies 160 degrees back, no second Aspect counts as 0, Aspect 7 lies 160 ahead.
  assert.deepEqual([a.get('b'), a.get('z'), a.get('c')], [110, 120, 130]);
  assert.equal(a.get('tie'), 280, 'an even split belongs to the earlier Aspect');
  assert.equal(a.get('top'), 0);
});

test('wheel: messages from the page are checked, and anything else is dropped', () => {
  assert.deepEqual(parseWheelMessage('{"type":"open","to":"calendar"}'), { type: 'open', to: 'calendar' });
  assert.deepEqual(parseWheelMessage('{"type":"perform","id":"bake"}'), { type: 'perform', id: 'bake' });
  assert.deepEqual(parseWheelMessage('{"type":"page","open":true}'), { type: 'page', open: true });
  for (const bad of ['{"type":"open","to":"https://example.com"}', '{"type":"perform"}', '{"type":"grant","gold":5}', 'null', '[]', '{', '"x"', 5, null, 'x'.repeat(3000)]) assert.equal(parseWheelMessage(bad), null);
});

test('wheel: the performed line says what was paid, and when nothing was', () => {
  const none = play(), once = play(doIt('bake')), twice = play(doIt('bake'), doIt('bake'));
  assert.equal(performedNote(none, once, 'bake'), 'Bake performed. 2 XP, 7 Gold and 2 Mana.');
  assert.match(performedNote(once, twice, 'bake'), /already paid/);
});

test('wheel: settings survive a restart, and damaged ones fall back to on', async () => {
  const db = openTestDatabase();
  await migrate(db);
  assert.deepEqual(await loadWheelPrefs(db), DEFAULT_WHEEL_PREFS);
  await saveWheelPrefs(db, { sound: false, buzz: true, nectar: false });
  assert.deepEqual(await loadWheelPrefs(db), { sound: false, buzz: true, nectar: false });
  assert.deepEqual(decodeWheelPrefs('{'), DEFAULT_WHEEL_PREFS);
});

test('wheel: the bundled page loads nothing from outside', () => {
  const dir = new URL('../modules/everwilt-wheel/android/src/main/assets/wheel/', import.meta.url);
  const page = readFileSync(new URL('index.html', dir), 'utf8') + readFileSync(new URL('wheel.js', dir), 'utf8');
  const urls = [...page.matchAll(/https?:\/\/[^\s"'`)]+/g)].map(m => m[0]).filter(u => u !== 'http://www.w3.org/2000/svg');
  assert.deepEqual(urls, []);
  assert.doesNotMatch(page, /\bfetch\(|XMLHttpRequest|WebSocket|localStorage/);
});
