import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { argon2id } from '@noble/hashes/argon2';

/**
 * Everwilt encrypted backup container, format version 1.
 *
 *   MAGIC        8 bytes  "EWBACKUP"
 *   HEADER_LEN   4 bytes  uint32 big-endian, 1..MAX_HEADER
 *   HEADER       UTF-8 JSON (BackupHeader)
 *   CIPHERTEXT   XChaCha20-Poly1305(key, nonce, plaintext, aad = MAGIC||HEADER_LEN||HEADER)
 *
 * key = Argon2id(NFC(passphrase), salt, header.kdf). Everything in the header is
 * authenticated, so changing any parameter makes decryption fail. All limits are
 * checked before the (expensive) key derivation runs.
 */

export const MAGIC = new TextEncoder().encode('EWBACKUP');
export const FORMAT_VERSION = 1;
export const MAX_HEADER = 4096;
export const MAX_FILE = 64 * 1024 * 1024;
export const MIN_PASSPHRASE = 12;

export type KdfParams = { alg: 'argon2id'; m: number; t: number; p: number; salt: string };
export type BackupHeader = { format: 'everwilt-backup'; version: 1; kdf: KdfParams; aead: { alg: 'xchacha20poly1305'; nonce: string } };

export type KdfPolicy = { minM: number; maxM: number; minT: number; maxT: number; maxP: number };
/** OWASP minimum for Argon2id is m=19 MiB, t=2, p=1. Ceilings bound a hostile file's cost. */
export const DEFAULT_POLICY: KdfPolicy = { minM: 19456, maxM: 262144, minT: 2, maxT: 10, maxP: 4 };
export const DEFAULT_KDF = { m: 19456, t: 2, p: 1 } as const;

export type BackupErrorCode =
  | 'not-a-backup'
  | 'truncated'
  | 'too-large'
  | 'unsupported-version'
  | 'unsupported-algorithm'
  | 'bad-parameters'
  | 'wrong-passphrase-or-damaged'
  | 'weak-passphrase'
  | 'invalid-contents'
  | 'newer-records';

export class BackupError extends Error {
  readonly code: BackupErrorCode;
  constructor(code: BackupErrorCode, message: string) {
    super(message);
    this.name = 'BackupError';
    this.code = code;
  }
}

export type DeriveKey = (passphrase: Uint8Array, salt: Uint8Array, p: { m: number; t: number; p: number }) => Promise<Uint8Array>;

export const deriveKeySync: DeriveKey = async (pw, salt, { m, t, p }) => argon2id(pw, salt, { m, t, p, dkLen: 32 });

