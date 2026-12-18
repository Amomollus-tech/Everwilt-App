import * as Crypto from 'expo-crypto';
import { deriveArgon2id } from '../kdf.ts';
import type { LockDeps } from './lock.ts';

/** Device implementations: native Argon2id (self-checked) and the platform CSPRNG. */
export const lockDeps: LockDeps = {
  derive: async (pw, salt, p) => (await deriveArgon2id(pw, salt, p)).key,
  randomBytes: n => Crypto.getRandomBytesAsync(n),
};

export function formatWait(ms: number): string {
  const s = Math.ceil(ms / 1000);
  if (s < 60) return `${s} second${s === 1 ? '' : 's'}`;
  const m = Math.ceil(s / 60);
  return `${m} minute${m === 1 ? '' : 's'}`;
}
