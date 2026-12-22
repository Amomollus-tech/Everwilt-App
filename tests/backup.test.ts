import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  BackupError,
  DEFAULT_KDF,
  MAGIC,
  MAX_FILE,
  decryptBackup,
  encryptBackup,
  parseContainer,
  type DeriveKey,
  type KdfPolicy,
} from '../src/backupFormat.ts';
import { applySnapshot, buildSnapshot, createBackupFile, openBackupFile, parseSnapshot, RECORD_SCHEMA_VERSION, type Snapshot } from '../src/backupData.ts';
import { defaults, encodePreferences, move, toggle } from '../src/preferences.ts';
import { readPreferences, writePreferences } from '../src/preferencesStore.ts';
import { migrate } from '../src/schema.ts';
import { openTestDatabase } from './support/nodeSqlite.ts';

// Light Argon2id settings keep the suite fast; one test below uses the real defaults.
const TEST_POLICY: KdfPolicy = { minM: 64, maxM: 262144, minT: 1, maxT: 10, maxP: 4 };
const TEST_KDF = { m: 64, t: 1, p: 1 };
const random = (n: number) => new Uint8Array(randomBytes(n));
const deps = { random, policy: TEST_POLICY, kdf: TEST_KDF };
const PASS = 'correct horse battery staple';
const meta = () => ({ appVersion: '0.1.0', exportId: Buffer.from(random(16)).toString('hex'), exportedAt: new Date().toISOString() });
const neverDerive: DeriveKey = async () => { throw new Error('KDF must not run for this input'); };

async function code(p: Promise<unknown>): Promise<string> {
  try { await p; } catch (e) { if (e instanceof BackupError) return e.code; throw e; }
  return 'no-error';
}

async function seeded() {
  const db = openTestDatabase();
  await migrate(db);
  await writePreferences(db, move(toggle(defaults(), 'library'), 'overview', -1));
  return db;
}

test('B01 export then restore reproduces the data exactly', async () => {
  const src = await seeded();
  const { bytes, snapshot } = await createBackupFile(src, PASS, meta(), deps);
  assert.ok(MAGIC.every((b, i) => bytes[i] === b));
  const dst = openTestDatabase();
  await migrate(dst);
  const opened = await openBackupFile(bytes, PASS, deps);
  assert.deepEqual(opened, snapshot);
  await applySnapshot(dst, opened);
  assert.deepEqual(await readPreferences(dst), await readPreferences(src));
});

test('B02 wrong passphrase is rejected and current data is unchanged', async () => {
  const src = await seeded();
  const { bytes } = await createBackupFile(src, PASS, meta(), deps);
  const dst = openTestDatabase();
  await migrate(dst);
  await writePreferences(dst, defaults());
  assert.equal(await code(openBackupFile(bytes, 'correct horse battery stapl3', deps)), 'wrong-passphrase-or-damaged');
  assert.deepEqual(await readPreferences(dst), defaults());
});

test('B03 any modified ciphertext byte fails authentication', async () => {
  const { bytes } = await createBackupFile(await seeded(), PASS, meta(), deps);
  const headerEnd = parseContainer(bytes, TEST_POLICY).aad.length;
  for (const i of [headerEnd, Math.floor((headerEnd + bytes.length) / 2), bytes.length - 1]) {
    const bad = bytes.slice();
    bad[i] ^= 0x01;
    assert.equal(await code(openBackupFile(bad, PASS, deps)), 'wrong-passphrase-or-damaged');
  }
});

test('B04 modified header fields are detected', async () => {
  const { bytes } = await createBackupFile(await seeded(), PASS, meta(), deps);
  // Edit only the JSON header (after MAGIC + 4-byte length), keeping its length.
  const text = new TextDecoder().decode(bytes.subarray(12, parseContainer(bytes, TEST_POLICY).aad.length));
  const swapped = text.replace('"t":1', '"t":2'); // same length, still within policy
  assert.notEqual(swapped, text);
  assert.equal(swapped.length, text.length);
  const bad = bytes.slice();
  bad.set(new TextEncoder().encode(swapped), 12);
  assert.equal(parseContainer(bad, TEST_POLICY).header.kdf.t, 2); // parses fine; only authentication can catch it
  assert.equal(await code(openBackupFile(bad, PASS, deps)), 'wrong-passphrase-or-damaged');
});