export function normalizePassphrase(passphrase: string): Uint8Array {
  return new TextEncoder().encode(passphrase.normalize('NFC'));
}

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function unb64(s: unknown, expectedLen: [number, number], what: string): Uint8Array {
  if (typeof s !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) throw new BackupError('bad-parameters', `Invalid ${what}`);
  let bin: string;
  try { bin = atob(s); } catch { throw new BackupError('bad-parameters', `Invalid ${what}`); }
  if (bin.length < expectedLen[0] || bin.length > expectedLen[1]) throw new BackupError('bad-parameters', `Invalid ${what} length`);
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

function isInt(v: unknown, lo: number, hi: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
}

/** Parses and bounds-checks the container without doing any cryptography. */
export function parseContainer(file: Uint8Array, policy: KdfPolicy = DEFAULT_POLICY): { header: BackupHeader; aad: Uint8Array; ciphertext: Uint8Array; salt: Uint8Array; nonce: Uint8Array } {
  if (file.length > MAX_FILE) throw new BackupError('too-large', 'Backup file is larger than allowed');
  if (file.length < MAGIC.length || !MAGIC.every((b, i) => file[i] === b)) throw new BackupError('not-a-backup', 'Not an Everwilt backup');
  if (file.length < MAGIC.length + 4) throw new BackupError('truncated', 'Backup file is incomplete');
  const len = new DataView(file.buffer, file.byteOffset + MAGIC.length, 4).getUint32(0, false);
  if (len < 2 || len > MAX_HEADER) throw new BackupError('bad-parameters', 'Invalid header length');
  const headerEnd = MAGIC.length + 4 + len;
  if (file.length < headerEnd + 16) throw new BackupError('truncated', 'Backup file is incomplete');
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(file.subarray(MAGIC.length + 4, headerEnd))); }
  catch { throw new BackupError('bad-parameters', 'Unreadable header'); }
  if (!raw || typeof raw !== 'object') throw new BackupError('bad-parameters', 'Unreadable header');
  const h = raw as Record<string, unknown>;
  if (h.format !== 'everwilt-backup') throw new BackupError('not-a-backup', 'Not an Everwilt backup');
  if (h.version !== FORMAT_VERSION) throw new BackupError('unsupported-version', `Backup format version ${String(h.version)} is not supported`);
  const kdf = h.kdf as Record<string, unknown> | undefined;
  const aead = h.aead as Record<string, unknown> | undefined;
  if (!kdf || kdf.alg !== 'argon2id' || !aead || aead.alg !== 'xchacha20poly1305') throw new BackupError('unsupported-algorithm', 'Unsupported encryption method');
  if (!isInt(kdf.m, policy.minM, policy.maxM) || !isInt(kdf.t, policy.minT, policy.maxT) || !isInt(kdf.p, 1, policy.maxP) || (kdf.m as number) < 8 * (kdf.p as number)) {
    throw new BackupError('bad-parameters', 'Key-derivation settings are outside the allowed range');
  }
  const salt = unb64(kdf.salt, [16, 64], 'salt');
  const nonce = unb64(aead.nonce, [24, 24], 'nonce');
  return {
    header: { format: 'everwilt-backup', version: 1, kdf: { alg: 'argon2id', m: kdf.m as number, t: kdf.t as number, p: kdf.p as number, salt: kdf.salt as string }, aead: { alg: 'xchacha20poly1305', nonce: aead.nonce as string } },
    aad: file.subarray(0, headerEnd),
    ciphertext: file.subarray(headerEnd),
    salt,
    nonce,
  };
}

export async function encryptBackup(
  plaintext: Uint8Array,
  passphrase: string,
  opts: { random: (n: number) => Uint8Array; derive?: DeriveKey; kdf?: { m: number; t: number; p: number }; policy?: KdfPolicy },
): Promise<Uint8Array> {
  if ([...passphrase.normalize('NFC')].length < MIN_PASSPHRASE) throw new BackupError('weak-passphrase', `Use at least ${MIN_PASSPHRASE} characters`);
  const policy = opts.policy ?? DEFAULT_POLICY;
  const k = opts.kdf ?? DEFAULT_KDF;
  const salt = opts.random(16);
  const nonce = opts.random(24);
  if (salt.length !== 16 || nonce.length !== 24) throw new Error('Random source returned the wrong length');
  const header: BackupHeader = { format: 'everwilt-backup', version: 1, kdf: { alg: 'argon2id', m: k.m, t: k.t, p: k.p, salt: b64(salt) }, aead: { alg: 'xchacha20poly1305', nonce: b64(nonce) } };
  const hb = new TextEncoder().encode(JSON.stringify(header));
  const prefix = new Uint8Array(MAGIC.length + 4 + hb.length);
  prefix.set(MAGIC, 0);
  new DataView(prefix.buffer).setUint32(MAGIC.length, hb.length, false);
  prefix.set(hb, MAGIC.length + 4);
  parseContainer(concat(prefix, new Uint8Array(16)), policy); // our own output must satisfy our own limits
  const key = await (opts.derive ?? deriveKeySync)(normalizePassphrase(passphrase), salt, k);
  try {
    const ct = xchacha20poly1305(key, nonce, prefix).encrypt(plaintext);
    const out = concat(prefix, ct);
    if (out.length > MAX_FILE) throw new BackupError('too-large', 'Backup would be larger than allowed');
    return out;
  } finally {
    key.fill(0);
  }
}

export async function decryptBackup(file: Uint8Array, passphrase: string, opts: { derive?: DeriveKey; policy?: KdfPolicy } = {}): Promise<Uint8Array> {
  const c = parseContainer(file, opts.policy);
  const key = await (opts.derive ?? deriveKeySync)(normalizePassphrase(passphrase), c.salt, c.header.kdf);
  try {
    return xchacha20poly1305(key, c.nonce, c.aad).decrypt(c.ciphertext);
  } catch {
    throw new BackupError('wrong-passphrase-or-damaged', 'Wrong passphrase, or the file was changed or damaged');
  } finally {
    key.fill(0);
  }
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}
