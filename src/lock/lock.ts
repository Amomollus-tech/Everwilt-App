/**
 * Optional app lock (C2 decision 1: owner-enabled, off by default).
 *
 * The lock is an access gate in front of the UI. It does not encrypt anything
 * itself: the data is already encrypted at rest with a device-held key. The
 * passphrase is stored only as an Argon2id hash inside the encrypted database.
 *
 * There is no reset service. A forgotten lock passphrase can be cleared only by
 * restoring a backup (which needs that backup's own passphrase) and replaces the
 * current data with the backup's — never by bypassing the check.
 *
 * Repeated wrong entries add a wait that survives restarts.
 */
import { getMeta, setMeta } from '../appMeta.ts';
import type { SqlDatabase } from '../db.ts';

export const LOCK_KEY = 'app_lock_v1';
export const FAILURES_KEY = 'app_lock_failures_v1';
export const TIMEOUT_KEY = 'app_lock_timeout_s';
export const MIN_LOCK_PASSPHRASE = 6;
export const MAX_LOCK_PASSPHRASE = 256;
/** Seconds in the background before the app locks again. 0 = as soon as it leaves the screen. */
export const LOCK_TIMEOUTS = [0, 60, 300, 900] as const;
export type LockTimeout = (typeof LOCK_TIMEOUTS)[number];
export const DEFAULT_TIMEOUT: LockTimeout = 60;
export const FREE_ATTEMPTS = 5;
const FIRST_WAIT_MS = 30_000;
const MAX_WAIT_MS = 60 * 60_000;
export const LOCK_KDF = { m: 19456, t: 2, p: 1 } as const;

export type LockDeps = {
  derive: (password: Uint8Array, salt: Uint8Array, p: { m: number; t: number; p: number }) => Promise<Uint8Array>;
  randomBytes: (n: number) => Promise<Uint8Array>;
};

type LockRecord = { v: 1; m: number; t: number; p: number; salt: string; hash: string };
type Failures = { count: number; untilMs: number };

export class LockPassphraseError extends Error {
  constructor(msg: string) { super(msg); this.name = 'LockPassphraseError'; }
}
export class LockWrongError extends Error {
  readonly waitMs: number;
  constructor(waitMs: number) {
    super(waitMs > 0 ? 'That passphrase is not right. Wait before trying again.' : 'That passphrase is not right.');
    this.name = 'LockWrongError';
    this.waitMs = waitMs;
  }
}
export class LockWaitError extends Error {
  readonly waitMs: number;
  constructor(waitMs: number) { super('Too many wrong tries. Wait before trying again.'); this.name = 'LockWaitError'; this.waitMs = waitMs; }
}

const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], h => parseInt(h, 16));

function encode(pass: string): Uint8Array {
  return new TextEncoder().encode(pass.normalize('NFC'));
}

/** Wait after `count` consecutive wrong entries: none for the first five, then 30 s doubling to 1 h (G12 #5). */
export function waitAfter(count: number): number {
  if (count <= FREE_ATTEMPTS) return 0;
  return Math.min(MAX_WAIT_MS, FIRST_WAIT_MS * 2 ** (count - FREE_ATTEMPTS - 1));
}

export function validateNewPassphrase(pass: string, confirm: string): void {
  const n = [...pass.normalize('NFC')].length;
  if (n < MIN_LOCK_PASSPHRASE) throw new LockPassphraseError(`Use at least ${MIN_LOCK_PASSPHRASE} characters.`);
  if (n > MAX_LOCK_PASSPHRASE) throw new LockPassphraseError(`Use at most ${MAX_LOCK_PASSPHRASE} characters.`);
  if (pass !== confirm) throw new LockPassphraseError('The two entries do not match.');
}

function parseRecord(raw: string | null): LockRecord | null {
  if (raw === null) return null;
  const r = JSON.parse(raw) as LockRecord;
  if (r?.v !== 1 || !/^[0-9a-f]{32}$/.test(r.salt) || !/^[0-9a-f]{64}$/.test(r.hash)
    || !Number.isInteger(r.m) || !Number.isInteger(r.t) || !Number.isInteger(r.p)) throw new Error('Lock record is invalid');
  return r;
}

function parseFailures(raw: string | null, nowMs: number): Failures {
  if (raw === null) return { count: 0, untilMs: 0 };
  try {
    const f = JSON.parse(raw) as Failures;
    if (Number.isInteger(f.count) && f.count >= 0 && Number.isFinite(f.untilMs)) return f;
  } catch { /* fall through */ }
  // Unreadable counter: fail safe with an active wait, not just a high count (G12 #1).
  return { count: FREE_ATTEMPTS + 1, untilMs: nowMs + FIRST_WAIT_MS };
}

