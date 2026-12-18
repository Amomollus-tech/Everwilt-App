import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { SqlDatabase } from '../src/db.ts';
import { getMeta } from '../src/appMeta.ts';
import { migrate } from '../src/schema.ts';
import { serialAdapter } from '../src/sqlAdapter.ts';
import {
  changeLock, clearLockAfterRestore, disableLock, enableLock, FAILURES_KEY, LOCK_KEY, LockPassphraseError, lockStatus,
  LockWaitError, LockWrongError, setLockTimeout, shouldRelock, verifyLock, waitAfter, type LockDeps,
} from '../src/lock/lock.ts';

async function fresh(): Promise<SqlDatabase> {
  const raw = new DatabaseSync(':memory:');
  const db = serialAdapter({
    execAsync: async (sql: string) => { raw.exec(sql); },
    runAsync: async (sql: string, ...p: unknown[]) => { raw.prepare(sql).run(...(p as never[])); return {} as never; },
    getFirstAsync: async (sql: string, ...p: unknown[]) => (raw.prepare(sql).get(...(p as never[])) ?? null) as never,
    getAllAsync: async (sql: string, ...p: unknown[]) => raw.prepare(sql).all(...(p as never[])) as never,
    closeAsync: async () => { raw.close(); },
  } as never);
  await migrate(db);
  return db;
}

let derivations = 0;
const deps: LockDeps = {
  // Stand-in KDF for logic tests (the app uses native Argon2id, self-checked against @noble).
  derive: async (pw, salt, p) => { derivations++; return new Uint8Array(createHash('sha256').update(salt).update(pw).update(`${p.m}/${p.t}/${p.p}`).digest()); },
  randomBytes: async n => new Uint8Array(randomBytes(n)),
};

test('off by default; enabling stores only a salted hash', async () => {
  const db = await fresh();
  assert.deepEqual(await lockStatus(db), { enabled: false, timeoutS: 60 });
  await verifyLock(db, 'anything', 0, deps); // no lock: passes
  await enableLock(db, 'garden-gate', 'garden-gate', deps);
  assert.equal((await lockStatus(db)).enabled, true);
  const stored = (await getMeta(db, LOCK_KEY))!;
  assert.ok(!stored.includes('garden'));
  assert.match(JSON.parse(stored).hash, /^[0-9a-f]{64}$/);
  await verifyLock(db, 'garden-gate', 0, deps);
  // NFC: the composed and decomposed forms are the same passphrase.
  const db2 = await fresh();
  await enableLock(db2, 'caf\u00e9-door', 'caf\u00e9-door', deps);
  await verifyLock(db2, 'cafe\u0301-door', 0, deps);
});

test('new passphrases are checked for length and match', async () => {
  const db = await fresh();
  await assert.rejects(enableLock(db, '12345', '12345', deps), LockPassphraseError);
  await assert.rejects(enableLock(db, 'abcdef', 'abcdeg', deps), /do not match/);
  assert.equal((await lockStatus(db)).enabled, false);
});

test('wrong entries: five free tries, then a growing wait that survives restarts and skips the KDF', async () => {
  const db = await fresh();
  await enableLock(db, 'garden-gate', 'garden-gate', deps);
  let now = 1_000_000;
  for (let i = 1; i <= 5; i++) {
    const e = await verifyLock(db, 'wrong', now, deps).catch(x => x);
    assert.ok(e instanceof LockWrongError && e.waitMs === 0, `try ${i}`);
  }
  const sixth0 = await verifyLock(db, 'wrong', now, deps).catch(x => x);
  assert.ok(sixth0 instanceof LockWrongError && sixth0.waitMs === 30_000, 'wait starts after five free tries');
  const before = derivations;
  const waiting = await verifyLock(db, 'garden-gate', now + 1_000, deps).catch(x => x);
  assert.ok(waiting instanceof LockWaitError && waiting.waitMs === 29_000);
  assert.equal(derivations, before, 'no derivation while waiting');
  now += 30_000;
  const seventh = await verifyLock(db, 'wrong', now, deps).catch(x => x);
  assert.equal((seventh as LockWrongError).waitMs, 60_000);
  now += 60_000;
  await verifyLock(db, 'garden-gate', now, deps); // right passphrase after the wait
  assert.deepEqual(JSON.parse((await getMeta(db, FAILURES_KEY))!), { count: 0, untilMs: 0 });
  assert.equal(waitAfter(30), 3_600_000);
});

test('a check interrupted mid-derivation still counts as a try', async () => {
  const db = await fresh();
  await enableLock(db, 'garden-gate', 'garden-gate', deps);
  const crashing: LockDeps = { ...deps, derive: async () => { throw new Error('killed'); } };
  await assert.rejects(verifyLock(db, 'guess', 0, crashing), /killed/);
  assert.equal(JSON.parse((await getMeta(db, FAILURES_KEY))!).count, 1);
});

test('an unreadable failure counter fails safe', async () => {
  const db = await fresh();
  await enableLock(db, 'garden-gate', 'garden-gate', deps);
  await db.run('UPDATE app_meta SET value = ? WHERE key = ?', 'garbage', FAILURES_KEY);
  const e = await verifyLock(db, 'garden-gate', 1000, deps).catch(x => x);
  assert.ok(e instanceof LockWaitError && e.waitMs === 30_000, 'a corrupt counter means an active wait (G12 #1)');
});

test('change and turn off both need the current passphrase', async () => {
  const db = await fresh();
  await enableLock(db, 'garden-gate', 'garden-gate', deps);
  await assert.rejects(changeLock(db, 'nope', 'new-pass-1', 'new-pass-1', 0, deps), LockWrongError);
  await changeLock(db, 'garden-gate', 'new-pass-1', 'new-pass-1', 0, deps);
  await assert.rejects(verifyLock(db, 'garden-gate', 0, deps), LockWrongError);
  await verifyLock(db, 'new-pass-1', 0, deps);
  await assert.rejects(disableLock(db, 'garden-gate', 0, deps), LockWrongError);
  await disableLock(db, 'new-pass-1', 0, deps);
  assert.equal((await lockStatus(db)).enabled, false);
  assert.equal(await getMeta(db, FAILURES_KEY), null);
});

test('timeout setting and relock rule', async () => {
  const db = await fresh();
  await setLockTimeout(db, 300);
  assert.equal((await lockStatus(db)).timeoutS, 300);
  await assert.rejects(setLockTimeout(db, 7 as never));
  assert.equal(shouldRelock(true, 0, 0), true);
  assert.equal(shouldRelock(true, 60, 59_999), false);
  assert.equal(shouldRelock(true, 60, 60_000), true);
  assert.equal(shouldRelock(false, 0, 1e9), false);
});

test('clearing after a restore removes the lock', async () => {
  const db = await fresh();
  await enableLock(db, 'garden-gate', 'garden-gate', deps);
  await clearLockAfterRestore(db);
  assert.equal((await lockStatus(db)).enabled, false);
});
