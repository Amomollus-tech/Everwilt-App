import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attunement, levelOf, parseEvent, percent, refusal, replay, rewardFor, roundHalfUp, splitPool, type GameEvent } from '../src/game/engine.ts';
import { parsePack, type GamePack } from '../src/game/pack.ts';
import { addEvent, loadGame, savePack, startOver, undoLast } from '../src/game/store.ts';
import { migrate } from '../src/schema.ts';
import { openTestDatabase } from './support/nodeSqlite.ts';

/** Invented content only: the owner's game file is private and never belongs in this repository. */
const text = { lore: '', about: '', note: '', plain: 'Plain' };
const raw = {
  format: 'everwilt-game', version: 1, revision: 't', source: 't',
  character: { name: 'Tester', className: 'Baker', subclass: 'Apprentice', race: 'Human', patron: 'Oven' }, levels: { character: 500, aspect: 125 },
  aspects: ['a', 'b', 'c'].map(id => ({ id, name: id.toUpperCase(), domain: id, epithet: '', lore: '', plain: '' })),
  rituals: [
    { ...text, id: 'knead', name: 'Knead', group: 'Day', status: 'ready', difficulty: 200, importance: 700, period: 1, quota: 1, limit: 1, allocation: [['a', 80], ['b', 20]], attunement: true, completion: 'x' },
    { ...text, id: 'scrub', name: 'Scrub', group: 'Week', status: 'trial', difficulty: 500, importance: 800, period: 7, quota: 1, limit: 2, allocation: [['c', 100]], attunement: true, completion: 'x' },
    { ...text, id: 'pour', name: 'Pour', group: 'Day', status: 'ready', difficulty: 100, importance: 400, period: 1, quota: 1, limit: 1, allocation: [['b', 100]], attunement: true, completion: 'x', requires: 'cup' },
    { ...text, id: 'secret', name: 'Secret', group: 'Day', status: 'open' },
  ],
  items: [
    { ...text, id: 'cup', name: 'Cup', category: 'Artifacts', gold: 100, trial: false, consumable: false },
    { ...text, id: 'nap', name: 'Nap', category: 'Consumables', gold: 5, trial: false, consumable: true, effect: 'pause-next-day' },
    { ...text, id: 'myst', name: 'Mystery', category: 'Artifacts', gold: null, trial: false, consumable: false },
  ],
  spells: [], achievements: [], docs: [{ id: 'd', group: 'Lore', title: 'T', text: 'x' }],
};
const pack: GamePack = parsePack(JSON.stringify(raw));
const play = (...ev: GameEvent[]) => replay(pack, ev.map((event, i) => ({ seq: i + 1, event })));
const doIt = (ritual: string): GameEvent => ({ kind: 'perform', ritual });
const close: GameEvent = { kind: 'close' };

test('levels: thresholds are exact and extra XP carries over', () => {
  assert.deepEqual(levelOf(0, 500), { level: 1, into: 0, need: 50_000 });
  assert.equal(levelOf(49_999, 500).level, 1);
  assert.deepEqual(levelOf(50_000, 500), { level: 2, into: 0, need: 100_000 });
  assert.deepEqual(levelOf(150_000, 500), { level: 3, into: 0, need: 150_000 });
  for (let n = 1; n < 400; n++) { const t = 125 * n * (n - 1) / 2 * 100; assert.equal(levelOf(t, 125).level, n); if (n > 1) assert.equal(levelOf(t - 1, 125).level, n - 1); }
});

test('rounding and sharing: halves go up, shares always add up, ties follow Aspect order', () => {
  assert.equal(roundHalfUp(825, 2), 413);
  assert.deepEqual(splitPool(100, [['a', 33], ['b', 33], ['c', 34]], ['a', 'b', 'c']), [['a', 33], ['b', 33], ['c', 34]]);
  assert.deepEqual(splitPool(1, [['b', 50], ['a', 50]], ['a', 'b']), [['b', 0], ['a', 1]]);
  for (let p = 0; p < 500; p++) assert.equal(splitPool(p, [['a', 7], ['b', 20], ['c', 73]], ['a', 'b', 'c']).reduce((n, x) => n + x[1], 0), p);
});

test('a ritual pays difficulty, importance and Aspect shares once per period', () => {
  const s = play(doIt('knead'), doIt('knead'));
  assert.deepEqual([s.xp, s.gold, s.mana, s.aspectXp], [200, 700, 200, { a: 160, b: 40, c: 0 }]);
  assert.deepEqual([s.rituals.knead!.performed, s.rituals.knead!.qualifying], [2, 1]);
  assert.equal(play(doIt('scrub'), doIt('scrub'), doIt('scrub')).xp, 1000);
});

test('attunement: 70% recent, 30% lifetime, and a bonus of at most 10% from the next period', () => {
  assert.equal(percent(attunement([], 1, 1)), 0);
  assert.equal(percent(attunement([1], 1, 1)), 100);
  assert.equal(percent(attunement([...Array(30).fill(0), ...Array(30).fill(1)], 1, 1)), 70 + 15);
  assert.equal(percent(attunement([1, 0, 0, 0, 0], 1, 7)), 0 + 30 / 5);
  const s = play(doIt('knead'), close, doIt('knead'));
  assert.deepEqual([s.xp, s.gold, s.mana], [200 + 220, 1400, 400]);
  assert.equal(rewardFor(pack.rituals[0]!, { difficulty: 250, importance: 0, att: { num: 50, den: 1 } }, ['a', 'b', 'c']).xp, 263); // 2.625
});