export async function lockStatus(db: SqlDatabase): Promise<{ enabled: boolean; timeoutS: LockTimeout }> {
  const enabled = (await getMeta(db, LOCK_KEY)) !== null;
  const raw = await getMeta(db, TIMEOUT_KEY);
  const t = raw === null ? NaN : Number(raw); // Number(null) would be 0, i.e. "lock immediately"
  const timeoutS = (LOCK_TIMEOUTS as readonly number[]).includes(t) ? (t as LockTimeout) : DEFAULT_TIMEOUT;
  return { enabled, timeoutS };
}

export async function setLockTimeout(db: SqlDatabase, t: LockTimeout): Promise<void> {
  if (!(LOCK_TIMEOUTS as readonly number[]).includes(t)) throw new Error('Invalid timeout');
  await setMeta(db, TIMEOUT_KEY, String(t));
}

async function hashRecord(pass: string, deps: LockDeps): Promise<LockRecord> {
  const salt = await deps.randomBytes(16);
  const hash = await deps.derive(encode(pass), salt, LOCK_KDF);
  return { v: 1, ...LOCK_KDF, salt: hex(salt), hash: hex(hash) };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}

/**
 * Checks a passphrase, enforcing the wait after repeated failures. Throws
 * LockWaitError (no derivation attempted) or LockWrongError; resolves on success.
 */
export async function verifyLock(db: SqlDatabase, pass: string, nowMs: number, deps: LockDeps): Promise<void> {
  const rec = parseRecord(await getMeta(db, LOCK_KEY));
  if (!rec) return; // no lock set
  const f = parseFailures(await getMeta(db, FAILURES_KEY), nowMs);
  if (nowMs < f.untilMs) throw new LockWaitError(f.untilMs - nowMs);
  // Record the attempt before deriving, so killing the app mid-check still counts it.
  const pending = { count: f.count + 1, untilMs: nowMs + waitAfter(f.count + 1) };
  await setMeta(db, FAILURES_KEY, JSON.stringify(pending));
  const got = await deps.derive(encode(pass), unhex(rec.salt), { m: rec.m, t: rec.t, p: rec.p });
  if (!sameBytes(got, unhex(rec.hash))) throw new LockWrongError(waitAfter(pending.count));
  await setMeta(db, FAILURES_KEY, JSON.stringify({ count: 0, untilMs: 0 }));
}

export async function enableLock(db: SqlDatabase, pass: string, confirm: string, deps: LockDeps): Promise<void> {
  validateNewPassphrase(pass, confirm);
  if ((await getMeta(db, LOCK_KEY)) !== null) throw new Error('The app lock is already on');
  const rec = await hashRecord(pass, deps);
  await db.transaction(async tx => {
    await setMeta(tx, LOCK_KEY, JSON.stringify(rec));
    await setMeta(tx, FAILURES_KEY, JSON.stringify({ count: 0, untilMs: 0 }));
  });
}

export async function changeLock(db: SqlDatabase, current: string, next: string, confirm: string, nowMs: number, deps: LockDeps): Promise<void> {
  validateNewPassphrase(next, confirm);
  await verifyLock(db, current, nowMs, deps);
  const rec = await hashRecord(next, deps);
  await setMeta(db, LOCK_KEY, JSON.stringify(rec));
}

export async function disableLock(db: SqlDatabase, current: string, nowMs: number, deps: LockDeps): Promise<void> {
  await verifyLock(db, current, nowMs, deps);
  await db.transaction(async tx => {
    await tx.run('DELETE FROM app_meta WHERE key IN (?, ?)', LOCK_KEY, FAILURES_KEY);
  });
}

/** Only after a verified restore from the lock screen's "forgot passphrase" path. */
export async function clearLockAfterRestore(dbOrPromise: SqlDatabase | Promise<SqlDatabase>): Promise<void> {
  const db = await dbOrPromise;
  await db.run('DELETE FROM app_meta WHERE key IN (?, ?)', LOCK_KEY, FAILURES_KEY);
}

/** Whether returning to the app after `awayMs` in the background should lock it. */
export function shouldRelock(enabled: boolean, timeoutS: LockTimeout, awayMs: number): boolean {
  return enabled && awayMs >= timeoutS * 1000;
}