test('B05 truncated files are rejected', async () => {
  const { bytes } = await createBackupFile(await seeded(), PASS, meta(), deps);
  for (const n of [0, 4, 8, 11, 20, parseContainer(bytes, TEST_POLICY).aad.length + 5, bytes.length - 1]) {
    const c = await code(openBackupFile(bytes.slice(0, n), PASS, deps));
    assert.ok(['not-a-backup', 'truncated', 'bad-parameters', 'wrong-passphrase-or-damaged'].includes(c), `${n}: ${c}`);
  }
});

function rewriteHeader(bytes: Uint8Array, edit: (h: Record<string, any>) => void): Uint8Array {
  const { aad, ciphertext } = parseContainer(bytes, TEST_POLICY);
  const h = JSON.parse(new TextDecoder().decode(aad.subarray(12)));
  edit(h);
  const hb = new TextEncoder().encode(JSON.stringify(h));
  const out = new Uint8Array(12 + hb.length + ciphertext.length);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(8, hb.length, false);
  out.set(hb, 12);
  out.set(ciphertext, 12 + hb.length);
  return out;
}

test('B06 unknown format version or algorithm is refused before key derivation', async () => {
  const { bytes } = await createBackupFile(await seeded(), PASS, meta(), deps);
  const opts = { policy: TEST_POLICY, derive: neverDerive };
  assert.equal(await code(decryptBackup(rewriteHeader(bytes, h => { h.version = 2; }), PASS, opts)), 'unsupported-version');
  assert.equal(await code(decryptBackup(rewriteHeader(bytes, h => { h.kdf.alg = 'pbkdf2'; }), PASS, opts)), 'unsupported-algorithm');
  assert.equal(await code(decryptBackup(rewriteHeader(bytes, h => { h.aead.alg = 'aes-256-gcm'; }), PASS, opts)), 'unsupported-algorithm');
  assert.equal(await code(decryptBackup(rewriteHeader(bytes, h => { h.format = 'other'; }), PASS, opts)), 'not-a-backup');
});

test('B07 backup from a newer record schema is refused', async () => {
  const snap: Snapshot = { ...(await buildSnapshot(await seeded(), meta())), recordSchemaVersion: RECORD_SCHEMA_VERSION + 1 };
  const bytes = await encryptBackup(new TextEncoder().encode(JSON.stringify(snap)), PASS, deps);
  assert.equal(await code(openBackupFile(bytes, PASS, deps)), 'newer-records');
});

test('B09 invalid or inconsistent contents are refused', async () => {
  const base = await buildSnapshot(await seeded(), meta());
  const variants: unknown[] = [
    { ...base, data: { preferences: '{"order":["unknown"],"hidden":[]}' } },
    { ...base, counts: { preferences: 0 } },
    { ...base, data: { preferences: 42 } },
    { ...base, kind: 'something-else' },
    { ...base, exportedAt: 'yesterday' },
    [],
  ];
  for (const v of variants) assert.equal(await code(Promise.resolve().then(() => parseSnapshot(new TextEncoder().encode(JSON.stringify(v))))), 'invalid-contents');
  assert.equal(await code(Promise.resolve().then(() => parseSnapshot(new Uint8Array([0xff, 0xfe])))), 'invalid-contents');
});

test('B10 a failing restore rolls back and keeps current data', async () => {
  const dst = await seeded();
  const before = await readPreferences(dst);
  const empty = openTestDatabase();
  await migrate(empty);
  const snap = await buildSnapshot(empty, meta()); // no preferences row
  assert.equal(snap.counts.preferences, 0);
  await assert.rejects(applySnapshot(dst, { ...snap, counts: { ...snap.counts, preferences: 1 } }), /verification failed/);
  assert.deepEqual(await readPreferences(dst), before);
});

test('B12/B24 opening a backup never changes current data', async () => {
  const src = await seeded();
  const { bytes } = await createBackupFile(src, PASS, meta(), deps);
  const dst = openTestDatabase();
  await migrate(dst);
  await writePreferences(dst, defaults());
  await openBackupFile(bytes, PASS, deps);
  assert.deepEqual(await readPreferences(dst), defaults());
});