test('missing a day lowers attunement and takes nothing away', () => {
  const s = play(doIt('knead'), close, close);
  assert.equal(percent(s.rituals.knead!.att), 50);
  assert.equal(s.xp, 200);
});

test('rest days freeze everything, and a ritual done anyway still pays', () => {
  const s = play(doIt('knead'), close, { kind: 'rest', on: true }, doIt('knead'), close);
  assert.equal(s.day, 3);
  assert.equal(s.rest, false);
  assert.equal(percent(s.rituals.knead!.att), 100);
  assert.deepEqual(s.rituals.knead!.closed, [1]);
  assert.equal(s.xp, 420);
  // The rest performance used up the period's one payout, but the next eligible day still fulfils it.
  const t = replay(pack, [{ kind: 'rest', on: true } as GameEvent, doIt('knead'), close, doIt('knead'), close].map((event, i) => ({ seq: i, event })));
  assert.equal(t.xp, 200);
  assert.deepEqual([t.rituals.knead!.closed, t.rituals.knead!.finished], [[1], 1]);
});

test('weekly periods close after seven eligible days', () => {
  const s = play(doIt('scrub'), ...Array<GameEvent>(6).fill(close));
  assert.equal(s.rituals.scrub!.closed.length, 0);
  assert.deepEqual(play(doIt('scrub'), ...Array<GameEvent>(7).fill(close)).rituals.scrub!.closed, [1]);
});

test('shop: affordable only, no doubles, locked rituals open with their item, unpriced stays unpriced', () => {
  const s = play({ kind: 'grant', gold: 150 }, { kind: 'buy', item: 'cup' }, { kind: 'buy', item: 'cup' }, doIt('pour'));
  assert.deepEqual([s.gold, s.goldEarned, s.owned.cup, s.xp], [5000 + 400, 400, 1, 100]);
  const none = play();
  assert.match(refusal(pack, none, { kind: 'buy', item: 'cup' })!, /100 more Gold/);
  assert.match(refusal(pack, none, { kind: 'buy', item: 'myst' })!, /no price/);
  assert.match(refusal(pack, none, doIt('pour'))!, /Cup/);
  assert.match(refusal(pack, none, doIt('secret'))!, /not decided/);
});

test('a day set aside earns nothing and counts against nothing', () => {
  const s = play({ kind: 'grant', gold: 5 }, { kind: 'buy', item: 'nap' }, { kind: 'use', item: 'nap' }, doIt('knead'), close, doIt('knead'), close);
  assert.deepEqual([s.day, s.xp, s.owned.nap, s.paused], [3, 200, 0, false]);
  assert.deepEqual(s.rituals.knead!.closed, [1]);
});

test('tuning changes later rewards only', () => {
  const s = play(doIt('knead'), { kind: 'tune', ritual: 'knead', difficulty: 1000, importance: 0 }, close, doIt('knead'));
  assert.deepEqual([s.xp, s.gold, s.mana], [200 + 1100, 700, 1200]);
});

test('damaged game files are refused', () => {
  const edit = (f: (r: typeof raw) => void) => { const c = structuredClone(raw); f(c); return JSON.stringify(c); };
  for (const j of ['', '{}', '[]', edit(r => { r.format = 'x'; }), edit(r => { r.version = 2; }), edit(r => { (r.rituals[0] as { allocation: unknown }).allocation = [['a', 80]]; }), edit(r => { r.rituals[1]!.id = 'knead'; }), edit(r => { (r.rituals[2] as { requires: string }).requires = 'nope'; }), edit(r => { r.items[0]!.gold = -1; })]) assert.throws(() => parsePack(j), { name: 'PackError' });
  assert.equal(parseEvent({ kind: 'perform' }), null);
  assert.equal(parseEvent({ kind: 'explode' }), null);
});

test('store: load, play, undo, start over, and a new file keeps progress', async () => {
  const db = openTestDatabase();
  await migrate(db);
  assert.equal(await loadGame(db), null);
  await assert.rejects(addEvent(db, close, 'now'), /game file/);
  await savePack(db, JSON.stringify(raw), 'now');
  await addEvent(db, doIt('knead'), 'now');
  await assert.rejects(addEvent(db, { kind: 'buy', item: 'cup' }, 'now'), /more Gold/);
  assert.equal((await addEvent(db, close, 'now')).state.day, 2);
  await undoLast(db);
  assert.deepEqual([(await loadGame(db))!.state.day, (await loadGame(db))!.state.xp], [1, 200]);
  await savePack(db, JSON.stringify({ ...raw, revision: 'u' }), 'now');
  assert.deepEqual([(await loadGame(db))!.pack.revision, (await loadGame(db))!.state.xp], ['u', 200]);
  await startOver(db);
  assert.equal((await loadGame(db))!.state.xp, 0);
});
