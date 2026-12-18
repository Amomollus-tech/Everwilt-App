/**
 * Crash-safe, resumable "set aside unreadable data" for recovery restore
 * (review finding R5 #1). Pure logic over injected ports so every step can be
 * fault-injected in tests.
 *
 * Invariants:
 * - Nothing is ever deleted except the *active* key reference, and only after
 *   its value is preserved under a recovery name and all files have moved.
 * - A durable marker records progress; any step can be interrupted and resumed.
 * - While a marker exists, normal startup must refuse to create a database.
 */

export interface RecoveryFiles {
  exists(name: string): Promise<boolean>;
  move(from: string, to: string): Promise<void>;
  readMarker(): Promise<string | null>;
  writeMarker(json: string): Promise<void>;
  deleteMarker(): Promise<void>;
}

export interface KeyStore {
  get(id: string): Promise<string | null>;
  set(id: string, value: string): Promise<void>;
  delete(id: string): Promise<void>;
}

export type RecoveryPhase = 'started' | 'key-preserved' | 'moving' | 'set-aside' | 'verified';
export type RecoveryMarker = { v: 1; id: string; phase: RecoveryPhase; moved: string[]; partials: number };

export const DB_FILES = ['everwilt.db', 'everwilt.db-wal', 'everwilt.db-shm', 'everwilt.db-journal'] as const;

export class RecoveryInProgressError extends Error {
  constructor() { super('A restore was interrupted and must be finished'); this.name = 'RecoveryInProgressError'; }
}
export class RecoveryConflictError extends Error {
  constructor(msg: string) { super(msg); this.name = 'RecoveryConflictError'; }
}

const asideName = (file: string, tag: string) => file.replace('everwilt.db', `everwilt.db.${tag}`);

export function parseMarker(json: string | null): RecoveryMarker | null {
  if (json === null) return null;
  let m: unknown;
  try { m = JSON.parse(json); } catch { throw new RecoveryConflictError('Recovery marker is unreadable'); }
  const o = m as Record<string, unknown>;
  if (!o || o.v !== 1 || typeof o.id !== 'string' || !/^[0-9]{14}-[0-9a-f]{8}$/.test(o.id)
    || !['started', 'key-preserved', 'moving', 'set-aside', 'verified'].includes(o.phase as string)
    || !Array.isArray(o.moved) || !Number.isInteger(o.partials)) throw new RecoveryConflictError('Recovery marker is invalid');
  return o as unknown as RecoveryMarker;
}

export async function pendingRecovery(fs: RecoveryFiles): Promise<RecoveryMarker | null> {
  return parseMarker(await fs.readMarker());
}

/** Moves one set of database files aside under `tag`, preserving its key first. */
async function moveSetAside(fs: RecoveryFiles, keys: KeyStore, keyId: string, tag: string): Promise<string[]> {
  const value = await keys.get(keyId);
  if (value !== null) {
    await keys.set(`${keyId}.${tag}`, value);
    if ((await keys.get(`${keyId}.${tag}`)) !== value) throw new RecoveryConflictError('Could not preserve the key');
  }
  const moved: string[] = [];
  for (const f of DB_FILES) {
    const to = asideName(f, tag);
    if (await fs.exists(f)) {
      if (await fs.exists(to)) throw new RecoveryConflictError(`Recovery target already exists: ${to}`);
      await fs.move(f, to);
    }
    if (await fs.exists(to)) moved.push(to);
  }
  if (await fs.exists(DB_FILES[0])) throw new RecoveryConflictError('Database file is still present after moving it aside');
  if (value !== null) await keys.delete(keyId);
  return moved;
}

/**
 * Starts or resumes setting aside the unreadable database. Safe to call again
 * after any interruption. Returns the marker in phase 'set-aside'.
 */
export async function setAsideUnreadable(fs: RecoveryFiles, keys: KeyStore, keyId: string, newId: () => string): Promise<RecoveryMarker> {
  let m = await pendingRecovery(fs);
  if (m?.phase === 'verified') throw new RecoveryConflictError('The previous restore finished; reopen the app');
  if (!m) {
    m = { v: 1, id: newId(), phase: 'started', moved: [], partials: 0 };
    await fs.writeMarker(JSON.stringify(m));
  }
  const save = async () => fs.writeMarker(JSON.stringify(m));
  if (m.phase === 'started') {
    const value = await keys.get(keyId);
    if (value !== null) {
      await keys.set(`${keyId}.unreadable-${m.id}`, value);
      if ((await keys.get(`${keyId}.unreadable-${m.id}`)) !== value) throw new RecoveryConflictError('Could not preserve the key');
    }
    m.phase = 'key-preserved';
    await save();
  }
  if (m.phase === 'key-preserved' || m.phase === 'moving') {
    m.phase = 'moving';
    await save();
    for (const f of DB_FILES) {
      const to = asideName(f, `unreadable-${m.id}`);
      if (await fs.exists(f)) {
        if (await fs.exists(to)) throw new RecoveryConflictError(`Recovery target already exists: ${to}`);
        await fs.move(f, to);
      }
      if ((await fs.exists(to)) && !m.moved.includes(to)) { m.moved.push(to); await save(); }
    }
    if (await fs.exists(DB_FILES[0])) throw new RecoveryConflictError('Database file is still present after moving it aside');
    m.phase = 'set-aside';
    await save();
  }
  // Only now may the active key reference go (its value is preserved above).
  const preserved = await keys.get(`${keyId}.unreadable-${m.id}`);
  const active = await keys.get(keyId);
  if (active !== null && preserved === active) await keys.delete(keyId);
  return m;
}

/**
 * Before retrying a restore after an interrupted one: a fresh database created by
 * the failed attempt is moved aside too (never deleted).
 */
export async function setAsidePartial(fs: RecoveryFiles, keys: KeyStore, keyId: string): Promise<void> {
  const m = await pendingRecovery(fs);
  if (!m || m.phase !== 'set-aside') throw new RecoveryConflictError('No recovery in progress');
  if (!(await fs.exists(DB_FILES[0]))) return;
  m.partials += 1;
  await fs.writeMarker(JSON.stringify(m));
  await moveSetAside(fs, keys, keyId, `partial-${m.id}-${m.partials}`);
}

/**
 * Called only after the restored database has been verified. Records 'verified'
 * first, so a crash before the marker is removed keeps the good restore: the
 * next launch just finishes (Grok G11 #3) instead of setting it aside.
 */
export async function finishRecovery(fs: RecoveryFiles): Promise<void> {
  const m = await pendingRecovery(fs);
  if (!m) return;
  if (m.phase !== 'set-aside' && m.phase !== 'verified') throw new RecoveryConflictError('Recovery is not complete');
  if (m.phase === 'set-aside') await fs.writeMarker(JSON.stringify({ ...m, phase: 'verified' }));
  await fs.deleteMarker();
}

export function recoveryId(now: Date, randomHex8: string): string {
  if (!/^[0-9a-f]{8}$/.test(randomHex8)) throw new Error('random id must be 8 hex chars');
  return `${now.toISOString().replace(/[^0-9]/g, '').slice(0, 14)}-${randomHex8}`;
}