test('B20 hostile sizes and key-derivation settings are rejected cheaply', async () => {
  const { bytes } = await createBackupFile(await seeded(), PASS, meta(), deps);
  const opts = { policy: TEST_POLICY, derive: neverDerive };
  assert.equal(await code(decryptBackup(rewriteHeader(bytes, h => { h.kdf.m = 4_000_000; }), PASS, opts)), 'bad-parameters');
  assert.equal(await code(decryptBackup(rewriteHeader(bytes, h => { h.kdf.t = 1000; }), PASS, opts)), 'bad-parameters');
  assert.equal(await code(decryptBackup(rewriteHeader(bytes, h => { h.kdf.p = 64; }), PASS, opts)), 'bad-parameters');
  assert.equal(await code(decryptBackup(rewriteHeader(bytes, h => { h.kdf.salt = 'AA=='; }), PASS, opts)), 'bad-parameters');
  assert.equal(await code(decryptBackup(rewriteHeader(bytes, h => { h.aead.nonce = 'AAAA'; }), PASS, opts)), 'bad-parameters');
  assert.equal(await code(decryptBackup(rewriteHeader(bytes, h => { h.pad = 'x'.repeat(5000); }), PASS, opts)), 'bad-parameters');
  const huge = new Uint8Array(MAX_FILE + 1);
  huge.set(MAGIC, 0);
  assert.equal(await code(decryptBackup(huge, PASS, opts)), 'too-large');
  assert.equal(await code(decryptBackup(random(200), PASS, opts)), 'not-a-backup');
});

test('B22 snapshot is consistent with concurrent writes', async () => {
  const db = await seeded();
  const write = writePreferences(db, defaults());
  const snap = await buildSnapshot(db, meta());
  await write;
  assert.deepEqual(parseSnapshot(new TextEncoder().encode(JSON.stringify(snap))).data.preferences, encodePreferences(defaults()));
});

test('weak passphrases are refused; Unicode forms are normalized', async () => {
  const db = await seeded();
  assert.equal(await code(createBackupFile(db, 'short', meta(), deps)), 'weak-passphrase');
  const composed = 'caf\u00e9 garden notes';
  const decomposed = 'cafe\u0301 garden notes';
  const { bytes } = await createBackupFile(db, composed, meta(), deps);
  await openBackupFile(bytes, decomposed, deps);
});

test('real default settings round-trip, and the default policy rejects weak files', async () => {
  const db = await seeded();
  const { bytes } = await createBackupFile(db, PASS, meta(), { random, kdf: DEFAULT_KDF });
  await openBackupFile(bytes, PASS);
  const weak = (await createBackupFile(db, PASS, meta(), deps)).bytes;
  assert.equal(await code(openBackupFile(weak, PASS)), 'bad-parameters');
});

test('C16-H: a records v7 backup (six-field Wiltglass settings) still verifies and restores with its accent', async () => {
  const { canonicalData, dataDigest } = await import('../src/backupData.ts');
  const { DEFAULT_SETTINGS } = await import('../src/wiltglass/model.ts');
  const base = await buildSnapshot(await seeded(), meta());
  const { accentTone: _t, accentLevel: _l, ...six } = { ...DEFAULT_SETTINGS, tone: 'bell' as const };
  const v7 = { ...base, recordSchemaVersion: 7, data: { ...base.data, wiltglass: { settings: six, presets: [] } }, counts: { ...base.counts, wiltglassSettings: 1, wiltglassPresets: 0 } };
  const parsed = parseSnapshot(new TextEncoder().encode(JSON.stringify(v7)));
  assert.deepEqual(parsed.data.wiltglass.settings, { ...DEFAULT_SETTINGS, tone: 'bell', accentTone: 'bell', accentLevel: 1 });
  // A v7 build digested the six-value tuple; the upgraded settings serialize to that same tuple.
  assert.ok(canonicalData(parsed.data).includes('"wiltglassSettings":[120,4,"R0","bell",0.8,"horizontal"]'));
  // A real accent choice is part of the digest.
  const accented = { ...parsed.data, wiltglass: { settings: { ...parsed.data.wiltglass.settings!, accentLevel: 0.5 }, presets: [] } };
  assert.notEqual(dataDigest(accented), dataDigest(parsed.data));
  // v8 requires the accent fields.
  const v8bad = { ...v7, recordSchemaVersion: 8 };
  assert.equal(await code(Promise.resolve().then(() => parseSnapshot(new TextEncoder().encode(JSON.stringify(v8bad))))), 'invalid-contents');
});
