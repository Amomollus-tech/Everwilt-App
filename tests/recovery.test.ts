import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DB_FILES, finishRecovery, pendingRecovery, recoveryId, setAsidePartial, setAsideUnreadable, type KeyStore, type RecoveryFiles } from '../src/recovery.ts';

const KEY = 'everwilt.db.key.v1';
class Crash extends Error {}

/** In-memory files + keys; `failAt` throws before the Nth mutating operation. */
function world(initial: Record<string, string>, key: string | null) {
  const files = new Map(Object.entries(initial));
  const keys = new Map<string, string>(key === null ? [] : [[KEY, key]]);
  let marker: string | null = null;
  let ops = 0;
  let failAt = Infinity;
  const step = () => { if (++ops === failAt) throw new Crash(`crash at op ${ops}`); };
  const fs: RecoveryFiles = {
    exists: async n => files.has(n),
    move: async (a, b) => { step(); const v = files.get(a)!; files.delete(a); files.set(b, v); },
    readMarker: async () => marker,
    writeMarker: async j => { step(); marker = j; },
    deleteMarker: async () => { step(); marker = null; },
  };
  const ks: KeyStore = {
    get: async id => keys.get(id) ?? null,
    set: async (id, v) => { step(); keys.set(id, v); },
    delete: async id => { step(); keys.delete(id); },
  };
  return { fs, ks, files, keys, crashAt: (n: number) => { ops = 0; failAt = n; }, noCrash: () => { failAt = Infinity; } };
}

const ORIGINAL = { 'everwilt.db': 'MAIN', 'everwilt.db-wal': 'WAL' };
const ID = '20261218120000-0a1b2c3d';

function assertNothingLost(w: ReturnType<typeof world>, key: string | null) {
  // Every original byte exists exactly once, either in place or under the recovery name.
  for (const [name, content] of Object.entries(ORIGINAL)) {
    const aside = name.replace('everwilt.db', `everwilt.db.unreadable-${ID}`);
    const copies = [w.files.get(name), w.files.get(aside)].filter(v => v !== undefined);
    assert.deepEqual(copies, [content], `${name} split or lost`);
  }
  if (key !== null) assert.ok(w.keys.get(KEY) === key || w.keys.get(`${KEY}.unreadable-${ID}`) === key, 'key lost');
}

for (const key of ['K1', null]) {
  test(`set-aside survives a crash at every step and resumes (key ${key ? 'present' : 'missing'})`, async () => {
    // Count the mutating operations of a clean run.
    let total = 0;
    const counter = world(ORIGINAL, key);
    for (const [obj, names] of [[counter.fs, ['move', 'writeMarker', 'deleteMarker']], [counter.ks, ['set', 'delete']]] as const) {
      for (const name of names) {
        const o = obj as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
        const orig = o[name]!;
        o[name] = async (...a) => { total++; return orig(...a); };
      }
    }
    await setAsideUnreadable(counter.fs, counter.ks, KEY, () => ID);
    assert.ok(total >= 5);

    for (let n = 1; n <= total; n++) {
      const w = world(ORIGINAL, key);
      w.crashAt(n);
      await assert.rejects(setAsideUnreadable(w.fs, w.ks, KEY, () => ID), Crash);
      assertNothingLost(w, key);
      if (n > 1) assert.notEqual(await pendingRecovery(w.fs), null, 'marker must exist after any interruption past step 1');
      w.noCrash();
      const m = await setAsideUnreadable(w.fs, w.ks, KEY, () => ID);
      assert.equal(m.id, ID);
      assert.equal(m.phase, 'set-aside');
      assert.equal(w.files.has('everwilt.db'), false);
      assert.equal(w.files.get(`everwilt.db.unreadable-${ID}`), 'MAIN');
      assert.equal(w.files.get(`everwilt.db.unreadable-${ID}-wal`), 'WAL');
      assert.equal(w.keys.get(KEY), undefined, 'active key reference removed only at the end');
      if (key) assert.equal(w.keys.get(`${KEY}.unreadable-${ID}`), key);
    }
  });
}

test('marker is written before anything moves (crash at op 1 leaves everything in place)', async () => {
  const w = world(ORIGINAL, 'K1');
  w.crashAt(1);
  await assert.rejects(setAsideUnreadable(w.fs, w.ks, KEY, () => ID), Crash);
  assert.equal(w.files.get('everwilt.db'), 'MAIN');
  assert.equal(w.keys.get(KEY), 'K1');
  assert.equal(await pendingRecovery(w.fs), null);
});

test('a partial database from an interrupted restore is moved aside, never deleted; then finish clears the marker', async () => {
  const w = world(ORIGINAL, 'K1');
  await setAsideUnreadable(w.fs, w.ks, KEY, () => ID);
  w.files.set('everwilt.db', 'PARTIAL');
  w.keys.set(KEY, 'K2');
  await setAsidePartial(w.fs, w.ks, KEY);
  assert.equal(w.files.get(`everwilt.db.partial-${ID}-1`), 'PARTIAL');
  assert.equal(w.keys.get(`${KEY}.partial-${ID}-1`), 'K2');
  assert.equal(w.files.has('everwilt.db'), false);
  assert.equal(w.files.get(`everwilt.db.unreadable-${ID}`), 'MAIN');
  await finishRecovery(w.fs);
  assert.equal(await pendingRecovery(w.fs), null);
});

test('finishing before set-aside completes is refused; corrupt markers are refused', async () => {
  const w = world(ORIGINAL, 'K1');
  await w.fs.writeMarker(JSON.stringify({ v: 1, id: ID, phase: 'moving', moved: [], partials: 0 }));
  await assert.rejects(finishRecovery(w.fs), /not complete/);
  await w.fs.writeMarker('{oops');
  await assert.rejects(pendingRecovery(w.fs), /unreadable/);
  await w.fs.writeMarker(JSON.stringify({ v: 1, id: '../etc', phase: 'set-aside', moved: [], partials: 0 }));
  await assert.rejects(pendingRecovery(w.fs), /invalid/);
});

test('recovery ids are unique per call and well-formed', () => {
  const a = recoveryId(new Date('2026-12-18T12:00:00Z'), '0a1b2c3d');
  assert.equal(a, ID);
  assert.throws(() => recoveryId(new Date(), 'xyz'));
  assert.deepEqual([...DB_FILES], ['everwilt.db', 'everwilt.db-wal', 'everwilt.db-shm', 'everwilt.db-journal']);
});

test('a verified restore survives a crash before the marker is removed (G11 #3)', async () => {
  const { finishRecovery, setAsideUnreadable: aside } = await import('../src/recovery.ts');
  const w = world({ 'everwilt.db': 'MAIN' }, 'K1');
  await aside(w.fs, w.ks, KEY, () => ID);
  w.files.set('everwilt.db', 'RESTORED'); // restore wrote and verified the new DB
  const del = w.fs.deleteMarker;
  w.fs.deleteMarker = async () => { throw new Crash('crash before marker delete'); };
  await assert.rejects(finishRecovery(w.fs), Crash);
  w.fs.deleteMarker = del;
  assert.equal((await pendingRecovery(w.fs))?.phase, 'verified');
  // A new set-aside must not treat the verified DB as unreadable or partial.
  await assert.rejects(aside(w.fs, w.ks, KEY, () => ID), /finished/);
  await assert.rejects(setAsidePartial(w.fs, w.ks, KEY), /No recovery in progress/);
  await finishRecovery(w.fs);
  assert.equal(await pendingRecovery(w.fs), null);
  assert.equal(w.files.get('everwilt.db'), 'RESTORED');
});
