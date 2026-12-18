import { requireOptionalNativeModule } from 'expo';
import { argon2id, argon2idAsync } from '@noble/hashes/argon2';
import { base64ToBytes, bytesToBase64 } from './base64.ts';

type NativeArgon2 = {
  argon2id(passwordB64: string, saltB64: string, memoryKiB: number, iterations: number, parallelism: number, dkLen: number): Promise<string>;
};

const native = requireOptionalNativeModule<NativeArgon2>('EverwiltArgon2');

export type KdfEngine = 'native' | 'js';

/** Fixed, non-secret self-check vector: small enough to be quick in pure JS. */
const CHECK = { pw: new TextEncoder().encode('everwilt-self-check'), salt: Uint8Array.from({ length: 16 }, (_, i) => i), m: 256, t: 2, p: 1 };

let nativeOk: Promise<boolean> | undefined;

/** Native output must equal @noble/hashes (the reference) before it is ever used. */
function nativeAgrees(): Promise<boolean> {
  if (!native) {
    console.info('[everwilt] native argon2id module not present, using JS');
    return Promise.resolve(false);
  }
  if (!nativeOk) {
    nativeOk = (async () => {
      try {
        const reference = bytesToBase64(argon2id(CHECK.pw, CHECK.salt, { m: CHECK.m, t: CHECK.t, p: CHECK.p, dkLen: 32 }));
        const fromNative = await native.argon2id(bytesToBase64(CHECK.pw), bytesToBase64(CHECK.salt), CHECK.m, CHECK.t, CHECK.p, 32);
        const ok = fromNative === reference;
        console.info(`[everwilt] native argon2id self-check ${ok ? 'ok' : 'MISMATCH, using JS'}`);
        return ok;
      } catch {
        console.info('[everwilt] native argon2id unavailable, using JS');
        return false;
      }
    })();
  }
  return nativeOk;
}

export async function deriveArgon2id(password: Uint8Array, salt: Uint8Array, prm: { m: number; t: number; p: number }): Promise<{ key: Uint8Array; engine: KdfEngine }> {
  if (await nativeAgrees()) {
    const b64 = await native!.argon2id(bytesToBase64(password), bytesToBase64(salt), prm.m, prm.t, prm.p, 32);
    return { key: base64ToBytes(b64), engine: 'native' };
  }
  return { key: await argon2idAsync(password, salt, { ...prm, dkLen: 32, asyncTick: 20 }), engine: 'js' };
}
